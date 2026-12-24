/* Easy Invoice: the client's account on this phone. Every change is saved here first, so the app works with no signal,
   and is sent to the server when there is one. The server's side is the function "sync" in supabase/migrations. */
(function (g) {
  'use strict';
  const TS = g.TS = g.TS || {};

  // ------------------------------------------------------------------ saved on the phone (IndexedDB: room for years of invoices)

  let opening = null;
  function db() {
    if (!opening) {
      opening = new Promise(function (ok, no) {
        const r = indexedDB.open('tradeslip', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('accounts'); };
        r.onsuccess = function () { r.result.onclose = function () { opening = null; }; ok(r.result); };
        r.onerror = function () { no(r.error); };
      });
      opening.catch(function () { opening = null; });
    }
    return opening;
  }
  async function disk(mode, act) {
    for (let go = 0; ; go++) {
      try {
        const d = await db();
        return await new Promise(function (ok, no) {
          const t = d.transaction('accounts', mode), r = act(t.objectStore('accounts'));
          t.oncomplete = function () { ok(r.result); };
          t.onerror = t.onabort = function () { no(t.error || new Error('not saved')); };
        });
      } catch (e) {
        opening = null;   // iPhones sometimes drop the connection while the app is in the background: open it again
        if (go) throw e;
      }
    }
  }

  const SETTINGS = {
    business: { name: '', address: '', phone: '', email: '' },
    vat: { registered: false, number: '' },
    cis: { registered: false, rate: 20, utr: '' },
    bank: { accountName: '', sortCode: '', accountNumber: '' },
    terms: { days: 30 },
    numbering: { prefix: 'INV-', next: 1 },
    template: { layout: 'classic', colour: '#0f6b63', logo: '', note: '' },
  };
  const LISTS = { setting: 'settings', customer: 'customers', item: 'items', logo: 'logos', payment: 'payments' };

  /**
   * Opens an account. session: from TS.session. onChange: called when something arrives from the server.
   * visiting: the firm looking into a client's account, so nothing is left behind on this device.
   */
  TS.openStore = async function (accountId, session, onChange, visiting) {
    let S = null;
    if (!visiting) { try { S = await disk('readonly', function (o) { return o.get(accountId); }); } catch (e) { S = null; } }
    S = S || { v: 2, rev: 0, account: null, settings: {}, customers: {}, items: {}, logos: {}, payments: {}, invoices: {}, waiting: {}, stuck: {} };
    // Saved by a version that didn't know about payments, and passed over any it was sent: ask for everything again.
    if (S.v < 2) { S.v = 2; S.payments = {}; S.rev = 0; }
    let last = 0;      // each change is stamped later than the one before, even if the phone's clock jumps back
    const stamp = function () { last = Math.max(Date.now(), last + 1); return new Date(last).toISOString(); };

    // ---------------------------------------------------------------- saving

    let saving = null, again = false;
    function save() {
      if (visiting) return Promise.resolve();
      if (saving) { again = true; return saving; }
      saving = (async function () {
        do { again = false; await disk('readwrite', function (o) { return o.put(S, accountId); }); } while (again);
        store.unsaved = false;
      })().catch(function () { store.unsaved = true; onChange('unsaved'); }).finally(function () { saving = null; });
      return saving;
    }
    function changed(key, at) { S.waiting[key] = at; delete S.stuck[key]; save(); soon(); }

    // ---------------------------------------------------------------- sending and receiving

    let syncing = null, timer = null;
    function soon() { clearTimeout(timer); timer = setTimeout(sync, 400); }

    function parcel(keys) {
      const push = { records: [], invoices: [] }, sent = {};
      keys.forEach(function (key) {
        const at = key.indexOf(':'), kind = key.slice(0, at), id = key.slice(at + 1);
        sent[key] = S.waiting[key];
        if (kind === 'invoice') {
          const inv = S.invoices[id];
          if (!inv) return;
          const out = { id: id, number: inv.number || '', status: inv.status, at: S.waiting[key], deleted: !!inv.deleted, data: inv.data };
          if (inv.undo) out.undo = inv.undo;
          if (inv.status === 'sent') {
            out.sentAt = inv.sentAt;
            out.confirmed = !!inv.confirmed;
            try { out.pdf = TS.bytesToBase64(store.pdf(inv)); }
            catch (e) { S.stuck[key] = 'The PDF couldn\'t be made (' + e.message + ').'; delete sent[key]; return; }
          }
          push.invoices.push(out);
        } else {
          const r = S[LISTS[kind]][id];
          if (r) push.records.push({ kind: kind, id: id, data: r.data, deleted: !!r.deleted, at: S.waiting[key] });
        }
      });
      return { push: push, sent: sent };
    }
    function take(answer) {
      (answer.records || []).forEach(function (r) {
        if (S.waiting[r.kind + ':' + r.id] || !LISTS[r.kind]) return;   // changed here since: ours goes up next
        if (r.deleted) delete S[LISTS[r.kind]][r.id]; else S[LISTS[r.kind]][r.id] = { data: r.data };
      });
      (answer.invoices || []).forEach(function (i) {
        // One changed here goes up next. A sent invoice on the server stands, unless it's the one being confirmed or replaced here.
        const mine = S.invoices[i.id];
        if (S.waiting['invoice:' + i.id] && (i.status !== 'sent' || (mine && replacing(mine).indexOf(i.data.madeAt) >= 0))) return;
        if (i.status === 'sent') { delete S.waiting['invoice:' + i.id]; delete S.stuck['invoice:' + i.id]; }
        if (i.deleted) delete S.invoices[i.id];
        else S.invoices[i.id] = { id: i.id, number: i.number, status: i.status, data: i.data, at: i.at, sentAt: i.sentAt, collectedAt: i.collectedAt, holdUntil: i.holdUntil, confirmed: i.confirmed };
      });
      S.rev = answer.rev;
      S.account = answer.account;
    }
    /** Every version of an invoice that the server may still hold and this phone's change replaces. */
    const replacing = function (inv) { return (inv.undo || []).concat(inv.data.madeAt).filter(Boolean); };
    /** Changes to a sent invoice that another phone had changed first: that one stands, and what was changed here is kept
        as an invoice of its own. If it was sent too, the firm gets both, under the one number, and is warned. */
    function beaten(answer) {
      (answer.refused || []).forEach(function (id) {
        const mine = S.invoices[id], key = 'invoice:' + id, stands = (answer.invoices || []).find(function (i) { return i.id === id; });
        delete S.waiting[key]; delete S.stuck[key];
        if (!mine || mine.deleted || (stands && stands.data.madeAt === mine.data.madeAt)) return;
        const at = stamp(), copy = Object.assign({}, mine, { id: TS.uid(), at: at, data: Object.assign({}, mine.data) });
        delete copy.undo; delete copy.data.was;
        if (copy.status !== 'sent') copy.number = '';
        S.invoices[copy.id] = copy;
        S.waiting['invoice:' + copy.id] = at;
        store.moved[id] = copy.id;
        onChange('beaten', stands ? stands.number : mine.number);
      });
    }
    async function exchange(keys) {
      const p = parcel(keys);
      const answer = await session.rpc('sync', { p_account: accountId, p_since: S.rev, p_push: p.push });
      if (answer.paused) { store.paused = true; return false; }
      store.paused = false;
      // Heard back: these are safely there, unless they were changed again in the meantime.
      keys.forEach(function (k) {
        if (!p.sent[k] || S.waiting[k] !== p.sent[k]) return;
        delete S.waiting[k];
        const inv = k.slice(0, 8) === 'invoice:' && S.invoices[k.slice(8)];
        if (inv && inv.deleted) delete S.invoices[k.slice(8)];
      });
      beaten(answer);
      take(answer);
      return answer.more;
    }
    /** Sends what is waiting and collects what is new. Safe to call at any time: one run at a time. */
    function sync() {
      if (syncing) { store.askAgain = true; return syncing; }
      clearTimeout(timer);
      syncing = (async function () {
        let more = true, before = JSON.stringify([S.rev, S.account, store.state]);
        store.busy = true;
        while (more || store.askAgain) {
          store.askAgain = false;
          const ready = Object.keys(S.waiting).filter(function (k) { return !S.stuck[k]; });
          // Invoices carry their PDF, so only a few go at once.
          const invoices = ready.filter(function (k) { return k.slice(0, 8) === 'invoice:'; }).slice(0, 5);
          const keys = ready.filter(function (k) { return k.slice(0, 8) !== 'invoice:'; }).slice(0, 200).concat(invoices);
          try { more = await exchange(keys); }
          catch (e) {
            if (e.kind !== 'refused' || !keys.length || e.status === 403) throw e;
            // Something in there isn't acceptable. Send them one by one, so it doesn't hold up the rest.
            for (const k of keys) {
              try { await exchange([k]); }
              catch (one) { if (one.kind !== 'refused' || one.status === 403) throw one; S.stuck[k] = one.message; }
            }
            more = true;
          }
          if (store.paused) break;
          if (Object.keys(S.waiting).some(function (k) { return !S.stuck[k]; })) more = true;
          await save();
        }
        store.state = store.paused ? 'paused' : 'ok';
        store.synced = true;
        if (before !== JSON.stringify([S.rev, S.account, store.state])) onChange('sync');
      })().catch(function (e) {
        const was = store.state;
        store.state = e.kind === 'signin' ? 'signin' : e.kind === 'offline' ? 'offline' : 'error';
        store.error = e.message;
        save();
        if (store.state === 'offline') { clearTimeout(timer); timer = setTimeout(sync, 60000); }
        if (was !== store.state) onChange('sync');
      }).finally(function () { store.busy = false; syncing = null; });
      return syncing;
    }

    // ---------------------------------------------------------------- what the screens use

    const store = {
      id: accountId, visiting: !!visiting, state: 'new', synced: false, busy: false, paused: false, unsaved: false, error: '',
      moved: {},   // invoices whose changes were kept under a new id (see beaten): old id -> new
      sync: sync,
      get account() { return S.account; },
      get known() { return !!S.account; },
      /** How many changes haven't reached the server yet. */
      get waiting() { return Object.keys(S.waiting).length; },
      isWaiting: function (inv) { return !!S.waiting['invoice:' + inv.id]; },
      stuck: function () { return Object.keys(S.stuck).map(function (k) { return { key: k, why: S.stuck[k] }; }); },

      /** A section of the settings, with anything not filled in yet as its default. */
      setting: function (name) { return Object.assign({}, SETTINGS[name], (S.settings[name] || {}).data); },
      hasSetting: function (name) { return !!S.settings[name]; },
      saveSetting: function (name, data) { S.settings[name] = { data: data }; changed('setting:' + name, stamp()); },
      /** Everything an invoice is made from. */
      config: function () {
        const c = {};
        ['business', 'vat', 'cis', 'bank', 'template'].forEach(function (n) { c[n] = store.setting(n); });
        c.logo = store.logo(c.template.logo);
        return c;
      },
      logo: function (id) { const l = id && S.logos[id]; return l ? l.data : null; },
      saveLogo: function (data) {
        const id = 'logo-' + TS.uid();
        S.logos[id] = { data: data };
        changed('logo:' + id, stamp());
        return id;
      },

      list: function (kind) {
        const all = S[LISTS[kind]];
        return Object.keys(all).filter(function (id) { return !all[id].deleted; })
          .map(function (id) { return Object.assign({ id: id }, all[id].data); })
          .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'en-GB', { sensitivity: 'base' }); });
      },
      get: function (kind, id) { const r = S[LISTS[kind]][id]; return r && !r.deleted ? Object.assign({ id: id }, r.data) : null; },
      save: function (kind, value) {
        const id = value.id || TS.uid(), data = Object.assign({}, value);
        delete data.id;
        S[LISTS[kind]][id] = { data: data };
        changed(kind + ':' + id, stamp());
        return id;
      },
      remove: function (kind, id) {
        const r = S[LISTS[kind]][id];
        if (r) { S[LISTS[kind]][id] = { data: r.data, deleted: true }; changed(kind + ':' + id, stamp()); }
      },

      /** Newest first. */
      invoices: function () {
        return Object.keys(S.invoices).map(function (id) { return S.invoices[id]; }).filter(function (i) { return !i.deleted; })
          .sort(function (a, b) { return String(b.sentAt || b.at).localeCompare(String(a.sentAt || a.at)); });
      },
      invoice: function (id) { const i = S.invoices[id]; return i && !i.deleted ? i : null; },
      saveInvoice: function (inv) {
        const held = S.invoices[inv.id];
        if (held && held.status === 'sent') return;    // only by reopening it first
        const at = stamp();
        S.invoices[inv.id] = Object.assign({}, inv, { at: at });
        if (held && held.undo) S.invoices[inv.id].undo = held.undo;
        changed('invoice:' + inv.id, at);
        return save();
      },

      // What has been paid is kept apart from the invoice, so marking one paid never changes it or its PDF.
      /** Works out how invoices stand (TS.standing). Ask for it once for a whole list. */
      standings: function () {
        const paid = {}, credits = {};
        Object.keys(S.payments).forEach(function (id) {
          const p = S.payments[id];
          if (!p.deleted) (paid[p.data.invoice] = paid[p.data.invoice] || []).push(Object.assign({ id: id }, p.data));
        });
        store.invoices().forEach(function (i) { if (i.data.credit && i.status === 'sent' && !i.data.cancelled) (credits[i.data.credit.of] = credits[i.data.credit.of] || []).push(i); });
        return function (inv) {
          const list = (paid[inv.id] || []).sort(function (a, b) { return a.on < b.on ? -1 : a.on > b.on ? 1 : 0; }), notes = credits[inv.id] || [];
          return Object.assign(TS.standing(inv.data, list, notes.map(function (c) { return c.data; })), { payments: list, credits: notes });
        };
      },
      standing: function (inv) { return store.standings()(inv); },
      /** type: 'paid' or 'refund', with an amount in pence, or 'bad': they've given up on the rest. */
      pay: function (inv, type, on, amount) {
        const id = type === 'bad' ? 'bad-' + inv.id : TS.uid(), data = { invoice: inv.id, type: type, on: on };
        if (type !== 'bad') data.amount = amount;
        S.payments[id] = { data: data };
        changed('payment:' + id, stamp());
        store.confirm(inv.id);   // if it's been paid, it was sent, and it was right
      },
      unpay: function (id) { store.remove('payment', id); },

      /** Has the client said it's right (or a day gone by)? Then the firm has it, or is about to. */
      isFinal: function (inv) {
        if (!inv || inv.status !== 'sent') return false;
        return !!inv.confirmed || !!inv.collectedAt || Date.now() >= new Date(store.confirmsAt(inv)).getTime();
      },
      /** When one nobody confirms counts as confirmed. The server decides; until it has answered, a day after sending. */
      confirmsAt: function (inv) { return inv.holdUntil || new Date(new Date(inv.sentAt).getTime() + 86400000).toISOString(); },
      confirm: function (id) {
        const inv = S.invoices[id];
        if (!inv || inv.status !== 'sent' || inv.confirmed) return;
        const at = stamp();
        S.invoices[id] = Object.assign({}, inv, { confirmed: true, at: at });
        changed('invoice:' + id, at);
      },
      /** Takes a sent invoice back to being written, under the same number. `was` is how it went, to put it back. */
      reopen: function (id) {
        const inv = S.invoices[id];
        if (!inv || inv.deleted || inv.status !== 'sent' || inv.data.cancelled) return false;
        const d = inv.data, at = stamp();
        S.invoices[id] = { id: id, number: inv.number, status: 'draft', at: at, undo: replacing(inv),
          data: { customerId: d.customerId, customer: d.customer, date: d.date, ref: d.ref, lines: d.lines, credit: d.credit,
            was: { number: inv.number, sentAt: inv.sentAt, holdUntil: inv.holdUntil, collectedAt: inv.collectedAt, final: store.isFinal(inv), data: d } } };
        changed('invoice:' + id, at);
        return true;
      },
      /** Nothing changed after all: exactly as it was sent. */
      putBack: function (id) {
        const inv = S.invoices[id], was = inv && inv.status !== 'sent' && inv.data.was;
        if (!was) return false;
        const at = stamp();
        S.invoices[id] = { id: id, number: was.number, status: 'sent', at: at, sentAt: was.sentAt, holdUntil: was.holdUntil, collectedAt: was.collectedAt,
          confirmed: was.final, undo: inv.undo, data: was.data };
        changed('invoice:' + id, at);
        return true;
      },
      /** A last version of the invoice, marked cancelled: its number stays used, and the firm is told. */
      cancel: function (id) {
        const inv = S.invoices[id];
        if (!inv || inv.status !== 'sent' || inv.data.cancelled) return;
        const at = stamp();
        S.invoices[id] = { id: id, number: inv.number, status: 'sent', at: at, sentAt: inv.sentAt, confirmed: true, undo: replacing(inv),
          data: Object.assign({}, inv.data, { cancelled: TS.today(), madeAt: at }) };
        changed('invoice:' + id, at);
      },
      removeInvoice: function (id) {
        const inv = S.invoices[id];
        if (!inv || inv.status === 'sent') return;
        S.invoices[id] = Object.assign({}, inv, { deleted: true });
        changed('invoice:' + id, stamp());
      },
      /** The PDF, exactly as it was sent: made from the details saved with the invoice, not today's settings. */
      pdf: function (inv) { return TS.invoicePdf(store.printable(inv), store.configFor(inv)); },
      printable: function (inv) { return Object.assign({ number: inv.number }, inv.data); },
      configFor: function (inv) {
        const c = inv.data.config;
        if (!c) return store.config();
        return Object.assign({}, c, { logo: store.logo(c.template && c.template.logo) });
      },

      /** Signing out: takes the account off this phone. */
      forget: async function () {
        clearTimeout(timer);
        if (syncing) { try { await syncing; } catch (e) { /* going anyway */ } }
        if (!visiting) await disk('readwrite', function (o) { return o.delete(accountId); });
      },
      flush: save,
    };
    return store;
  };
  TS.settingDefaults = SETTINGS;
})(window);
