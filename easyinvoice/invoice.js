/* Easy Invoice: invoice maths, money, and checks on what is typed. Shared by the app, the firm's page and the tests.
   All money is held in whole pence, so nothing is lost to rounding. */
(function (g) {
  'use strict';
  const TS = g.TS = g.TS || {};

  // ------------------------------------------------------------------ money

  /** "1,234.50", "£12" or 12.5 -> pence. Anything else (letters, 3 decimals, empty) -> null. */
  TS.toPence = function (value) {
    if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : null;
    const s = String(value == null ? '' : value).replace(/[£,\s]/g, '');
    const m = /^(-?)(\d*)(?:\.(\d{0,2}))?$/.exec(s);
    if (!m || (m[2] === '' && !m[3])) return null;
    const pence = Number(m[2] || 0) * 100 + Number(((m[3] || '') + '00').slice(0, 2));
    return m[1] ? -pence : pence;
  };

  /** "2", "2.5", "0.25" -> a quantity with up to 2 decimals, or null. */
  TS.toQty = function (value) {
    const s = String(value == null ? '' : value).replace(/\s/g, '');
    if (s === '') return 1;
    if (!/^\d*(\.\d{0,2})?$/.test(s) || s === '.') return null;
    const q = Number(s);
    return q > 0 ? q : null;
  };

  /** 123456 -> "£1,234.56"; -500 -> "-£5.00". */
  TS.money = function (pence) {
    const p = Math.round(pence || 0);
    const abs = Math.abs(p);
    const pounds = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
    return (p < 0 ? '-' : '') + '£' + pounds + '.' + String(abs % 100).padStart(2, '0');
  };

  // ------------------------------------------------------------------ dates

  TS.today = function () {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  /** "2026-12-21" -> "21/12/2026" */
  TS.ukDate = function (iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
  };
  TS.addDays = function (iso, days) {
    const [y, mo, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, mo - 1, d + Number(days || 0)));
    return t.toISOString().slice(0, 10);
  };

  // ------------------------------------------------------------------ the rules

  /** Whether CIS and the reverse charge apply to an invoice for this customer. */
  TS.rulesFor = function (customer, cfg) {
    const vatReg = !!(cfg.vat && cfg.vat.registered);
    const cisReg = !!(cfg.cis && cfg.cis.registered);
    const cisOn = cisReg && !!(customer && customer.cis);
    return {
      vatReg,
      cisOn,
      cisRate: cisOn ? Number(cfg.cis.rate) || 0 : 0,
      // The construction reverse charge: both VAT registered, CIS work, customer not an end user.
      drc: vatReg && cisOn && !!customer.drc,
    };
  };

  /**
   * Works out an invoice.
   * lines: [{desc, qty, price, kind: 'labour'|'materials', vatRate}] with qty and price as typed.
   * Returns null figures for a line that can't be read; see TS.problems.
   */
  TS.calc = function (lines, customer, cfg) {
    const r = TS.rulesFor(customer, cfg);
    const rows = (lines || []).map(function (l) {
      const qty = TS.toQty(l.qty);
      const unit = TS.toPence(l.price);
      const net = qty == null || unit == null ? null : Math.round(qty * unit);
      const vatRate = r.vatReg ? (l.vatRate == null ? 20 : Number(l.vatRate)) : 0;
      const kind = l.kind === 'materials' ? 'materials' : 'labour';
      return { desc: String(l.desc || '').trim(), qty, unit, net, vatRate, kind };
    });
    const ok = rows.filter(function (x) { return x.net != null; });
    const net = ok.reduce(function (a, x) { return a + x.net; }, 0);

    // VAT is worked out on the total for each rate.
    const byRate = {};
    ok.forEach(function (x) { if (r.vatReg) byRate[x.vatRate] = (byRate[x.vatRate] || 0) + x.net; });
    const vatByRate = Object.keys(byRate).map(Number).sort(function (a, b) { return b - a; })
      .map(function (rate) { return { rate, net: byRate[rate], vat: Math.round(byRate[rate] * rate / 100) }; });
    const vat = vatByRate.reduce(function (a, x) { return a + x.vat; }, 0);

    // CIS is deducted from labour only: never from materials or VAT. Rounded down to the penny.
    const labour = ok.filter(function (x) { return x.kind === 'labour'; }).reduce(function (a, x) { return a + x.net; }, 0);
    const materials = net - labour;
    const cisDeduction = r.cisOn ? Math.floor(labour * r.cisRate / 100) : 0;

    const vatCharged = r.drc ? 0 : vat;
    const total = net + vatCharged;
    return {
      rows, net, vatByRate, vat, vatCharged, vatReverse: r.drc ? vat : 0,
      vatReg: r.vatReg, drc: r.drc, cisOn: r.cisOn, cisRate: r.cisRate,
      labour: r.cisOn ? labour : 0, materials: r.cisOn ? materials : 0,
      cisDeduction, total, due: total - cisDeduction,
    };
  };

  /** Plain-English reasons an invoice can't be sent yet. */
  TS.problems = function (inv, cfg) {
    const out = [];
    if (!inv.customer || !String(inv.customer.name || '').trim()) out.push('Choose who the invoice is for.');
    const lines = inv.lines || [];
    if (!lines.length) out.push('Add what the invoice is for.');
    lines.forEach(function (l, i) {
      const n = lines.length > 1 ? ' on line ' + (i + 1) : '';
      if (!String(l.desc || '').trim()) out.push('Say what the work was' + n + '.');
      if (TS.toPence(l.price) == null) out.push('Type the amount' + n + ', like 250 or 99.50.');
      else if (TS.toPence(l.price) <= 0) out.push('The amount' + n + ' must be more than £0.');
      if (TS.toQty(l.qty) == null) out.push('The quantity' + n + ' should be a number, like 1 or 2.5.');
    });
    if (!inv.date) out.push('Choose the invoice date.');
    if (cfg) {
      if (!String((cfg.business || {}).name || '').trim()) out.push('Add your business name, under Account.');
      if (cfg.vat && cfg.vat.registered && !TS.vatNumber(cfg.vat.number)) out.push('Add your VAT number, under Account.');
    }
    return out;
  };

  // ------------------------------------------------------------------ what has been paid

  /** The same day so many months on, or the last day of a shorter month. */
  TS.addMonths = function (iso, months) {
    const [y, mo, d] = iso.split('-').map(Number);
    const last = new Date(Date.UTC(y, mo + months, 0)).getUTCDate();
    return new Date(Date.UTC(y, mo - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
  };

  /**
   * How a sent invoice stands. d: its data. payments: those for it, [{type: 'paid'|'refund'|'bad', on, amount}].
   * credits: the data of the credit notes for it that still stand. Sums as public.invoice_money on the server.
   * state: 'cancelled', 'credit' (it is a credit note), 'unpaid', 'part', 'paid', 'credited' (credit notes cover it all)
   * or 'bad' (the client has given up on what is left).
   */
  TS.standing = function (d, payments, credits, today) {
    const add = function (list, get) { return (list || []).reduce(function (a, x) { return a + (get(x) || 0); }, 0); };
    const due = (d.totals && d.totals.due) || 0;
    const received = add(payments, function (p) { return p.type === 'paid' ? p.amount : 0; });
    const paid = received - add(payments, function (p) { return p.type === 'refund' ? p.amount : 0; });
    const credited = add(credits, function (c) { return c.totals && c.totals.due; });
    const owed = due - credited - paid, bad = (payments || []).find(function (p) { return p.type === 'bad'; });
    const state = d.cancelled ? 'cancelled' : d.credit ? 'credit' : owed <= 0 ? (credited && credited >= due ? 'credited' : 'paid')
      : bad ? 'bad' : received > 0 ? 'part' : 'unpaid';
    const open = state === 'unpaid' || state === 'part';
    return {
      state: state, due: due, received: received, paid: paid, credited: credited,
      left: open || state === 'bad' ? owed : 0, owe: d.cancelled || d.credit ? 0 : Math.max(0, -owed),   // owe: they've paid too much
      open: open, overdue: open && !!d.dueDate && d.dueDate < (today || TS.today()),
      settled: received > 0 && (owed <= 0 || !!bad), bad: bad && owed > 0 ? bad.on : '',
      last: (payments || []).filter(function (p) { return p.type === 'paid'; }).map(function (p) { return p.on; }).sort().pop() || '',
    };
  };
  /**
   * The credit notes, out of these invoices, that still take something off. One that is being changed counts as it was sent
   * until the new one goes or it is thrown away: it can still be left as it was, so what it took off isn't free to take off again.
   */
  TS.creditNotes = function (invoices) {
    return (invoices || []).filter(function (i) { return i.data.credit && !i.deleted; })
      .map(function (i) { return i.status === 'sent' ? i : Object.assign({}, i, { data: (i.data.was || {}).data }); })
      .filter(function (i) { return i.data && !i.data.cancelled; });
  };
  /** The first day VAT on a bad debt can be claimed back: six months after it was due, or after the invoice if that is later. */
  TS.vatReliefFrom = function (d) { return TS.addMonths(d.dueDate > d.date ? d.dueDate : d.date, 6); };

  // ------------------------------------------------------------------ invoice numbers

  TS.invoiceNumber = function (prefix, n) {
    return String(prefix == null ? 'INV-' : prefix) + String(n).padStart(4, '0');
  };
  /** The next free number: one more than the highest used with this prefix, or where the client asked to start. */
  TS.nextNumber = function (numbering, invoices) {
    const prefix = String(numbering && numbering.prefix != null ? numbering.prefix : 'INV-');
    let next = Math.max(1, Math.floor(Number(numbering && numbering.next) || 1));
    (invoices || []).forEach(function (inv) {
      if (inv.deleted || !inv.number || inv.number.slice(0, prefix.length) !== prefix) return;
      const rest = inv.number.slice(prefix.length);
      if (/^\d{1,9}$/.test(rest)) next = Math.max(next, Number(rest) + 1);
    });
    return TS.invoiceNumber(prefix, next);
  };

  TS.pdfFileName = function (inv) {
    const who = String(inv.customer && inv.customer.name || '').replace(/[^A-Za-z0-9 &.\-]/g, '').trim().slice(0, 40);
    return (inv.credit ? 'Credit note ' : 'Invoice ') + inv.number.replace(/[^A-Za-z0-9\-]/g, '') + (who ? ' - ' + who : '') + '.pdf';
  };

  // ------------------------------------------------------------------ checks on what is typed: the tidy form, or null

  TS.vatNumber = function (v) {
    const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GB/, '');
    return /^\d{9}(\d{3})?$/.test(s) ? 'GB' + s : null;
  };
  /** HMRC's own check digits: false means a digit has almost certainly been mistyped. */
  TS.vatNumberAddsUp = function (v) {
    const s = (TS.vatNumber(v) || '').slice(2, 11);
    if (s.length !== 9) return false;
    let sum = Number(s.slice(7));
    for (let i = 0; i < 7; i++) sum += Number(s[i]) * (8 - i);
    return sum % 97 === 0 || (sum + 55) % 97 === 0;
  };
  TS.utr = function (v) { const s = String(v || '').replace(/[\sK]/gi, ''); return /^\d{10}$/.test(s) ? s : null; };
  TS.sortCode = function (v) { const s = String(v || '').replace(/[\s\-]/g, ''); return /^\d{6}$/.test(s) ? s.replace(/(\d\d)(\d\d)(\d\d)/, '$1-$2-$3') : null; };
  TS.accountNumber = function (v) { const s = String(v || '').replace(/[\s\-]/g, ''); return /^\d{8}$/.test(s) ? s : null; };

  // ------------------------------------------------------------------ odds and ends

  TS.bytesToBase64 = function (bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };

  /** The address part Invoice Collector makes from a client's name: "Smith Builders Ltd" -> "smithbuilders". */
  TS.collectorName = function (name) {
    const plain = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[\s,]*\b(?:ltd|limited|llp|plc|cic)\b\.?\s*$/i, '');
    return plain.toLowerCase().replace(/[^a-z0-9]/g, '');
  };

  TS.uid = function () {
    if (g.crypto && g.crypto.randomUUID) return g.crypto.randomUUID();
    const b = g.crypto.getRandomValues(new Uint8Array(16));   // older phones: the same kind of id, made by hand
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    const x = Array.from(b, function (v) { return v.toString(16).padStart(2, '0'); }).join('');
    return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20)].join('-');
  };
})(typeof window !== 'undefined' ? window : globalThis);
