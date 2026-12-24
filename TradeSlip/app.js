/* Easy Invoice: the client's app. The screens are here; the account and syncing are in store.js, signing in is in
   api.js, the sums in invoice.js and the PDF in pdf.js. */
(function () {
  'use strict';
  const TS = window.TS, UI = window.UI, h = UI.h, C = window.TRADESLIP;
  const root = document.getElementById('app');
  const show = function () { UI.show(root, Array.prototype.slice.call(arguments)); };
  const showInPlace = function () { UI.show(root, Array.prototype.slice.call(arguments), true); };

  const asked = TS.hash();
  const visiting = asked.as || '';                  // the firm, looking after a client's account
  const session = TS.session(visiting ? 'tradeslip:firm' : 'tradeslip:session');
  let store = null;
  let current = '';                                 // the screen showing, so news from the server can refresh it
  let notice = '';

  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = function () { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; };
  const firm = C.firm;

  // ------------------------------------------------------------------ getting in

  function screenSignIn(message, username) {
    current = 'signin';
    const last = session.last;
    const user = h('input', { value: username || asked.u || (last && last.username) || '', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', name: 'username' });
    const pass = h('input', { type: 'password', autocomplete: 'current-password', name: 'password' });
    const go = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
    const problem = h('div');
    show(UI.bar('Easy Invoice'),
      message ? UI.errors(message) : null, problem,
      h('form', { class: 'card', onsubmit: async function (e) {
        e.preventDefault();
        go.disabled = true; go.textContent = 'Signing in…';
        try {
          const s = await session.signIn(user.value, pass.value);
          if (s.role === 'admin') { await session.signOut(); location.href = 'admin.html'; return; }
          await enter();
        } catch (err) {
          go.disabled = false; go.textContent = 'Sign in';
          problem.replaceChildren(UI.errors(err.message));
        }
      } },
      UI.field('Username', user), UI.field('Password', pass), go),
      h('p', { class: 'muted small centre' }, 'Forgotten your password? Ask ' + firm + ' for a new link. You\'ll stay signed in on this phone.'));
  }

  /** From the link the firm sent: choose a password. */
  async function screenJoin(token) {
    current = 'join';
    show(UI.bar('Easy Invoice'), h('p', { class: 'muted' }, 'Opening your account…'));
    let link;
    try { link = await TS.openJob('peek', { token: token }); }
    catch (e) {
      show(UI.bar('Easy Invoice'), UI.errors(e.kind === 'offline' ? 'You need the internet to set up your account. Check your signal, then try again.' : e.message),
        h('button', { class: 'btn', onclick: function () { screenJoin(token); } }, 'Try again'));
      return;
    }
    if (link.found && link.purpose === 'admin') { location.replace('admin.html' + location.hash); return; }
    if (!link.found || link.purpose !== 'password') return screenSignIn('That link isn\'t right. Copy the whole link from the message, or ask ' + firm + ' for a new one.');
    if (link.used) return screenSignIn(null, link.username);      // already set up: just sign in
    if (link.expired) return screenSignIn('That link has run out. Ask ' + firm + ' for a new one.', link.username);

    const user = h('input', { value: link.username, autocomplete: 'username', name: 'username', readonly: true });
    const pass = h('input', { type: 'password', autocomplete: 'new-password', name: 'new-password', minlength: 8 });
    const peek = h('button', { type: 'button', class: 'iconbtn', onclick: function () {
      pass.type = pass.type === 'password' ? 'text' : 'password';
      peek.textContent = pass.type === 'password' ? 'Show' : 'Hide';
    } }, 'Show');
    const go = h('button', { class: 'btn', type: 'submit' }, 'Save and start');
    const problem = h('div');
    show(UI.bar('Welcome', { sub: link.name || '' }),
      h('p', null, 'This is your invoicing app from ' + firm + '. Choose a password and you\'re ready to go.'), problem,
      h('form', { class: 'card', onsubmit: async function (e) {
        e.preventDefault();
        go.disabled = true; go.textContent = 'Saving…';
        try {
          await TS.openJob('password', { token: token, password: pass.value });
          await session.signIn(link.username, pass.value);
          notice = 'welcome';
          await enter();
        } catch (err) {
          go.disabled = false; go.textContent = 'Save and start';
          problem.replaceChildren(UI.errors(err.message));
        }
      } },
      UI.field('Your username', user), UI.field('Choose a password', h('div', { class: 'with' }, pass, peek), 'At least 8 characters. Three random words works well.'), go));
  }

  function screenPaused() {
    current = 'paused';
    show(UI.bar('Easy Invoice'), h('div', { class: 'card' }, h('p', null, h('b', null, 'This account is switched off at the moment.')),
      h('p', { class: 'muted' }, 'Please contact ' + firm + '.')),
      h('button', { class: 'btn light', onclick: function () { store.sync().then(function () { store.paused ? screenPaused() : screenHome(); }); } }, 'Try again'));
  }

  /** Signed in: opens what is saved on the phone straight away, and catches up with the server behind it. */
  async function enter() {
    const who = session.who;
    store = await TS.openStore(visiting || who.id, session, fromServer, !!visiting);
    loadEditing();
    if (!store.known) {
      show(UI.bar('Easy Invoice'), h('p', { class: 'muted' }, 'Getting your account…'));
      await store.sync();
      if (!store.known && !store.paused) {
        show(UI.bar('Easy Invoice'), UI.errors(store.state === 'offline' ? 'You need the internet the first time. Check your signal, then try again.' : (store.error || 'Your account couldn\'t be opened.')),
          h('button', { class: 'btn', onclick: enter }, 'Try again'),
          h('button', { class: 'btn plain', onclick: async function () { await session.signOut(); screenSignIn(); } }, 'Sign in as someone else'));
        return;
      }
    } else store.sync();
    if (store.paused) return screenPaused();
    screenHome();
    readyForHomeScreen();
  }

  /** News from the server: refresh the screen if nothing is being typed on it. */
  function fromServer(what, number) {
    if (what === 'unsaved') { alert('This phone has no room left to save to. Free up some space, or your last change may be lost.'); return; }
    if (what === 'beaten') {
      alert(number + ' was changed on another phone too, so that one stays. Your version is saved as a separate invoice. Please tell ' + firm + ' which one is right.');
      const on = current.split(':'), to = store.moved[on[1]];
      settle();
      if (current === 'invoice') screenInvoice(null, true); else if (to) { current = on[0] + ':' + to; }
      return;
    }
    if (store.paused) return screenPaused();
    if (current === 'home') screenHome(true);
    else if (current.slice(0, 5) === 'sent:') screenSent(current.slice(5), true);
  }

  // ------------------------------------------------------------------ on the home screen

  /* A page added to an iPhone's home screen doesn't share Safari's sign-in. The address in the bar when it is added is
     the one the icon opens, so it carries a one-hour, one-use code that signs the new icon in. */
  let codeMade = 0;
  async function readyForHomeScreen() {
    if (visiting || isStandalone() || !session.who) return;
    if (Date.now() - codeMade < 45 * 60000) return;
    const username = session.who.username;
    try {
      const r = await session.job('handoff');
      codeMade = Date.now();
      history.replaceState(null, '', location.pathname + '#app=' + r.token + '&u=' + encodeURIComponent(username));
    } catch (e) {
      history.replaceState(null, '', location.pathname + '#u=' + encodeURIComponent(username));   // they'll sign in once
    }
  }
  let installer = null;   // Android: Chrome offers a button
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installer = e; if (current === 'home') screenHome(true); });

  function installCard() {
    if (visiting || isStandalone()) return null;
    const hidden = localStorage.getItem('tradeslip:noinstall');
    if (hidden) return null;
    const hide = h('button', { class: 'iconbtn pale', onclick: function () { localStorage.setItem('tradeslip:noinstall', '1'); screenHome(true); } }, 'Hide this');
    if (installer) {
      return h('div', { class: 'card install' }, h('h2', null, 'Put it on your home screen'),
        h('button', { class: 'btn light', onclick: function () { installer.prompt(); installer = null; } }, 'Add to home screen'), hide);
    }
    if (!isIos) {
      if (!/Android/.test(navigator.userAgent)) return null;
      return h('div', { class: 'card install' }, h('h2', null, 'Put it on your home screen'),
        h('ol', null, h('li', null, 'Tap the browser\'s menu (', h('b', null, '⋮'), ').'), h('li', null, 'Tap ', h('b', null, 'Add to Home screen'), ' or ', h('b', null, 'Install app'), '.')), hide);
    }
    return h('div', { class: 'card install' }, h('h2', null, 'Put it on your home screen'),
      h('ol', null,
        h('li', null, 'Tap ', h('b', null, 'Share'), ' (the square with an arrow). On newer iPhones it\'s under ', h('b', null, '•••'), '.'),
        h('li', null, 'Tap ', h('b', null, 'Add to Home Screen'), ', then ', h('b', null, 'Add'), '.'),
        h('li', null, 'Open ', h('b', null, 'Easy Invoice'), ' from your home screen from now on.')),
      h('p', { class: 'small' }, 'Can\'t see Add to Home Screen? Scroll down the list. If it isn\'t there, open this page in Safari first.'), hide);
  }

  // ------------------------------------------------------------------ home, and every invoice

  let find = '', which = 'all';                     // which: 'all', 'open' (not paid yet) or 'late'
  function screenHome(inPlace) {
    current = 'home';
    const b = store.setting('business'), all = store.invoices(), stands = store.standings();
    const open = [], late = [];
    all.forEach(function (i) { if (i.status !== 'sent') return; const m = stands(i); if (m.open) open.push(i); if (m.overdue) late.push(i); });
    const owed = function (some) { return TS.money(some.reduce(function (a, i) { return a + stands(i).left; }, 0)); };
    if (which === 'late' && !late.length || !open.length) which = 'all';
    const list = h('div'), tabs = h('div');
    function drawTabs() {
      tabs.replaceChildren.apply(tabs, open.length ? [
        UI.seg('Which invoices', [['all', 'All'], ['open', 'Not paid'], late.length ? ['late', 'Overdue'] : null].filter(Boolean), which, function (w) { which = w; shown = 40; drawTabs(); fill(); }),
        h('p', { class: 'muted small gap' }, owed(open) + ' still to come in' + (late.length ? ', ' + owed(late) + ' of it overdue.' : '.'))] : []);
    }
    function fill() {
      const q = find.trim().toLowerCase(), from = which === 'open' ? open : which === 'late' ? late : all;
      const some = q ? from.filter(function (i) {
        return [i.number, i.data.customer && i.data.customer.name, i.data.ref, i.data.credit && i.data.credit.number].concat((i.data.lines || []).map(function (l) { return l.desc; }))
          .join(' ').toLowerCase().indexOf(q) >= 0;
      }) : from;
      list.replaceChildren(some.length ? months(some, q ? 200 : shown, stands) : h('p', { class: 'muted' }, all.length ? 'Nothing matches that.' : 'Your invoices will be listed here.'));
      if (!q && some.length > shown) list.append(h('button', { class: 'btn plain', onclick: function () { shown += 100; fill(); } }, 'Show older invoices'));
    }
    let shown = 40;
    drawTabs(); fill();
    (inPlace ? showInPlace : show)(
      visitingBar(),
      UI.bar(b.name || (store.account && store.account.name) || 'Easy Invoice', { sub: 'Easy Invoice', right: h('button', { class: 'iconbtn', onclick: screenAccount }, 'Account') }),
      notice ? h('div', { class: 'banner good' }, notice === 'welcome' ? 'You\'re all set up and signed in.' : notice) : null,
      installCard(), statusBanner(),
      h('button', { class: 'btn big', onclick: function () { newInvoice(); } }, '＋  New invoice'),
      toFinish(),
      h('div', { class: 'card' },
        h('h2', null, 'Your invoices'),
        all.length > 8 ? h('input', { class: 'search', type: 'search', value: find, placeholder: 'Search by customer, number or job', 'aria-label': 'Search invoices', oninput: function (e) { find = e.target.value; fill(); } }) : null,
        tabs, list));
  }

  function months(list, most, stands) {
    const out = h('div');
    let month = '', ul = null;
    list.slice(0, most).forEach(function (inv) {
      const day = inv.data.date || '', m = day.slice(0, 7);
      if (m !== month || !ul) {
        month = m;
        const name = day ? new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'No date';
        ul = h('ul', { class: 'list' });
        out.append(h('h3', null, name), ul);
      }
      const sent = inv.status === 'sent';
      ul.append(h('li', null, h('button', { onclick: function () { sent ? screenSent(inv.id) : edit(inv.id); } },
        h('span', null, h('span', { class: 'who' }, (inv.data.customer && inv.data.customer.name) || 'No customer yet'), h('br'),
          h('span', { class: 'muted small' }, [inv.number, TS.ukDate(day)].filter(Boolean).join(' · ') + ' '), pill(inv, stands(inv))),
        h('span', { class: 'amt' }, TS.money(dueOf(inv))))));
    });
    return out;
  }
  function dueOf(inv) {
    if (inv.data.cancelled) return 0;
    const due = inv.data.totals ? inv.data.totals.due : TS.calc(inv.data.lines, basis(inv.data).customer || forSums(inv.data.customer), basis(inv.data).cfg).due;
    return inv.data.credit ? -due : due;
  }
  function pill(inv, m) {
    if (inv.status !== 'sent') return h('span', { class: 'pill warn' }, inv.data.was ? 'Changed, not sent again yet' : 'Not sent');
    if (inv.data.cancelled) return h('span', { class: 'pill' }, 'Cancelled');
    if (!store.isFinal(inv)) return h('span', { class: 'pill warn' }, 'Did it send?');
    if (store.isWaiting(inv)) return h('span', { class: 'pill warn' }, 'Waiting for internet');
    if (m.state === 'credit') return h('span', { class: 'pill' }, 'Credit note for ' + inv.data.credit.number);
    if (m.overdue) return h('span', { class: 'pill warn' }, m.state === 'part' ? 'Overdue, part paid' : 'Overdue');
    return h('span', { class: m.state === 'paid' ? 'pill good' : 'pill' }, { unpaid: 'Not paid', part: 'Part paid', paid: 'Paid', credited: 'Credited', bad: 'Bad debt' }[m.state]);
  }

  function statusBanner() {
    const n = store.waiting, stuck = store.stuck();
    if (store.state === 'signin') {
      return h('div', { class: 'banner' }, (n ? 'You need to sign in again before your latest changes can be saved to your account. ' : 'Please sign in again. ') + 'Nothing is lost. ',
        h('button', { class: 'iconbtn', onclick: function () { screenSignIn(null, session.last && session.last.username); } }, 'Sign in'));
    }
    if (stuck.length) return h('div', { class: 'banner' }, 'Something couldn\'t be saved to your account (' + stuck[0].why + '). Please tell ' + firm + '.');
    if (store.state === 'offline' || navigator.onLine === false) {
      return h('div', { class: 'banner' }, 'No internet. You can carry on as normal: ' + (n ? 'everything is saved on this phone and will go when you\'re back online.' : 'new invoices will be saved on this phone.'));
    }
    if (store.state === 'error') return h('div', { class: 'banner' }, 'Your account can\'t be reached (' + store.error + '). Everything is saved on this phone.');
    return null;
  }

  /** What is missing before invoices look right. Only what matters, and only until it's done. */
  function toFinish() {
    const c = store.config(), todo = [];
    if (!c.business.address) todo.push(['Add your address', function () { screenBusiness(screenHome); }]);
    if (!c.bank.accountNumber) todo.push(['Add your bank details, so customers can pay you', function () { screenBank(screenHome); }]);
    if (!store.hasSetting('vat') && !store.hasSetting('cis')) todo.push(['Say if you\'re VAT registered or in CIS', function () { screenTax(screenHome); }]);
    else if (c.vat.registered && !c.vat.number) todo.push(['Add your VAT number', function () { screenTax(screenHome); }]);
    if (!todo.length) return null;
    return h('div', { class: 'card' }, h('h2', null, 'To finish setting up'),
      h('ul', { class: 'list' }, todo.map(function (t) { return h('li', null, h('button', { onclick: t[1] }, h('span', null, t[0]), h('span', { class: 'muted' }, '›'))); })));
  }

  function visitingBar() {
    if (!visiting) return null;
    return h('div', { class: 'visiting' }, 'You\'re in ' + (store.account ? store.account.name : 'a client') + '\'s account. Changes show on their phone. ',
      h('a', { href: 'admin.html' }, 'Back to clients'));
  }

  // ------------------------------------------------------------------ the invoice being written

  /* Saved on every keystroke under its own name, so nothing is lost if the phone closes the app.
     {id, number, status: 'draft', data: {customerId, date, lines, ref}} */
  let editing = null;
  const editKey = function () { return 'tradeslip:editing:' + store.id; };
  function keep() { if (!visiting) localStorage.setItem(editKey(), JSON.stringify(editing)); }
  const hasWords = function (e) { return e && (e.data.customerId || e.data.lines.some(function (l) { return l.desc || l.price; })); };
  /** Puts the invoice being written with the others, as "Not sent". */
  function putAway() {
    settle();
    if (editing && editing.data.was && sameAsSent(editing)) store.putBack(editing.id);
    else if (editing && hasWords(editing)) {
      const cu = store.get('customer', editing.data.customerId);
      store.saveInvoice({ id: editing.id, number: editing.number, status: 'draft', data: Object.assign({}, editing.data, { customer: cu }) });
    }
    editing = null;
    localStorage.removeItem(editKey());
  }
  /** Another phone's change came first, and this one is now an invoice of their own (see beaten in store.js): carry on with that one. */
  function settle() {
    if (!editing || !store.moved[editing.id]) return;
    editing.id = store.moved[editing.id]; editing.number = ''; delete editing.data.was;
    keep();
  }
  /** Who it is to, and the VAT and CIS it goes by. A credit note takes both from the invoice it is for, as they were then. */
  function basis(d) {
    const cfg = store.config(), of = d.credit && store.invoice(d.credit.of);
    if (!of) return { customer: forSums(store.get('customer', d.customerId)), cfg: cfg };
    const as = of.data.was ? of.data.was.data : of.data;
    return { customer: as.customer, cfg: Object.assign(cfg, { vat: (as.config || cfg).vat, cis: (as.config || cfg).cis }) };
  }
  const kind = function (d) { return d.credit ? 'credit note' : 'invoice'; };
  const named = function (inv) { return (inv.data.credit ? 'Credit note ' : 'Invoice ') + inv.number; };
  /** Reopened, but nothing typed on it is different. */
  function sameAsSent(e) {
    const flat = function (v) {   // whatever order the server keeps things in
      return Array.isArray(v) ? v.map(flat) : v && typeof v === 'object' ? Object.keys(v).sort().filter(function (k) { return v[k] != null; }).map(function (k) { return [k, flat(v[k])]; }) : v;
    };
    const typed = function (d, customer) { return JSON.stringify(flat([customer, d.date, String(d.ref || '').trim(), plainLines(d.lines), d.credit])); };
    return typed(e.data, basis(e.data).customer) === typed(e.data.was.data, e.data.was.data.customer);
  }
  /** "Change it", on an invoice that was sent. */
  function change(id) {
    if (!store.reopen(id)) return screenSent(id);
    edit(id);
    keep();
  }
  function loadEditing() {
    try { editing = JSON.parse(localStorage.getItem(editKey())); } catch (e) { editing = null; }
    if (editing) putAway();   // the app was closed part-way: it's waiting on the home screen, under "Not sent"
  }

  function blankLine(item) {
    return {
      id: TS.uid(), desc: item ? item.name : '', qty: '1', price: item && item.price ? (item.price / 100).toFixed(2) : '',
      kind: item && item.kind === 'materials' ? 'materials' : 'labour', vatRate: item && item.vatRate != null ? item.vatRate : 20,
    };
  }
  /** A credit note for an invoice, starting with everything on it: they take out what isn't being credited. */
  function newCredit(id) {
    const of = store.invoice(id);
    editing = { id: TS.uid(), number: '', status: 'draft', data: {
      customerId: of.data.customerId, date: TS.today(), ref: of.data.ref || '', credit: { of: id, number: of.number, date: of.data.date, reason: '' },
      lines: of.data.lines.map(function (l) { return Object.assign({}, l, { id: TS.uid() }); }),
    } };
    keep();
    screenInvoice();
  }
  function newInvoice(from) {
    const cu = from && from.data.customer && store.get('customer', from.data.customer.id);
    editing = { id: TS.uid(), number: '', status: 'draft', data: {
      customerId: cu ? cu.id : '', date: TS.today(), ref: '',
      lines: from ? from.data.lines.map(function (l) { return Object.assign({}, l, { id: TS.uid() }); }) : [blankLine()],
    } };
    keep();
    screenInvoice();
  }
  function edit(id) {
    const inv = store.invoice(id);
    if (!inv) return screenHome();
    editing = { id: inv.id, number: inv.number, status: 'draft', data: JSON.parse(JSON.stringify(inv.data)) };
    delete editing.data.customer;
    if (!editing.data.lines || !editing.data.lines.length) editing.data.lines = [blankLine()];
    screenInvoice();
  }

  /** A customer as the sums need them. The reverse charge is on for a CIS customer unless it's been switched off. */
  function forSums(cu) { return cu ? Object.assign({}, cu, { drc: !!cu.cis && cu.drc !== false }) : null; }

  /** The customers used most recently first. */
  function byRecent() {
    const when = {};
    store.invoices().forEach(function (i) { const id = i.data.customer && i.data.customer.id; if (id && !when[id]) when[id] = i.sentAt || i.at; });
    return store.list('customer').sort(function (a, b) { return String(when[b.id] || '').localeCompare(String(when[a.id] || '')); });
  }

  function screenInvoice(errors, inPlace) {
    current = 'invoice'; notice = '';
    const e = editing, d = e.data, by = basis(d), cfg = by.cfg, credit = d.credit, word = kind(d);
    const customer = credit ? by.customer : store.get('customer', d.customerId), rules = TS.rulesFor(by.customer, cfg);
    const totalsBox = h('div', { class: 'totals' });
    const sendBtn = h('button', { class: 'btn big', onclick: function () { send(); } }, 'Send ' + word);

    function refresh() {
      const t = TS.calc(d.lines, credit ? customer : forSums(customer), cfg), rows = [];
      const row = function (a, b, c) { rows.push(h('div', { class: c || '' }, h('span', null, a), h('span', null, b))); };
      if (t.vatReg || t.cisDeduction) row(t.vatReg ? 'Before VAT' : 'Subtotal', TS.money(t.net));
      if (t.vatReg && !t.drc) t.vatByRate.forEach(function (v) { row('VAT ' + v.rate + '%', TS.money(v.vat)); });
      if (t.drc) row(credit ? 'No VAT credited: reverse charge' : 'No VAT added: reverse charge', TS.money(t.vatReverse), 'grey');
      if (t.cisOn && t.cisDeduction) row('CIS taken off (' + t.cisRate + '% of labour)', '-' + TS.money(t.cisDeduction));
      if (t.cisOn && !t.cisRate) row('No CIS taken off (gross payment)', '', 'grey');
      row(credit ? 'Taken off ' + credit.number : 'They pay', TS.money(t.due), 'due');
      totalsBox.replaceChildren.apply(totalsBox, rows);
      sendBtn.textContent = 'Send ' + word + (t.due > 0 ? '  ·  ' + TS.money(t.due) : '');
    }
    const again = function () { keep(); screenInvoice(null, true); };
    const setLine = function (line, f, v) { line[f] = v; keep(); refresh(); };

    const past = {};
    store.invoices().slice(0, 60).forEach(function (i) { (i.data.lines || []).forEach(function (l) { if (l.desc) past[l.desc] = 1; }); });
    const words = h('datalist', { id: 'past' }, Object.keys(past).slice(0, 40).map(function (w) { return h('option', { value: w }); }));

    const lines = d.lines.map(function (line, i) {
      return h('div', { class: 'lineitem' },
        h('div', { class: 'top' },
          h('input', { value: line.desc, placeholder: 'What was it for?', 'aria-label': 'Description', list: 'past', autocapitalize: 'sentences', oninput: function (ev) { setLine(line, 'desc', ev.target.value); } }),
          d.lines.length > 1 ? h('button', { class: 'remove', 'aria-label': 'Remove line', onclick: function () { d.lines.splice(i, 1); again(); } }, '×') : null),
        h('div', { class: 'nums' + (rules.vatReg ? ' three' : '') },
          h('label', null, h('span', null, 'How many'), h('input', { value: line.qty, inputmode: 'decimal', 'aria-label': 'Quantity', onfocus: function (ev) { ev.target.select(); }, oninput: function (ev) { setLine(line, 'qty', ev.target.value); } })),
          h('label', null, h('span', null, rules.vatReg ? 'Price before VAT' : 'Price each'),
            h('div', { class: 'money' }, h('input', { value: line.price, inputmode: 'decimal', placeholder: '0.00', 'aria-label': 'Price', oninput: function (ev) { setLine(line, 'price', ev.target.value); } }))),
          rules.vatReg ? h('label', null, h('span', null, 'VAT'), h('select', { 'aria-label': 'VAT rate', value: null, onchange: function (ev) { setLine(line, 'vatRate', Number(ev.target.value)); } },
            [20, 5, 0].map(function (r) { return h('option', { value: r, selected: Number(line.vatRate) === r }, r + '%'); }))) : null),
        rules.cisOn ? UI.seg('Labour or materials', [['labour', 'Labour'], ['materials', 'Materials']], line.kind, function (k) { line.kind = k; again(); }) : null);
    });
    const items = store.list('item');

    (inPlace ? showInPlace : show)(
      visitingBar(),
      UI.bar(e.number ? named(e) : 'New ' + word, { sub: credit ? 'For ' + credit.number : '', back: function () { putAway(); screenHome(); } }),
      UI.errors(errors, 'Nearly there:'),
      d.was ? h('div', { class: 'banner' }, h('b', null, 'You\'re ' + (d.was.final ? 'amending ' : 'changing ') + e.number + '. '), 'Send it again when it\'s right: it replaces the first one' + (d.was.final ? ', and says so' + firmGets('. ' + firm + ' will be told') : '') + '. If it\'s your own details that are wrong, put them right under Account first. ',
        h('button', { class: 'iconbtn', onclick: function () { settle(); const id = e.id; editing = null; localStorage.removeItem(editKey()); store.putBack(id); screenSent(id); } }, 'Leave it as it was')) : null,
      credit && !d.was ? h('div', { class: 'banner' }, 'This takes money off ' + credit.number + '. To take all of it off, leave everything as it is. To take some off, change the amounts to what you\'re taking off.') : null,
      credit ? h('div', { class: 'card' }, h('h2', null, 'Who is it for?'), h('div', { class: 'chosen' }, h('div', null, h('b', null, customer.name), customer.address ? h('small', null, customer.address) : null)),
        h('div', { class: 'gap' }, UI.field('Why are you taking it off?', h('input', { value: credit.reason, placeholder: 'Like: charged for too many hours', maxlength: 200, autocapitalize: 'sentences', oninput: function (ev) { credit.reason = ev.target.value; keep(); } }), 'It goes on the credit note.')))
        : customerCard(customer, cfg, again),
      h('div', { class: 'card' }, h('h2', null, 'What is it for?'), words, lines,
        credit ? null : h('div', { class: 'quick' }, items.map(function (it) { return h('button', { onclick: function () { addLine(it); } }, '＋ ' + it.name); }),
          h('button', { onclick: function () { addLine(null); } }, '＋ Another line'))),
      h('div', { class: 'card' }, totalsBox),
      h('div', { class: 'card pair' },
        UI.field(credit ? 'Credit note date' : 'Invoice date', h('input', { type: 'date', value: d.date, onchange: function (ev) { d.date = ev.target.value; keep(); } })),
        UI.field('Their order or job number', h('input', { value: d.ref || '', placeholder: 'If they gave you one', maxlength: 60, oninput: function (ev) { d.ref = ev.target.value; keep(); } }))),
      h('div', { class: 'row' },
        h('button', { class: 'btn light', onclick: function () { const p = finish(); if (p) screenPreview(p); } }, 'Preview'),
        d.was && d.was.final ? h('button', { class: 'btn light', onclick: function () { settle(); if (e.data.was) screenCancel(e.id); else screenInvoice(null, true); } }, 'Cancel ' + word)
          : h('button', { class: 'btn light', onclick: function () { if (hasWords(e) && !confirm(d.was ? 'Throw ' + e.number + ' away? Only do this if your customer never got it.' : 'Throw this ' + word + ' away?')) return; settle(); const id = e.id; editing = null; localStorage.removeItem(editKey()); store.removeInvoice(id); screenHome(); } }, 'Throw away')),
      h('div', { class: 'sendbar' }, sendBtn));
    refresh();

    function addLine(item) {
      const empty = d.lines.find(function (l) { return !l.desc && !l.price; });   // fill an empty line first
      if (empty && item) Object.assign(empty, blankLine(item), { id: empty.id }); else d.lines.push(blankLine(item));
      again();
      if (!item) { const all = root.querySelectorAll('.lineitem .top input'); all[all.length - 1].focus(); }
    }
  }

  /** Who it's for: the last few customers one tap away, the rest by typing. A new name is added as it's typed. */
  let choosing = '';
  function customerCard(customer, cfg, again) {
    const d = editing.data;
    if (customer) {
      const save = function (more) { Object.assign(customer, more); store.save('customer', customer); };
      const asks = cfg.cis.registered && customer.cis == null;
      return h('div', { class: 'card' }, h('h2', null, 'Who is it for?'),
        h('div', { class: 'chosen' }, h('div', null, h('b', null, customer.name), customer.address ? h('small', null, customer.address) : null),
          h('button', { class: 'iconbtn', onclick: function () { d.customerId = ''; again(); } }, 'Change')),
        customer.address ? null : UI.field('Their address (if you have it)', h('textarea', { rows: 2, autocapitalize: 'words', onchange: function (ev) { save({ address: ev.target.value.trim() }); } })),
        asks ? h('div', null, h('p', { class: 'ask' }, 'Do they take CIS off what they pay you?'),
          UI.seg('CIS', [[true, 'Yes'], [false, 'No']], null, function (v) { save({ cis: v }); again(); })) : null);
    }
    const all = byRecent(), out = h('div', { class: 'chips' });
    const input = h('input', { value: choosing, placeholder: all.length ? 'Find a customer, or type a new name' : 'Type your customer\'s name', 'aria-label': 'Customer', autocapitalize: 'words', autocomplete: 'off',
      oninput: function (ev) { choosing = ev.target.value; fill(); },
      onkeydown: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); const one = out.querySelector('button'); if (one && choosing.trim()) one.click(); } } });
    const pick = function (id) { d.customerId = id; choosing = ''; again(); };
    function fill() {
      const q = choosing.trim(), low = q.toLowerCase();
      const some = (q ? all.filter(function (c) { return c.name.toLowerCase().indexOf(low) >= 0; }) : all).slice(0, q ? 8 : 4);
      const same = some.some(function (c) { return c.name.toLowerCase() === low; });
      out.replaceChildren.apply(out, some.map(function (c) {
        return h('button', { class: 'chip', onclick: function () { pick(c.id); } }, h('b', null, c.name), c.address ? h('small', null, String(c.address).split(/\n|,/)[0]) : null);
      }).concat(q && !same ? [h('button', { class: 'chip add', onclick: function () { pick(store.save('customer', { name: q, address: '' })); } }, '＋ Add ' + q)] : []));
    }
    fill();
    return h('div', { class: 'card' }, h('h2', null, 'Who is it for?'), out, input);
  }

  // ------------------------------------------------------------------ making it, sending it

  /** What the new version says about the one it replaces. Nothing if that was never confirmed: nobody relied on it. */
  function amends(was) {
    if (!was) return undefined;
    if (!was.final) return was.data.amends;
    const d = new Date(was.sentAt);
    return { on: TS.today(), sent: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
  }
  const plainLines = function (lines) {
    return lines.map(function (l) { return { desc: String(l.desc).trim(), qty: String(l.qty || '1'), price: l.price, kind: l.kind, vatRate: l.vatRate }; });
  };
  /** Checks the invoice, gives it its number and fixes its details as they are now. Null if something is missing. */
  function finish() {
    settle();
    const e = editing, by = basis(e.data), cfg = by.cfg, customer = by.customer, credit = e.data.credit, cu = credit ? null : store.get('customer', e.data.customerId);
    const problems = TS.problems(Object.assign({}, e.data, { customer: customer }), cfg);
    if (credit) problems.push.apply(problems, creditProblems(e));
    if (cu && cfg.cis.registered && cu.cis == null) problems.push('Say whether ' + cu.name + ' takes CIS off what they pay you.');
    if (problems.length) { screenInvoice(problems); return null; }
    // Another phone may have used this number in the meantime.
    const others = store.invoices().filter(function (i) { return i.id !== e.id; });
    if (!e.number || others.some(function (i) { return i.number === e.number; })) e.number = TS.nextNumber(credit ? { prefix: 'CN-', next: 1 } : store.setting('numbering'), others);
    const days = credit ? 0 : Math.max(0, Math.round(Number(store.setting('terms').days) || 0));
    const lines = plainLines(e.data.lines);
    const t = TS.calc(lines, customer, cfg);
    const config = JSON.parse(JSON.stringify(cfg)); delete config.logo;
    keep();
    return { id: e.id, number: e.number, status: 'draft', data: {
      customerId: e.data.customerId, customer: customer, date: e.data.date, dueDate: TS.addDays(e.data.date, days), terms: days, ref: String(e.data.ref || '').trim(),
      lines: lines, config: config, madeAt: new Date().toISOString(), madeWith: TS.APP,
      totals: { net: t.net, vat: t.vatCharged, vatReverse: t.vatReverse, total: t.total, cis: t.cisDeduction, cisRate: t.cisRate, labour: t.labour, materials: t.materials,
        due: t.due, vatReg: t.vatReg, cisOn: t.cisOn, drc: t.drc },
      amends: amends(e.data.was), credit: credit ? Object.assign({}, credit, { reason: credit.reason.trim() }) : undefined,
    } };
  }
  /** What is wrong with a credit note, besides what could be wrong with any invoice. */
  function creditProblems(e) {
    const credit = e.data.credit, of = store.invoice(credit.of), out = [];
    if (!String(credit.reason || '').trim()) out.push('Say why you\'re taking it off.');
    if (!of || of.status !== 'sent' || of.data.cancelled) return out.concat(credit.number + ' is cancelled or being changed, so it can\'t have a credit note.');
    const t = TS.calc(e.data.lines, basis(e.data).customer, basis(e.data).cfg), before = store.standing(of).credits.filter(function (c) { return c.id !== e.id; });
    const most = function (f) { return before.reduce(function (a, c) { return a - c.data.totals[f]; }, of.data.totals[f]); };
    if (t.total > most('total') || t.due > most('due')) {
      out.push('That\'s more than ' + credit.number + ' was for' + (before.length ? ', less what you\'ve already taken off' : '') + '. The most you can take off is ' + TS.money(Math.max(0, most('due'))) + '.');
    }
    return out;
  }

  async function send(ready) {
    const inv = ready || finish();
    if (!inv) return;
    // The Share sheet only opens if it is asked for straight after the tap, so the PDF is made without waiting for anything.
    const how = await sharePdf(inv);
    if (how === 'shared') return markSent(inv);
    if (how === 'saved') screenDidYou(inv);
  }
  /** 'shared', 'cancelled', or 'saved' where there is no Share sheet (most computers). */
  async function sharePdf(inv) {
    const file = new File([store.pdf(inv)], TS.pdfFileName(store.printable(inv)), { type: 'application/pdf' });
    const data = { files: [file], title: named(inv) };
    if (navigator.canShare && navigator.canShare(data)) {
      try { await navigator.share(data); return 'shared'; }
      catch (err) { if (err && err.name === 'AbortError') return 'cancelled'; }
    }
    const url = URL.createObjectURL(file), a = h('a', { href: url, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return 'saved';
  }
  /** sure: they've said themselves that it was sent. After the Share sheet, they're asked. */
  function markSent(inv, sure) {
    store.saveInvoice(Object.assign({}, inv, { status: 'sent', sentAt: new Date().toISOString() }));
    editing = null; localStorage.removeItem(editKey());
    if (sure) return confirmed(inv.id);
    screenDidItGo(inv.id);
    store.sync();
  }

  function screenPreview(inv) {
    current = 'preview';
    const pages = TS.invoicePages(store.printable(inv), store.configFor(inv)), box = h('div', { class: 'pages' });
    show(visitingBar(), UI.bar(named(inv), { back: function () { screenInvoice(); } }), box,
      h('div', { class: 'sendbar' }, h('button', { class: 'btn big', onclick: function () { send(inv); } }, 'Send ' + kind(inv.data) + '  ·  ' + TS.money(inv.data.totals.due)),
        h('button', { class: 'btn plain', onclick: function () { markSent(inv, true); } }, 'I\'ve already sent it: mark as sent')));
    paint(box, pages);
  }
  function paint(box, pages) {
    const wide = Math.min(560, box.clientWidth || 340);
    box.replaceChildren.apply(box, pages.map(function (p) { const c = h('canvas', { role: 'img', 'aria-label': 'Preview of the invoice' }); TS.paintPage(c, p, wide); return c; }));
  }

  function screenDidYou(inv) {
    current = 'didyou';
    show(UI.bar(named(inv), { back: function () { screenInvoice(); } }),
      h('div', { class: 'card' }, h('p', null, h('b', null, 'The PDF is in your downloads.')), h('p', { class: 'muted' }, 'Send it to ' + inv.data.customer.name + ' by email or message, then tap the button.')),
      h('button', { class: 'btn big', onclick: function () { markSent(inv, true); } }, 'I\'ve sent it'),
      h('button', { class: 'btn plain', onclick: function () { putAway(); screenHome(); } }, 'Not yet: keep it for later'));
  }

  const theyPay = function (inv) { return inv.number + ' to ' + inv.data.customer.name + ' for ' + TS.money(inv.data.totals.due); };
  const firmGets = function (words) { return store.account && store.account.copies ? words : ''; };
  /** Does the firm only get this client's invoices once they're paid? They chose it when they set the client up. */
  const oncePaid = function () { return !!store.account && store.account.copiesWhen === 'paid'; };
  /** Is this one still to be paid before the firm gets it? A credit note goes with its invoice. */
  function heldBack(inv) {
    const of = inv.data.credit ? store.invoice(inv.data.credit.of) : inv;
    return oncePaid() && !inv.collectedAt && !inv.data.cancelled && !!of && of.status === 'sent' && !of.collectedAt && !store.standing(of).settled;
  }
  /** "Yes, confirm": the client says it has gone and it's right. Only then does the firm get its copy. */
  function confirmBox(inv) {
    return [h('button', { class: 'btn big', onclick: function () { confirmed(inv.id); } }, 'Yes, confirm ' + kind(inv.data)),
      h('p', { class: 'muted small centre' }, firmGets(!heldBack(inv) ? firm + ' then get their copy. ' : inv.data.credit ? firm + ' get their copy with the invoice. ' : firm + ' get their copy once it\'s been paid. ') + 'If you don\'t, it\'s confirmed for you at ' + UI.until(store.confirmsAt(inv)) + '.')];
  }
  function confirmed(id) {
    store.confirm(id);
    const inv = store.invoice(id);
    notice = inv.number + ' is confirmed.' + firmGets(' ' + firm + ' will get their copy' + (!heldBack(inv) ? '.' : inv.data.credit ? ' with the invoice.' : ' once you mark it as paid.'));
    screenHome();
    store.sync();
  }

  /** After the Share sheet. The phone can't tell whether the message was really sent, or whether a mistake was seen in it. */
  function screenDidItGo(id) {
    const inv = store.invoice(id);
    if (!inv || inv.status !== 'sent' || store.isFinal(inv)) return screenHome();
    current = 'didit:' + id;
    show(visitingBar(), h('div', { class: 'done' }, h('h1', null, 'Did it send OK?'), h('p', { class: 'muted' }, theyPay(inv))),
      confirmBox(inv),
      h('div', { class: 'card gap' }, h('h2', null, 'Not right, or didn\'t send?'),
        h('div', { class: 'row' }, h('button', { class: 'btn light', onclick: function () { change(id); } }, 'Change it'),
          h('button', { class: 'btn light', onclick: function () { sharePdf(inv); } }, 'Send again'))),
      h('button', { class: 'btn plain', onclick: function () { screenHome(); } }, 'Decide later'));
  }

  function screenSent(id, inPlace) {
    const inv = store.invoice(id);
    if (!inv) return screenHome();
    if (inv.status !== 'sent') return edit(id);
    current = 'sent:' + id; notice = '';
    const d = inv.data, t = d.totals, final = store.isFinal(inv), gone = d.cancelled, credit = d.credit, m = store.standing(inv), box = h('div', { class: 'pages' });
    const fixed = m.credits.length > 0;   // a credit note says what this one was for, so it has to stay as it is
    (inPlace ? showInPlace : show)(visitingBar(), UI.bar(inv.number, { sub: d.customer.name, back: function () { screenHome(); } }),
      gone ? h('div', { class: 'banner' }, h('b', null, 'Cancelled ' + TS.ukDate(gone) + '. '), 'If ' + d.customer.name + ' has this ' + kind(d) + ', tell them, or send them this cancelled copy.') : null,
      final ? null : h('div', { class: 'card' }, h('h2', null, 'Did it send OK?'), confirmBox(inv)),
      gone || credit ? null : paymentCard(inv, m, final),
      h('div', { class: 'card' }, h('dl', { class: 'kv' },
        credit ? [UI.kv('Credit note for', h('button', { class: 'link', onclick: function () { screenSent(credit.of); } }, credit.number)), UI.kv('Why', credit.reason), UI.kv('Takes off', TS.money(gone ? 0 : t.due)), UI.kv('Credit note date', TS.ukDate(d.date))]
          : [UI.kv('They pay', TS.money(gone ? 0 : t.due)), UI.kv('Invoice date', TS.ukDate(d.date)), UI.kv('Payment due', TS.ukDate(d.dueDate))], UI.kv('Sent', UI.when(inv.sentAt)),
        d.amends && !gone ? UI.kv('Amended', 'Replaces the one sent ' + TS.ukDate(d.amends.sent)) : null,
        store.isWaiting(inv) ? UI.kv('Saved to your account', 'Waiting for internet') : null,
        firmGets('yes') ? UI.kv(firm, inv.collectedAt ? (gone ? 'Know it\'s cancelled' : 'Has a copy') : gone ? 'Will be told' : heldBack(inv) ? (credit ? 'Gets a copy with the invoice' : 'Gets a copy once it\'s paid') : !final ? 'Gets a copy once it\'s confirmed' : 'Copy on its way') : null)),
      h('div', { class: gone || credit || fixed ? 'row' : 'row three' },
        h('button', { class: 'btn light', onclick: function () { sharePdf(inv); } }, 'Send again'),
        gone || fixed ? null : h('button', { class: 'btn light', onclick: function () { change(id); } }, final ? 'Amend' : 'Change it'),
        credit ? null : h('button', { class: 'btn light', onclick: function () { newInvoice(inv); } }, 'Copy to new')),
      box,
      gone || !final ? null : [
        credit || m.credited >= m.due ? null : h('button', { class: 'btn plain', onclick: function () { newCredit(id); } }, 'Take money off with a credit note'),
        fixed ? h('p', { class: 'muted small centre' }, 'It has a credit note, so it can\'t be amended or cancelled. If the credit note is wrong, cancel that first.')
          : h('button', { class: 'btn plain', onclick: function () { screenCancel(id); } }, 'Cancel this ' + kind(d))]);
    paint(box, TS.invoicePages(store.printable(inv), store.configFor(inv)));
  }

  // ------------------------------------------------------------------ paid, not paid, or never going to be

  function paymentCard(inv, m, final) {
    const who = inv.data.customer.name;
    const says = m.state === 'paid' ? ['good', 'Paid' + (m.last ? ' ' + TS.ukDate(m.last) : '')] : m.state === 'credited' ? ['', 'Nothing to pay: credited in full']
      : m.state === 'bad' ? ['', 'Bad debt since ' + TS.ukDate(m.bad)] : [m.overdue ? 'warn' : '', (m.state === 'part' ? 'Part paid. ' : 'Not paid yet. ') + (m.overdue ? 'It was due ' : 'It\'s due ') + TS.ukDate(inv.data.dueDate)];
    const rows = m.credits.map(function (c) { return UI.kv(h('button', { class: 'link', onclick: function () { screenSent(c.id); } }, c.number), '-' + TS.money(c.data.totals.due)); })
      .concat(m.payments.filter(function (p) { return p.type !== 'bad'; }).map(function (p) {
        const back = p.type === 'refund';
        return UI.kv((back ? 'You paid back ' : 'They paid ') + TS.ukDate(p.on), h('span', null, TS.money(p.amount) + ' ', h('button', { class: 'link small', 'aria-label': 'Remove the payment of ' + TS.money(p.amount), onclick: function () {
          if (!confirm('Remove this ' + (back ? 'refund' : 'payment') + ' of ' + TS.money(p.amount) + '? Only do this if it was put in by mistake.')) return;
          store.unpay(p.id); screenSent(inv.id, true);
        } }, 'Remove')));
      }));
    if (rows.length && m.left) rows.push(UI.kv(m.state === 'bad' ? 'Not going to be paid' : 'Left to pay', TS.money(m.left)));
    if (m.owe) rows.push(UI.kv('You owe them', TS.money(m.owe)));
    const pay = function (words) { return h('button', { class: 'btn light', onclick: function () { screenPay(inv.id); } }, words); };
    return h('div', { class: 'card' }, h('h2', null, 'Payment'), h('p', null, h('span', { class: 'state ' + says[0] }, says[1])),
      rows.length ? h('dl', { class: 'kv' }, rows) : null,
      m.state === 'bad' ? h('div', { class: 'row' }, pay('They\'ve paid after all'), h('button', { class: 'btn light', onclick: function () { store.unpay('bad-' + inv.id); screenSent(inv.id, true); } }, 'Still owed'))
        : m.open ? h('div', { class: 'row' }, pay('They\'ve paid'), final ? h('button', { class: 'btn light', onclick: function () { screenBad(inv.id); } }, 'Won\'t be paid') : null)
          : m.owe ? h('button', { class: 'btn light', onclick: function () { screenPay(inv.id, true); } }, 'I\'ve paid ' + who + ' back') : null,
      m.open && oncePaid() && !inv.collectedAt ? h('p', { class: 'muted small gap' }, firmGets('Remember to say when it\'s paid: ' + firm + ' don\'t get their copy until then.')) : null);
  }

  /** How much came in, and when. All of it, today, unless they say otherwise. */
  function screenPay(id, refund) {
    const inv = store.invoice(id);
    if (!inv || inv.status !== 'sent') return screenHome();
    const m = store.standing(inv), most = refund ? m.owe : m.left, o = { amount: (most / 100).toFixed(2), on: TS.today() };
    form(refund ? 'Money paid back' : 'They\'ve paid', function () { screenSent(id); }, function () {
      return h('div', { class: 'card' }, h('p', null, h('b', null, inv.data.customer.name), ' · ' + inv.number + ' · ' + TS.money(most) + (refund ? ' to pay back' : ' to pay')),
        UI.field(refund ? 'How much did you pay back?' : 'How much did they pay?', h('div', { class: 'money' }, input(o, 'amount', { inputmode: 'decimal', onfocus: function (e) { e.target.select(); } })),
          refund ? '' : 'If it\'s only part of it, put what they\'ve paid so far. You can add the rest later.'),
        UI.field('When?', input(o, 'on', { type: 'date', max: TS.today() })));
    }, function () {
      const amount = TS.toPence(o.amount), left = store.standing(inv)[refund ? 'owe' : 'left'];
      if (amount == null || amount <= 0) return 'Type the amount, like 250 or 99.50.';
      if (amount > left) return 'That\'s more than the ' + TS.money(left) + (refund ? ' you owe them.' : ' left to pay. Check the amount. If they really paid too much, put ' + TS.money(left) + '.');
      if (!/^20\d\d-\d\d-\d\d$/.test(o.on)) return 'Choose the day it was paid.';
      if (o.on > TS.today()) return 'That day hasn\'t come yet. Choose the day it was paid.';
      store.pay(inv, refund ? 'refund' : 'paid', o.on, amount);
    });
  }

  /** Given up on: the invoice stands, and the firm deals with the tax. */
  function screenBad(id) {
    const inv = store.invoice(id);
    if (!inv || inv.status !== 'sent') return screenHome();
    const m = store.standing(inv), back = function () { screenSent(id); };
    current = 'bad';
    show(visitingBar(), UI.bar('Won\'t be paid', { sub: inv.number, back: back }),
      h('div', { class: 'card' }, h('p', null, 'Mark ' + inv.number + ' as a bad debt if you\'ve given up on the ' + TS.money(m.left) + ' ' + inv.data.customer.name + ' owes you.'),
        h('p', { class: 'muted' }, 'It stays in your list, because you did the work. ' + firmGets(firm + (oncePaid() && !m.received && !inv.collectedAt ? ' only count what you\'ve been paid, so there\'s no tax on it.' : ' will be told, and will sort out the tax.')) + ' If they pay later, you can still say so.'),
        inv.data.dueDate > TS.today() ? h('p', { class: 'muted' }, 'It isn\'t due until ' + TS.ukDate(inv.data.dueDate) + '.') : null),
      h('button', { class: 'btn', onclick: function () { store.pay(inv, 'bad', TS.today()); back(); } }, 'Mark as a bad debt'),
      h('button', { class: 'btn plain', onclick: back }, 'Not yet: they still owe it'));
  }

  // ------------------------------------------------------------------ cancelling

  /** Why? A sale nobody has paid for is still a sale, so cancelling is only for one that was wrong. */
  function screenCancel(id) {
    const inv = store.invoice(id), wasEditing = !!editing && editing.id === id;
    if (!inv) return screenHome();
    /** Not being amended after all: back to how it was sent. */
    const drop = function () { if (editing && editing.id === id) { editing = null; localStorage.removeItem(editKey()); store.putBack(id); } };
    const as = inv.data.was ? inv.data.was.data : inv.data, number = inv.number || (inv.data.was || {}).number, who = as.customer.name;
    const m = store.standing({ id: id, data: as }), told = firmGets(' ' + firm + ' will be told.');
    const choice = function (words, detail, go) { return h('li', null, h('button', { onclick: function () { drop(); go(); } }, h('span', null, h('span', { class: 'who' }, words), h('br'), h('span', { class: 'muted small' }, detail)), h('span', { class: 'muted' }, '›'))); };
    const wrong = choice('It was wrong, or a mistake', 'It\'s cancelled now. It stays in your list, marked cancelled.' + told + ' If ' + who + ' has it, tell them too.', function () { store.cancel(id); store.sync(); screenSent(id); });
    current = 'cancel';
    show(visitingBar(), UI.bar('Cancel ' + number, { sub: who, back: function () { if (wasEditing && editing) screenInvoice(); else screenSent(id); } }),
      as.credit ? h('div', { class: 'card' }, h('ul', { class: 'list' }, wrong))
        : [m.received ? h('div', { class: 'banner' }, h('b', null, who + ' has paid ' + TS.money(m.received) + ' towards it. '), 'So it can\'t just be cancelled: send a credit note for what you\'re taking off. If the payment was a mistake, go back and remove it first.') : null,
          h('div', { class: 'card' }, h('h2', null, 'Why?'), h('ul', { class: 'list' }, m.received ? null : wrong,
            m.open ? choice('They haven\'t paid', 'Don\'t cancel it: mark it as a bad debt if you\'ve given up on it.', function () { screenBad(id); }) : null,
            choice('I\'m taking some or all of it off', 'Send a credit note.' + (as.totals.vatReg ? ' Best if ' + who + ' may have used the invoice for their VAT.' : ''), function () { newCredit(id); })))],
      h('button', { class: 'btn plain', onclick: function () { drop(); screenSent(id); } }, 'Don\'t cancel it'));
  }

  // ------------------------------------------------------------------ the account page

  function screenAccount() {
    current = 'account'; notice = '';
    const c = store.config(), t = store.setting('terms');
    const row = function (name, detail, go) {
      return h('li', null, h('button', { onclick: go }, h('span', null, h('span', { class: 'who' }, name), h('br'), h('span', { class: 'muted small' }, detail)), h('span', { class: 'muted' }, '›')));
    };
    const tax = [c.vat.registered ? 'VAT ' + (c.vat.number || 'number needed') : 'Not VAT registered', c.cis.registered ? 'CIS ' + (Number(c.cis.rate) ? c.cis.rate + '%' : 'gross payment') : ''].filter(Boolean).join(' · ');
    const nCust = store.list('customer').length, nItems = store.list('item').length;
    const back = screenAccount;
    show(visitingBar(), UI.bar('Your account', { sub: store.account ? store.account.username : '', back: function () { screenHome(); } }),
      h('div', { class: 'card' }, h('ul', { class: 'list' },
        row('Business details', c.business.name || 'Name, address and phone', function () { screenBusiness(back); }),
        row('Tax: VAT and CIS', tax, function () { screenTax(back); }),
        row('Bank details', c.bank.accountNumber ? c.bank.sortCode + '  ' + c.bank.accountNumber : 'Not added yet', function () { screenBank(back); }),
        row('How invoices look', 'Layout, colour, logo and message', function () { screenLook(back); }),
        row('Invoice numbers and payment', 'Next is ' + TS.nextNumber(store.setting('numbering'), store.invoices()) + ' · due in ' + t.days + ' days', function () { screenNumbers(back); }))),
      h('div', { class: 'card' }, h('ul', { class: 'list' },
        row('Customers', nCust ? String(nCust) : 'None yet', screenCustomers),
        row('Services and products', nItems ? String(nItems) : 'Optional: add the things you sell often', screenItems))),
      h('p', { class: 'muted small' }, 'Your details and invoices are stored securely in the UK. You and ' + firm + ' can see them.'),
      visiting ? null : h('button', { class: 'btn plain', onclick: signOut }, 'Sign out'));
  }
  async function signOut() {
    if (store.waiting) { await store.sync(); }
    const n = store.waiting;
    if (!confirm(n ? 'Some changes haven\'t been saved to your account yet, because there\'s no internet. If you sign out now they will be LOST. Sign out anyway?'
      : 'Sign out of this phone? You\'ll need your password to get back in.')) return;
    const username = session.last && session.last.username;
    await store.forget(); await session.signOut();
    localStorage.removeItem(editKey());
    history.replaceState(null, '', location.pathname);
    delete asked.join; delete asked.app; asked.u = username;
    store = null;
    screenSignIn(null, username);
  }

  /** A page with a few boxes and a Save button. draw(): what's on it. save(): returns problems, or nothing. */
  function form(title, back, draw, save, buttonText) {
    current = 'form';
    let errors = [];
    const again = function () { paintForm(true); };
    const done = async function () {
      errors = [].concat(await save() || []).filter(Boolean);
      if (errors.length) return paintForm(); 
      back();
    };
    function paintForm(inPlace) {
      (inPlace ? showInPlace : show)(visitingBar(), UI.bar(title, { back: function () { back(); } }), UI.errors(errors), draw(again), h('button', { class: 'btn', onclick: done }, buttonText || 'Save'));
    }
    paintForm();
  }
  const input = function (o, key, more) { return h('input', Object.assign({ value: o[key] == null ? '' : o[key], oninput: function (e) { o[key] = e.target.value; } }, more)); };

  function screenBusiness(back) {
    const b = store.setting('business');
    form('Business details', back, function () {
      return h('div', { class: 'card' },
        UI.field('Name on your invoices', input(b, 'name', { autocapitalize: 'words', autocomplete: 'organization' }), 'If you\'re a limited company, use its full name, including Ltd.'),
        UI.field('Address', h('textarea', { rows: 4, value: b.address, autocapitalize: 'words', oninput: function (e) { b.address = e.target.value; } })),
        UI.field('Phone', input(b, 'phone', { type: 'tel', autocomplete: 'tel' })),
        UI.field('Email', input(b, 'email', { type: 'email', autocapitalize: 'none', autocomplete: 'email' })));
    }, function () {
      ['name', 'address', 'phone', 'email'].forEach(function (k) { b[k] = String(b[k] || '').trim(); });
      if (!b.name) return 'Type your business name.';
      store.saveSetting('business', b);
    });
  }

  function screenTax(back) {
    const v = store.setting('vat'), c = store.setting('cis');
    let warned = '';
    form('Tax: VAT and CIS', back, function (again) {
      return [
        h('div', { class: 'card' }, h('h2', null, 'Are you VAT registered?'),
          UI.seg('VAT registered', [[true, 'Yes'], [false, 'No']], !!v.registered, function (x) { v.registered = x; again(); }),
          v.registered ? h('div', { class: 'gap' }, UI.field('VAT number', input(v, 'number', { inputmode: 'numeric', placeholder: 'GB123456789' }))) : null),
        h('div', { class: 'card' }, h('h2', null, 'Do you work in construction under CIS?'),
          UI.seg('CIS subcontractor', [[true, 'Yes'], [false, 'No']], !!c.registered, function (x) { c.registered = x; again(); }),
          c.registered ? h('div', { class: 'gap' },
            h('p', { class: 'ask' }, 'How much do contractors take off your labour?'),
            UI.seg('CIS rate', [[20, '20%'], [30, '30%'], [0, 'Nothing']], Number(c.rate), function (x) { c.rate = x; again(); }),
            h('p', { class: 'muted small' }, 'Most people are 20%. It\'s 30% if you aren\'t registered for CIS, and nothing if you have gross payment status.'),
            UI.field('UTR (10 digits, if you know it)', input(c, 'utr', { inputmode: 'numeric' }))) : null),
        h('p', { class: 'muted small' }, 'Not sure? Ask ' + firm + '. Changes only affect new invoices.')];
    }, function () {
      const bad = [];
      if (v.registered) {
        const n = TS.vatNumber(v.number);
        if (!n) bad.push('A VAT number has 9 digits, like GB123456789.');
        else if (!TS.vatNumberAddsUp(n) && warned !== n) { warned = n; bad.push('That VAT number doesn\'t look right: please check each digit. If you\'re sure, press Save again.'); }
        v.number = n || v.number;
      }
      if (c.registered && String(c.utr || '').trim()) {
        const u = TS.utr(c.utr);
        if (!u) bad.push('A UTR has 10 digits.');
        c.utr = u || c.utr;
      }
      if (bad.length) return bad;
      store.saveSetting('vat', v); store.saveSetting('cis', c);
    });
  }

  function screenBank(back) {
    const b = store.setting('bank');
    form('Bank details', back, function () {
      return [h('div', { class: 'card' },
        UI.field('Name on the account', input(b, 'accountName', { autocapitalize: 'words' })),
        UI.field('Sort code', input(b, 'sortCode', { inputmode: 'numeric', placeholder: '12-34-56' })),
        UI.field('Account number', input(b, 'accountNumber', { inputmode: 'numeric', placeholder: '8 digits' }))),
        h('p', { class: 'muted small' }, 'These are printed on your invoices so customers can pay you. Please check them carefully.')];
    }, function () {
      const blank = !String(b.sortCode || '').trim() && !String(b.accountNumber || '').trim();
      const s = TS.sortCode(b.sortCode), a = TS.accountNumber(b.accountNumber), bad = [];
      if (!blank && !s) bad.push('A sort code has 6 digits, like 12-34-56.');
      if (!blank && !a) bad.push('An account number has 8 digits. If yours has 7, put a 0 in front.');
      if (bad.length) return bad;
      store.saveSetting('bank', { accountName: String(b.accountName || '').trim(), sortCode: s || '', accountNumber: a || '' });
    });
  }

  const COLOURS = ['#0f6b63', '#1d4ed8', '#1e293b', '#b42318', '#c2570c', '#15803d', '#6d28d9', '#be185d'];
  function screenLook(back) {
    const t = store.setting('template');
    let logo = store.logo(t.logo), box, wait = 0;
    function sample() {
      const cfg = Object.assign(store.config(), { template: t, logo: logo });
      if (!cfg.business.name) cfg.business.name = (store.account && store.account.name) || 'Your business';
      const days = Number(store.setting('terms').days) || 0;
      const inv = { number: TS.invoiceNumber(store.setting('numbering').prefix, 1), date: TS.today(), dueDate: TS.addDays(TS.today(), days), terms: days,
        customer: { name: 'Your customer', address: '1 High Street\nTheir town' },
        lines: [{ desc: 'Work carried out', qty: '2', price: '250', kind: 'labour', vatRate: 20 }, { desc: 'Parts', qty: '1', price: '80', kind: 'materials', vatRate: 20 }] };
      paint(box, TS.invoicePages(inv, cfg));
    }
    const soon = function () { clearTimeout(wait); wait = setTimeout(sample, 250); };
    form('How invoices look', back, function (again) {
      box = h('div', { class: 'pages small' });
      requestAnimationFrame(sample);
      const picker = h('input', { type: 'file', accept: 'image/*', class: 'hide', onchange: async function (e) {
        if (!e.target.files[0]) return;
        try { logo = await UI.shrinkPicture(e.target.files[0]); t.logo = 'new'; again(); } catch (err) { alert(err.message); }
      } });
      return [box,
        h('div', { class: 'card' }, h('h2', null, 'Layout'),
          UI.seg('Layout', [['classic', 'Classic'], ['band', 'Bold'], ['plain', 'Plain']], t.layout, function (x) { t.layout = x; again(); })),
        t.layout === 'plain' ? null : h('div', { class: 'card' }, h('h2', null, 'Colour'),
          h('div', { class: 'swatches' }, COLOURS.map(function (c) {
            return h('button', { class: c === t.colour ? 'on' : '', style: 'background:' + c, 'aria-label': 'Colour ' + c, 'aria-pressed': String(c === t.colour), onclick: function () { t.colour = c; again(); } });
          }), h('label', { class: 'own' + (COLOURS.indexOf(t.colour) < 0 ? ' on' : '') }, 'Other', h('input', { type: 'color', value: t.colour, oninput: function (e) { t.colour = e.target.value; soon(); } })))),
        h('div', { class: 'card' }, h('h2', null, 'Logo'), picker,
          h('div', { class: 'row' }, h('button', { class: 'btn light', onclick: function () { picker.click(); } }, logo ? 'Change logo' : 'Add your logo'),
            logo ? h('button', { class: 'btn light', onclick: function () { logo = null; t.logo = ''; again(); } }, 'Remove') : null)),
        h('div', { class: 'card' }, UI.field('Message at the bottom (optional)', h('textarea', { rows: 3, maxlength: 500, value: t.note, placeholder: 'Thank you for your business.', oninput: function (e) { t.note = e.target.value; soon(); } })))];
    }, function () {
      if (t.logo === 'new') t.logo = store.saveLogo(logo);
      t.note = String(t.note || '').trim();
      store.saveSetting('template', t);
    });
  }

  function screenNumbers(back) {
    const n = store.setting('numbering'), t = store.setting('terms');
    const next = TS.nextNumber(n, store.invoices());
    const o = { prefix: n.prefix, next: next.slice(String(n.prefix).length), days: t.days };
    form('Numbers and payment', back, function () {
      return [h('div', { class: 'card pair' },
        UI.field('Starts with', input(o, 'prefix', { maxlength: 12, autocapitalize: 'characters' })),
        UI.field('Next number', input(o, 'next', { inputmode: 'numeric' }), 'Carry on from your last paper invoice if you like.')),
        h('div', { class: 'card' }, UI.field('Days customers have to pay', input(o, 'days', { inputmode: 'numeric' }), 'Use 0 for "on receipt".'))];
    }, function () {
      const bad = [], prefix = String(o.prefix || '').trim(), num = Number(o.next), days = Number(o.days);
      if (!/^[A-Za-z0-9 \-\/]*$/.test(prefix)) bad.push('Use only letters, numbers, dashes and slashes at the start of the number.');
      if (!/^\d{1,8}$/.test(String(o.next).trim()) || num < 1) bad.push('The next number should be a whole number, like 1 or 152.');
      if (!/^\d{1,3}$/.test(String(o.days).trim())) bad.push('The days to pay should be a number, like 14 or 30.');
      if (!bad.length) {
        const got = TS.nextNumber({ prefix: prefix, next: num }, store.invoices());
        if (got !== TS.invoiceNumber(prefix, num)) bad.push('You\'ve already used that number. The next free one is ' + got + '.');
      }
      if (bad.length) return bad;
      store.saveSetting('numbering', { prefix: prefix, next: num });
      store.saveSetting('terms', { days: days });
    });
  }

  function screenCustomers() {
    current = 'customers';
    const all = store.list('customer');
    show(visitingBar(), UI.bar('Customers', { back: screenAccount }),
      h('button', { class: 'btn', onclick: function () { screenCustomer(null); } }, '＋ Add a customer'),
      all.length ? h('div', { class: 'card' }, h('ul', { class: 'list' }, all.map(function (c) {
        return h('li', null, h('button', { onclick: function () { screenCustomer(c.id); } }, h('span', null, h('span', { class: 'who' }, c.name), c.address ? [h('br'), h('span', { class: 'muted small' }, String(c.address).split(/\n|,/)[0])] : null), h('span', { class: 'muted' }, '›')));
      }))) : h('p', { class: 'muted' }, 'You don\'t have to add customers here: they\'re saved the first time you invoice them.'));
  }
  function screenCustomer(id) {
    const c = id ? store.get('customer', id) : { name: '', address: '' }, cfg = store.config();
    form(id ? 'Customer' : 'New customer', screenCustomers, function (again) {
      return [h('div', { class: 'card' }, UI.field('Name', input(c, 'name', { autocapitalize: 'words' })),
        UI.field('Address', h('textarea', { rows: 4, value: c.address, autocapitalize: 'words', oninput: function (e) { c.address = e.target.value; } }))),
        cfg.cis.registered ? h('div', { class: 'card' }, h('h2', null, 'Do they take CIS off what they pay you?'),
          UI.seg('CIS', [[true, 'Yes'], [false, 'No']], c.cis, function (x) { c.cis = x; again(); })) : null,
        cfg.cis.registered && cfg.vat.registered && c.cis ? h('div', { class: 'card' }, h('h2', null, 'VAT on their invoices'),
          UI.seg('Reverse charge', [[true, 'Reverse charge'], [false, 'Charge VAT']], c.drc !== false, function (x) { c.drc = x; again(); }),
          h('p', { class: 'muted small gap' }, 'Normally the reverse charge: no VAT is added and they pay it to HMRC. Choose Charge VAT only if they aren\'t VAT registered, or have told you in writing they\'re an "end user" or "intermediary".')) : null,
        id ? h('button', { class: 'btn plain', onclick: function () { if (confirm('Remove ' + c.name + ' from your customers? Their invoices stay in your list.')) { store.remove('customer', id); screenCustomers(); } } }, 'Remove customer') : null];
    }, function () {
      c.name = String(c.name || '').trim(); c.address = String(c.address || '').trim();
      if (!c.name) return 'Type the customer\'s name.';
      if (cfg.cis.registered && c.cis == null) return 'Choose Yes or No for CIS.';
      store.save('customer', c);
    });
  }

  function screenItems() {
    current = 'items';
    const all = store.list('item');
    show(visitingBar(), UI.bar('Services and products', { back: screenAccount }),
      h('p', { class: 'muted' }, 'Add the things you charge for often. They become one-tap buttons on a new invoice. You don\'t need any to use the app.'),
      h('button', { class: 'btn', onclick: function () { screenItem(null); } }, '＋ Add one'),
      all.length ? h('div', { class: 'card' }, h('ul', { class: 'list' }, all.map(function (it) {
        return h('li', null, h('button', { onclick: function () { screenItem(it.id); } }, h('span', { class: 'who' }, it.name), h('span', { class: 'amt' }, it.price ? TS.money(it.price) : '')));
      }))) : null);
  }
  function screenItem(id) {
    const it = id ? store.get('item', id) : { name: '', price: null, kind: 'labour', vatRate: 20 }, cfg = store.config();
    const o = { price: it.price ? (it.price / 100).toFixed(2) : '' };
    form(id ? 'Service or product' : 'Add a service or product', screenItems, function (again) {
      return [h('div', { class: 'card' }, UI.field('What is it?', input(it, 'name', { autocapitalize: 'sentences', placeholder: 'Day rate, call-out, skip hire' })),
        UI.field(cfg.vat.registered ? 'Usual price before VAT (optional)' : 'Usual price (optional)', h('div', { class: 'money' }, input(o, 'price', { inputmode: 'decimal', placeholder: '0.00' })))),
        cfg.cis.registered ? h('div', { class: 'card' }, h('h2', null, 'For CIS, is it labour or materials?'), UI.seg('Labour or materials', [['labour', 'Labour'], ['materials', 'Materials']], it.kind, function (x) { it.kind = x; again(); })) : null,
        cfg.vat.registered ? h('div', { class: 'card' }, h('h2', null, 'VAT rate'), UI.seg('VAT rate', [[20, '20%'], [5, '5%'], [0, '0%']], Number(it.vatRate), function (x) { it.vatRate = x; again(); })) : null,
        id ? h('button', { class: 'btn plain', onclick: function () { if (confirm('Remove ' + it.name + '?')) { store.remove('item', id); screenItems(); } } }, 'Remove') : null];
    }, function () {
      it.name = String(it.name || '').trim();
      const p = String(o.price).trim() ? TS.toPence(o.price) : 0;
      if (!it.name) return 'Say what it is.';
      if (p == null || p < 0) return 'The price should be an amount, like 250 or 99.50.';
      it.price = p;
      store.save('item', it);
    });
  }

  // ------------------------------------------------------------------ start

  window.addEventListener('online', function () { if (store) store.sync(); });
  window.addEventListener('offline', function () { if (store && current === 'home') screenHome(true); });
  document.addEventListener('visibilitychange', function () {
    if (!store) return;
    if (document.visibilityState === 'visible') { store.sync(); readyForHomeScreen(); }
    else store.flush();
  });
  const movedOn = TS.movedOn(isStandalone());
  movedOn.then(function (going) {
    if (going || !('serviceWorker' in navigator) || !(location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) return;
    navigator.serviceWorker.register('sw.js').catch(function () { /* works without it, just not offline */ });
  });

  // On an iPhone the icon must open the address in the bar (see readyForHomeScreen), not the manifest's.
  if (!isIos) document.head.append(h('link', { rel: 'manifest', href: 'manifest.webmanifest' }));

  (async function start() {
    if (window.top !== window.self) { show(h('p', null, 'Open this page on its own.')); return; }
    if (await movedOn) return;
    if (visiting) {
      if (!session.who) { location.replace('admin.html'); return; }
      return enter();
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    if (session.who) {
      // A link for a different account, or a new password for this one, comes first.
      if (asked.join) {
        try {
          const link = await TS.openJob('peek', { token: asked.join });
          if (link.found && !link.used && !link.expired) return screenJoin(asked.join);
        } catch (e) { /* no signal: carry on as we are */ }
      }
      return enter();
    }
    if (asked.app) {
      show(UI.bar('Easy Invoice'), h('p', { class: 'muted' }, 'Opening your account…'));
      try {
        const r = await TS.openJob('open', { token: asked.app });
        if (r.ok) { session.keep(r.session); return enter(); }
        return screenSignIn(null, r.username);
      } catch (e) { return screenSignIn(e.kind === 'offline' ? 'You need the internet the first time. Check your signal, then sign in.' : null); }
    }
    if (asked.join) return screenJoin(asked.join);
    screenSignIn();
  })().catch(function (e) {
    show(UI.bar('Easy Invoice'), UI.errors('Something went wrong opening the app (' + e.message + '). Close it and open it again.'));
  });

  window.TradeSlip = { get store() { return store; }, session: session };   // for testing
})();
