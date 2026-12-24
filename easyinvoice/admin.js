/* Easy Invoice: the firm's page. Add a client, get the link to send them, set where their invoices are filed in Invoice
   Collector, open their account to fill it in for them, and see what they've sent. */
(function () {
  'use strict';
  const TS = window.TS, UI = window.UI, h = UI.h, C = window.TRADESLIP;
  const root = document.getElementById('app');
  const show = function () { UI.show(root, Array.prototype.slice.call(arguments)); };
  const session = TS.session('tradeslip:firm');
  const asked = TS.hash();
  const APP = location.origin + location.pathname.replace(/[^/]*$/, '');
  let clients = [];

  const ukTime = function (iso) { return iso ? UI.when(iso) + ' ' + new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; };
  const fail = function (e) {
    if (e.kind === 'signin' || e.status === 403) return screenSignIn(e.kind === 'signin' ? 'Please sign in again.' : 'That sign-in isn\'t for this page.');
    show(UI.bar('Easy Invoice'), UI.errors(e.message), h('button', { class: 'btn', onclick: screenClients }, 'Try again'));
  };

  // ------------------------------------------------------------------ getting in

  function screenSignIn(message, username) {
    const user = h('input', { value: username || 'george', autocomplete: 'username', autocapitalize: 'none', name: 'username' });
    const pass = h('input', { type: 'password', autocomplete: 'current-password', name: 'password' });
    const problem = h('div', null, message ? UI.errors(message) : null);
    show(UI.bar('Easy Invoice', { sub: C.firm }), problem, h('form', { class: 'card', onsubmit: async function (e) {
      e.preventDefault();
      try {
        const s = await session.signIn(user.value, pass.value);
        if (s.role !== 'admin') { await session.signOut(); throw new Error('That\'s a client\'s sign-in. This page is for the firm.'); }
        screenClients();
      } catch (err) { problem.replaceChildren(UI.errors(err.message)); }
    } }, UI.field('Username', user), UI.field('Password', pass), h('button', { class: 'btn', type: 'submit' }, 'Sign in')));
  }
  async function screenJoin(token) {
    let link;
    try { link = await TS.openJob('peek', { token: token }); } catch (e) { return fail(e); }
    if (!link.found || link.purpose !== 'admin') return screenSignIn('That link isn\'t right.');
    if (link.used || link.expired) return screenSignIn(link.used ? 'That link has been used. Sign in with the password you chose.' : 'That link has run out. See "Your own sign-in" in the README.', link.username);
    const user = h('input', { value: link.username, readonly: true, autocomplete: 'username', name: 'username' });
    const pass = h('input', { type: 'password', autocomplete: 'new-password', minlength: 12, name: 'new-password' });
    const twice = h('input', { type: 'password', autocomplete: 'new-password', name: 'new-password-again' });
    const problem = h('div');
    show(UI.bar('Easy Invoice', { sub: 'Your admin sign-in' }), problem, h('form', { class: 'card', onsubmit: async function (e) {
      e.preventDefault();
      try {
        if (pass.value !== twice.value) throw new Error('The two passwords don\'t match.');
        await TS.openJob('password', { token: token, password: pass.value });
        await session.signIn(link.username, pass.value);
        history.replaceState(null, '', location.pathname);
        screenClients();
      } catch (err) { problem.replaceChildren(UI.errors(err.message)); }
    } }, UI.field('Your username', user), UI.field('Choose a password', pass, 'At least 12 characters. This opens every client\'s account, so make it a good one.'), UI.field('Type it again', twice),
      h('button', { class: 'btn', type: 'submit' }, 'Save and start')));
  }

  // ------------------------------------------------------------------ the list of clients

  async function screenClients() {
    let keys = [];
    try { const both = await Promise.all([session.rpc('firm_accounts', {}), session.rpc('firm_collector_keys', {})]); clients = both[0]; keys = both[1]; }
    catch (e) { return fail(e); }
    const waiting = clients.reduce(function (a, c) { return a + c.waiting; }, 0);
    const quiet = keys.length && keys.every(function (k) { return !k.lastUsedAt || Date.now() - new Date(k.lastUsedAt) > 36 * 3600000; });
    show(UI.bar('Clients', { sub: 'Easy Invoice', right: h('button', { class: 'iconbtn', onclick: screenSettings }, 'Settings') }),
      !keys.length ? h('div', { class: 'banner' }, 'Invoice Collector isn\'t connected, so invoices are waiting here. Connect it under Settings.')
        : waiting && quiet ? h('div', { class: 'banner' }, 'Invoice Collector hasn\'t looked for invoices in the last day and a half, and ' + waiting + (waiting === 1 ? ' is' : ' are') + ' waiting. Is it running?') : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: screenAdd }, '＋ Add a client')),
      clients.length ? h('div', { class: 'card scroll' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Client'), h('th', null, 'Invoice Collector address'), h('th', { class: 'num' }, 'Sent'), h('th', null, 'Last invoice'), h('th', null, 'Status'))),
        h('tbody', null, clients.map(function (c) {
          return h('tr', null, h('td', null, h('button', { class: 'link', onclick: function () { screenClient(c.id); } }, c.name), h('br'), h('span', { class: 'muted small' }, c.username)),
            h('td', null, c.collectorAddress || h('span', { class: 'pill warn' }, 'Not set')), h('td', { class: 'num' }, String(c.sent)),
            h('td', null, c.lastSentAt ? UI.when(c.lastSentAt) : ''), h('td', null, status(c)));
        })))) : h('p', { class: 'muted' }, 'No clients yet. Add one, then send them their link.'));
  }
  function status(c) {
    if (c.paused) return h('span', { class: 'pill' }, 'Switched off');
    if (c.problem) return [h('span', { class: 'pill warn' }, c.waiting + ' not filed'), h('br'), h('small', { class: 'muted' }, c.problem)];
    if (c.waiting && !c.collectorAddress) return h('span', { class: 'pill warn' }, c.waiting + ' waiting for an address');
    if (c.waiting) return h('span', { class: 'pill' }, c.waiting + ' on the way');
    if (c.unconfirmed) return h('span', { class: 'pill' }, c.unconfirmed + ' not confirmed yet');
    if (c.unpaid) return h('span', { class: c.overdue ? 'pill warn' : 'pill' }, c.unpaid + ' not paid yet' + (c.overdue ? ', ' + c.overdue + ' overdue' : ''));
    if (!c.joined) return h('span', { class: 'pill warn' }, c.linkUntil ? 'Hasn\'t signed in yet' : 'Link has run out');
    return h('span', { class: 'pill good' }, 'All filed');
  }

  // ------------------------------------------------------------------ adding one

  const box = function (o, key, more) { return h('input', Object.assign({ value: o[key] == null ? '' : o[key], oninput: function (e) { o[key] = e.target.value; } }, more)); };
  const addressFor = function (name) { const n = TS.collectorName(name); return n ? n + '-sales@' + C.collectorDomain : ''; };
  /** Problems with an Invoice Collector address, or ''. */
  function addressProblem(a) {
    a = String(a || '').trim().toLowerCase();
    if (!a) return '';
    if (!/^[a-z0-9._+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)+$/.test(a)) return 'The Invoice Collector address isn\'t an email address.';
    if (a.split('@')[1] !== C.collectorDomain) return 'The Invoice Collector address should end @' + C.collectorDomain + '.';
    if (!/-sales$/.test(a.split('@')[0])) return 'Use the client\'s sales address: the one ending -sales.';
    return '';
  }

  /** When Invoice Collector gets this client's invoices. Kept in o.when: 'issued' or 'paid'. */
  function whenField(o) {
    const el = h('div', { class: 'field' });
    (function draw() {
      el.replaceChildren(h('span', null, 'When should Invoice Collector get their invoices?'),
        UI.seg('When should Invoice Collector get their invoices?', [['issued', 'When they\'re issued'], ['paid', 'When they\'re paid']], o.when, function (w) { o.when = w; draw(); }),
        h('small', { class: 'hint' }, o.when === 'paid'
          ? 'For clients whose books and VAT go by what they\'ve been paid. Each one waits here until the client marks it paid in full, so they need to remember to. You can see what\'s waiting, and send any on yourself.'
          : 'For clients whose books or VAT go by the invoice date. Each one goes once it\'s sent, and Invoice Collector is told later when it\'s paid.'));
    })();
    return el;
  }

  function screenAdd() {
    const o = { name: '', username: '', address: '', when: 'issued' };
    const user = box(o, 'username', { autocapitalize: 'none', oninput: function (e) { o.username = e.target.value; user.dataset.mine = '1'; } });
    const addr = box(o, 'address', { autocapitalize: 'none', oninput: function (e) { o.address = e.target.value; addr.dataset.mine = '1'; } });
    const name = box(o, 'name', { oninput: function (e) {
      o.name = e.target.value;
      if (!user.dataset.mine) user.value = o.username = TS.collectorName(o.name).slice(0, 40);
      if (!addr.dataset.mine) addr.value = o.address = addressFor(o.name);
    } });
    const problem = h('div'), go = h('button', { class: 'btn', onclick: async function () {
      try {
        const bad = !o.name.trim() ? 'Type the client\'s name.' : addressProblem(o.address);
        if (bad) throw new Error(bad);
        go.disabled = true;
        const r = await session.job('create', { name: o.name.trim(), username: o.username, collectorAddress: o.address.trim(), collectWhen: o.when,
          records: [{ kind: 'setting', id: 'business', data: { name: o.name.trim(), address: '', phone: '', email: '' } }] });
        screenLink(r.id, o.name.trim(), r.username, r.token, true, o.when);
      } catch (e) { go.disabled = false; problem.replaceChildren(UI.errors(e.message)); window.scrollTo(0, 0); }
    } }, 'Add and get their link');
    show(UI.bar('Add a client', { back: screenClients }), problem,
      h('div', { class: 'card' }, h('div', { class: 'grid' },
        UI.field('Client\'s name', name, 'As it is in Invoice Collector. They can change how it looks on their invoices.'),
        UI.field('Username', user, 'What they sign in with.')),
        UI.field('Invoice Collector address', addr, 'Where their invoices are filed. Check it matches the sales address on their page in Invoice Collector.'),
        whenField(o),
        h('div', { class: 'actions' }, go)));
    name.focus();
  }

  function screenLink(id, name, username, token, isNew, when) {
    const link = APP + '#join=' + token;
    const first = name.split(' ')[0];
    const words = isNew
      ? 'Hi, here\'s Easy Invoice, your invoicing app from ' + C.firm + '. It makes your invoices on your phone' + (when === 'paid' ? '. Mark each one as paid when the money comes in and it sends us our copy' : ' and sends us our copy') + ', so there\'s nothing to post or drop in.\n\nOpen this on your phone and choose a password:\n' + link +
        '\n\nYour username is ' + username + '. The link is just for you and works for 14 days. Once you\'re in, follow the steps to put it on your home screen.'
      : 'Hi, here\'s a new link for Easy Invoice, your invoicing app. Open it on your phone and choose a new password:\n' + link + '\n\nYour username is ' + username + '. The link is just for you and works for 14 days. Your invoices are all still there.';
    const text = h('textarea', { class: 'copy', readonly: true, value: words, onclick: function (e) { e.target.select(); } });
    const copy = function (what, value) {
      const b = h('button', { class: 'btn light', onclick: async function () {
        try { await navigator.clipboard.writeText(value); b.textContent = 'Copied'; } catch (e) { text.focus(); text.select(); b.textContent = 'Press Ctrl+C'; }
        setTimeout(function () { b.textContent = what; }, 2000);
      } }, what);
      return b;
    };
    show(UI.bar(isNew ? name + ' is added' : 'New link for ' + name, { back: function () { screenClient(id); } }),
      h('div', { class: 'card' }, h('h2', null, 'Send them this'), text, h('div', { class: 'actions' }, copy('Copy the message', words), copy('Copy just the link', link)),
        h('p', { class: 'muted small gap' }, 'It works once. Anyone who has it can choose the password, so send it only to them. It isn\'t shown again, but you can make a new one at any time.')),
      isNew ? h('div', { class: 'card' }, h('h2', null, 'Fill it in for them first?'), h('p', null, 'The more you add now, the less they have to do: VAT, CIS, bank details, customers.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn', href: 'index.html#as=' + id }, 'Open their account'))) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn plain', onclick: screenClients }, 'Back to clients')));
  }

  // ------------------------------------------------------------------ one client

  async function screenClient(id) {
    let c, data;
    try {
      const both = await Promise.all([session.rpc('firm_accounts', {}), session.rpc('firm_backup', { p_account: id })]);
      clients = both[0]; c = clients.find(function (x) { return x.id === id; }); data = both[1].accounts[0];
    } catch (e) { return fail(e); }
    if (!c) return screenClients();
    const o = { name: c.name, address: c.collectorAddress, when: c.collectWhen }, problem = h('div');
    const unpaid = data.invoices.filter(function (i) { return i.waits; }).length, stands = standings(data);
    const save = async function (paused) {
      try {
        const bad = !o.name.trim() ? 'Type the client\'s name.' : addressProblem(o.address);
        if (bad) throw new Error(bad);
        if (o.when !== c.collectWhen && !confirm(o.when === 'paid'
          ? 'From now on, Invoice Collector gets ' + c.name + '\'s invoices once they\'re marked as paid. The ones it already has stay there. Let ' + c.name + ' know they need to mark invoices as paid.'
          : 'From now on, Invoice Collector gets ' + c.name + '\'s invoices as soon as they\'re issued.' + (unpaid ? ' ' + unpaid + ' that ' + (unpaid === 1 ? 'hasn\'t' : 'haven\'t') + ' been paid will go now.' : ''))) return;
        await session.rpc('firm_save_account', { p_id: id, p_name: o.name, p_collector_address: o.address, p_paused: paused, p_collect_when: o.when });
        screenClient(id);
      } catch (e) { problem.replaceChildren(UI.errors(e.message)); window.scrollTo(0, 0); }
    };
    const sent = data.invoices.filter(function (i) { return i.status === 'sent' || (!i.deleted && i.data.was); }).reverse();
    show(UI.bar(c.name, { sub: 'Signs in as ' + c.username, back: screenClients }), problem,
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: 'index.html#as=' + id }, 'Open their account'),
        h('button', { class: 'btn light', onclick: async function () {
          if (c.joined && !confirm('Make a new link for ' + c.name + '? Using it sets a new password and signs out any phone they\'re signed in on.')) return;
          try { const r = await session.job('link', { id: id }); screenLink(id, c.name, r.username, r.token, !c.joined, c.collectWhen); } catch (e) { problem.replaceChildren(UI.errors(e.message)); }
        } }, c.joined ? 'Forgotten password: new link' : 'Make a new link')),
      h('div', { class: 'card' }, h('div', { class: 'grid' }, UI.field('Client\'s name', box(o, 'name')),
        UI.field('Invoice Collector address', box(o, 'address', { autocapitalize: 'none', placeholder: addressFor(c.name) }), 'Leave it empty and their invoices wait here until you add one.')), whenField(o),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: function () { save(c.paused); } }, 'Save'),
          h('button', { class: 'btn plain', onclick: function () { if (c.paused || confirm('Switch off ' + c.name + '\'s account? They won\'t be able to use the app until you switch it back on. Nothing is deleted.')) save(!c.paused); } }, c.paused ? 'Switch their account back on' : 'Switch their account off'))),
      h('div', { class: 'card' }, h('dl', { class: 'kv' }, UI.kv('Status', h('span', null, status(c))), UI.kv('Last used the app', c.lastSeenAt ? ukTime(c.lastSeenAt) : 'Not yet'), UI.kv('Added', UI.when(c.createdAt)))),
      h('div', { class: 'card scroll' }, h('h2', null, 'Invoices sent'), sent.length ? h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Number'), h('th', null, 'Date'), h('th', null, 'Customer'), h('th', { class: 'num' }, 'Net'), h('th', { class: 'num' }, 'VAT'), h('th', { class: 'num' }, 'CIS'), h('th', { class: 'num' }, 'Due'), h('th', null, 'Paid'), h('th', null, 'Invoice Collector'))),
        h('tbody', null, sent.slice(0, 300).map(function (i) {
          const open = i.status !== 'sent', t = (open ? i.data.was.data.totals : i.data.totals) || {};
          if (open) return h('tr', null, h('td', null, i.number), h('td', null, TS.ukDate(i.data.date)), h('td', null, (i.data.customer || {}).name || ''), h('td', { colspan: 5, class: 'muted' }, 'Was ' + TS.money(t.due)),
            h('td', null, h('span', { class: 'pill warn' }, 'Being changed, not sent again yet')));
          const held = !i.collectedAt && i.holdUntil && new Date(i.holdUntil) > Date.now(), gone = i.data.cancelled, credit = i.data.credit;
          const waits = i.waits && !gone, never = waits && stands(i).state === 'bad', owe = function (p) { return (credit && p ? '-' : '') + TS.money(p); };
          return h('tr', null, h('td', null, i.number, gone || i.data.amends ? [h('br'), h('span', { class: 'pill' }, gone ? 'Cancelled' : 'Amended')] : null, credit ? [h('br'), h('small', { class: 'muted' }, 'Credit note for ' + credit.number)] : null), h('td', null, TS.ukDate(i.data.date)), h('td', null, (i.data.customer || {}).name || ''),
            h('td', { class: 'num' }, owe(t.net)), h('td', { class: 'num' }, t.drc ? 'Reverse charge' : owe(t.vat)), h('td', { class: 'num' }, t.cis ? (credit ? '' : '-') + TS.money(t.cis) : ''), h('td', { class: 'num' }, owe(t.due)),
            h('td', null, gone || credit ? '' : paidCell(i, stands(i), t)),
            h('td', null, i.collectedAt ? (gone ? 'Told ' : 'Filed ') + UI.when(i.collectedAt) : held ? (waits ? 'Not confirmed or paid yet' : 'Not confirmed yet. Goes at ' + UI.until(i.holdUntil) + ' if they don\'t')
              : never ? 'Not sent, as it was never paid' : waits ? (credit ? 'Goes when its invoice does' : 'Goes when it\'s paid') : 'Waiting', held || waits ? [h('br'), h('button', { class: 'link small', onclick: async function () {
              if (!confirm('Let Invoice Collector have ' + i.number + ' now, without waiting for ' + (waits ? 'it to be paid?' : c.name + ' to confirm it?'))) return;
              try { await session.rpc('firm_release', { p_account: id, p_invoice: i.id }); screenClient(id); } catch (e) { problem.replaceChildren(UI.errors(e.message)); }
            } }, waits ? 'Send it now' : 'Don\'t wait')] : null, i.collectedAt && !gone && Date.now() - new Date(i.collectedAt) < 89 * 86400000 ? [h('br'), h('button', { class: 'link small', onclick: async function () {
              if (!confirm('Send ' + i.number + ' to Invoice Collector again? Only needed if it was deleted there.')) return;
              try { await session.rpc('firm_collect_again', { p_account: id, p_invoice: i.id }); screenClient(id); } catch (e) { problem.replaceChildren(UI.errors(e.message)); }
            } }, 'Send again')] : null));
        }))) : h('p', { class: 'muted' }, 'None yet.')));
  }

  /** Works out how each invoice in a client's backup stands: the same sums as their phone (TS.standing). */
  function standings(data) {
    const live = data.records.filter(function (r) { return r.kind === 'payment' && !r.deleted; }).map(function (r) { return r.data; });
    const credits = data.invoices.filter(function (i) { return i.status === 'sent' && i.data.credit && !i.data.cancelled; }).map(function (i) { return i.data; });
    return function (i) {
      return TS.standing(i.data, live.filter(function (p) { return p.invoice === i.id; }), credits.filter(function (d) { return d.credit.of === i.id; }));
    };
  }
  function paidCell(i, m, t) {
    const small = function (words) { return [h('br'), h('small', { class: 'muted' }, words)]; };
    if (m.state === 'paid') return ['Paid' + (m.last ? ' ' + TS.ukDate(m.last) : ''), m.owe ? small('Owes them ' + TS.money(m.owe)) : null];
    if (m.state === 'credited') return ['Credited in full', m.owe ? small('Owes them ' + TS.money(m.owe)) : null];
    if (m.state === 'bad') return [h('span', { class: 'pill warn' }, 'Bad debt'), small(TS.money(m.left) + ' since ' + TS.ukDate(m.bad) + (t.vat ? '. VAT relief from ' + TS.ukDate(TS.vatReliefFrom(i.data)) + ', if the VAT was paid by invoice date' : ''))];
    return [h('span', { class: m.overdue ? 'pill warn' : 'pill' }, m.overdue ? 'Overdue' : m.state === 'part' ? 'Part paid' : 'Not paid'),
      small((m.state === 'part' ? TS.money(m.left) + ' left, due ' : 'Due ') + TS.ukDate(i.data.dueDate))];
  }

  // ------------------------------------------------------------------ settings

  async function screenSettings(newKey) {
    let keys;
    try { keys = await session.rpc('firm_collector_keys', {}); } catch (e) { return fail(e); }
    const problem = h('div');
    show(UI.bar('Settings', { back: screenClients }), problem,
      h('div', { class: 'card' }, h('h2', null, 'Invoice Collector'),
        typeof newKey === 'string' ? h('div', { class: 'banner good' }, h('b', null, 'New key. Copy it now: it isn\'t shown again.'), h('input', { readonly: true, value: newKey, onclick: function (e) { e.target.select(); } }), 'In Invoice Collector, open Settings, then Easy Invoice, and paste it there.') : null,
        keys.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, 'Connected'), h('th', null, 'Last looked'), h('th', null, ''))),
          h('tbody', null, keys.map(function (k) {
            return h('tr', null, h('td', null, k.label || 'Invoice Collector', h('br'), h('span', { class: 'muted small' }, 'Since ' + UI.when(k.createdAt))), h('td', null, k.lastUsedAt ? ukTime(k.lastUsedAt) : 'Never'),
              h('td', { class: 'num' }, h('button', { class: 'link', onclick: async function () { if (confirm('Disconnect this one? It will stop collecting until you give it a new key.')) { await session.rpc('firm_revoke_collector_key', { p_id: k.id }); screenSettings(); } } }, 'Disconnect')));
          }))) : h('p', { class: 'muted' }, 'Not connected yet. Make a key and paste it into Invoice Collector\'s settings.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn light', onclick: async function () { try { screenSettings(await session.rpc('firm_new_collector_key', { p_label: 'Added ' + UI.when(new Date().toISOString()) })); } catch (e) { problem.replaceChildren(UI.errors(e.message)); } } }, 'Make a key'))),
      h('div', { class: 'card' }, h('h2', null, 'Backup'), h('p', null, 'Saves every client\'s details and invoices to a file. The free server plan keeps no backups of its own, so do this now and then. The file holds bank details: keep it in the firm\'s folders.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn light', onclick: async function () {
          try {
            const all = await session.rpc('firm_backup', {}), url = URL.createObjectURL(new Blob([JSON.stringify(all, null, 1)], { type: 'application/json' }));
            const a = h('a', { href: url, download: 'Easy Invoice backup ' + TS.today() + '.json' }); document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
          } catch (e) { problem.replaceChildren(UI.errors(e.message)); }
        } }, 'Download a backup'))),
      h('button', { class: 'btn plain', onclick: async function () { await session.signOut(); screenSignIn(); } }, 'Sign out'));
  }

  // ------------------------------------------------------------------ start

  if (window.top !== window.self) { show(h('p', null, 'Open this page on its own.')); return; }
  TS.movedOn().then(function (going) {
    if (going) return;
    if (asked.join) screenJoin(asked.join);
    else if (session.who) screenClients();
    else screenSignIn();
  });
})();
