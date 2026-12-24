/* Easy Invoice: makes the invoice PDF on the phone. A small PDF writer using the built-in Helvetica fonts, so the
   text is real text (Invoice Collector and Invoice Assist can read it) and nothing is downloaded. */
(function (g) {
  'use strict';
  const TS = g.TS = g.TS || {};

  TS.APP = 'Easy Invoice';   // written inside each new PDF, and kept with the invoice so it can be remade exactly

  const INK = [20, 24, 31], GREY = [100, 108, 120], RULE = [210, 214, 220];

  // Character widths (per 1000) for WinAnsi codes 32-255, from the standard Helvetica metrics.
  const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,278,278,0,278,278,278,278,278,278,278,278,278,278,278,0,278,0,0,278,278,278,278,278,278,278,278,278,278,278,278,0,278,278,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
  const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,278,278,0,278,278,278,278,278,278,278,278,278,278,278,0,278,0,0,278,278,278,278,278,278,278,278,278,278,278,278,0,278,278,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
  const SWAP = { '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2013': '-', '\u2014': '-',
    '\u2026': '...', '\u00A0': ' ', '\u20AC': 'EUR ', '\u2022': '-', '\n': ' ', '\r': '', '\t': ' ' };

  /** Text the built-in fonts can show: Latin-1, with curly quotes and dashes made plain. */
  function clean(s) {
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
      if (SWAP[ch] !== undefined) { out += SWAP[ch]; continue; }
      const c = ch.codePointAt(0);
      out += (c >= 32 && c < 127) || (c >= 160 && c <= 255) ? ch : '?';
    }
    return out;
  }
  function width(s, size, bold) {
    const t = bold ? HELVB : HELV;
    let w = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      w += c >= 32 && c <= 255 ? (t[c - 32] || 556) : 556;
    }
    return w * size / 1000;
  }
  /** Splits text into lines no wider than maxW. */
  function wrap(text, size, bold, maxW) {
    const lines = [];
    String(text == null ? '' : text).split(/\r?\n/).forEach(function (para) {
      let line = '';
      clean(para).split(' ').forEach(function (word) {
        while (width(word, size, bold) > maxW && word.length > 1) {   // a word too long for the column
          let cut = word.length - 1;
          while (cut > 1 && width(word.slice(0, cut), size, bold) > maxW) cut--;
          if (line) { lines.push(line); line = ''; }
          lines.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        const tryLine = line ? line + ' ' + word : word;
        if (width(tryLine, size, bold) <= maxW) line = tryLine;
        else { if (line) lines.push(line); line = word; }
      });
      lines.push(line);
    });
    return lines;
  }
  const num = function (n) { return (Math.round(n * 100) / 100).toString(); };
  const esc = function (s) { return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); };
  const rgb = function (c) { return c.map(function (v) { return num(v / 255); }).join(' '); };

  /** A4 pages, measured in points from the TOP left, to keep the layout code readable. */
  function Pdf() {
    this.W = 595.28; this.H = 841.89; this.pages = [];
    this.newPage();
  }
  Pdf.prototype.newPage = function () { this.ops = []; this.pages.push(this.ops); };

  // Each page is a list of plain drawing steps. bytes() writes them as a PDF; TS.paintPage draws the same steps on
  // the screen, so a preview always matches the file.
  Pdf.prototype.text = function (x, y, s, o) {
    o = o || {};
    const size = o.size || 10, bold = !!o.bold, str = clean(s), w = width(str, size, bold);
    if (o.align === 'right') x -= w; else if (o.align === 'center') x -= w / 2;
    this.ops.push({ k: 'text', x: x, y: y, s: str, size: size, bold: bold, color: o.color || INK, w: w });
    return w;
  };
  Pdf.prototype.rect = function (x, y, w, h, fill) { this.ops.push({ k: 'rect', x: x, y: y, w: w, h: h, color: fill }); };
  Pdf.prototype.line = function (x1, y1, x2, y2, o) {
    o = o || {};
    this.ops.push({ k: 'line', x: x1, y: y1, x2: x2, y2: y2, color: o.color || RULE, width: o.width || 0.6 });
  };
  Pdf.prototype.image = function (x, y, w, h, logo) { this.ops.push({ k: 'image', x: x, y: y, w: w, h: h, logo: logo }); };

  /** The finished file, as bytes. The same invoice always gives exactly the same bytes. */
  Pdf.prototype.bytes = function (info) {
    const objs = [], H = this.H, W = this.W;
    const add = function (body) { objs.push(body); return objs.length; };
    const catalog = add(null), pagesId = add(null);
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const when = 'D:' + String(info.made || new Date().toISOString()).replace(/[^0-9]/g, '').slice(0, 14).padEnd(14, '0') + 'Z';
    const by = esc(clean(info.by || 'TradeSlip'));   // invoices from before the app's name changed don't say
    const infoId = add('<< /Title (' + esc(clean(info.title || 'Invoice')) + ') /Author (' + esc(clean(info.author || '')) +
      ') /Creator (' + by + ') /Producer (' + by + ') /CreationDate (' + when + ') >>');
    let logoId = 0;
    const image = [].concat.apply([], this.pages).find(function (o) { return o.k === 'image'; });
    if (image) {
      const jpg = atob(image.logo.src.split(',')[1]);
      logoId = add('<< /Type /XObject /Subtype /Image /Width ' + image.logo.w + ' /Height ' + image.logo.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>\nstream\n' + jpg + '\nendstream');
    }
    const kids = [];
    this.pages.forEach(function (ops) {
      const stream = ops.map(function (o) {
        if (o.k === 'text') {
          return 'q ' + rgb(o.color) + ' rg BT /' + (o.bold ? 'F2' : 'F1') + ' ' + o.size + ' Tf ' +
            num(o.x) + ' ' + num(H - o.y) + ' Td (' + esc(o.s) + ') Tj ET Q';
        }
        if (o.k === 'rect') return 'q ' + rgb(o.color) + ' rg ' + num(o.x) + ' ' + num(H - o.y - o.h) + ' ' + num(o.w) + ' ' + num(o.h) + ' re f Q';
        if (o.k === 'image') return 'q ' + num(o.w) + ' 0 0 ' + num(o.h) + ' ' + num(o.x) + ' ' + num(H - o.y - o.h) + ' cm /Logo Do Q';
        return 'q ' + rgb(o.color) + ' RG ' + num(o.width) + ' w ' + num(o.x) + ' ' + num(H - o.y) + ' m ' + num(o.x2) + ' ' + num(H - o.y2) + ' l S Q';
      }).join('\n');
      const content = add('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
      kids.push(add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] ' +
        '/Resources << /Font << /F1 3 0 R /F2 4 0 R >>' + (logoId ? ' /XObject << /Logo ' + logoId + ' 0 R >>' : '') + ' >> /Contents ' + content + ' 0 R >>'));
    });
    objs[catalog - 1] = '<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>';
    objs[pagesId - 1] = '<< /Type /Pages /Kids [' + kids.map(function (k) { return k + ' 0 R'; }).join(' ') + '] /Count ' + kids.length + ' >>';

    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];
    objs.forEach(function (body, i) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; });
    const xref = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offsets.forEach(function (o) { out += String(o).padStart(10, '0') + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalog + ' 0 R /Info ' + infoId + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  };

  /** Draws one page of TS.invoicePages on a canvas, `wide` CSS pixels across. */
  TS.paintPage = function (canvas, page, wide) {
    const ratio = Math.min(3, g.devicePixelRatio || 1), scale = wide / 595;
    canvas.width = Math.round(595 * scale * ratio); canvas.height = Math.round(842 * scale * ratio);
    canvas.style.width = wide + 'px'; canvas.style.height = Math.round(842 * scale) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale * ratio, 0, 0, scale * ratio, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 595, 842);
    const css = function (c) { return 'rgb(' + c.join(',') + ')'; };
    page.forEach(function (o) {
      if (o.k === 'rect') { ctx.fillStyle = css(o.color); ctx.fillRect(o.x, o.y, o.w, o.h); }
      else if (o.k === 'line') { ctx.strokeStyle = css(o.color); ctx.lineWidth = o.width; ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x2, o.y2); ctx.stroke(); }
      else if (o.k === 'image') {
        const img = new Image();
        img.onload = function () { ctx.drawImage(img, o.x, o.y, o.w, o.h); };
        img.src = o.logo.src;
      } else {
        ctx.fillStyle = css(o.color);
        ctx.font = (o.bold ? 'bold ' : '') + o.size + 'px Helvetica, Arial, sans-serif';
        ctx.textBaseline = 'alphabetic';
        // Whatever font the phone has, the words take up the room they have in the PDF.
        const real = ctx.measureText(o.s).width;
        ctx.save(); ctx.translate(o.x, o.y); if (real) ctx.scale(o.w / real, 1); ctx.fillText(o.s, 0, 0); ctx.restore();
      }
    });
  };

  // ------------------------------------------------------------------ the invoice

  const L = 42, R = 553;   // left and right margins
  const NOTE = [246, 247, 249], WHITE = [255, 255, 255];

  function toRgb(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [15, 107, 99];
  }
  const mix = function (a, b, t) { return a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }); };
  const light = function (c) { return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) > 165; };

  /** All of the words, in as few lines as asked: the letters get smaller until they fit. Never cut short. */
  function shrink(text, size, maxW, lines, least) {
    let got = wrap(text, size, true, maxW);
    while (got.length > lines && size > least) { size -= 1; got = wrap(text, size, true, maxW); }
    return { lines: got, size: size, step: Math.round(size * 1.17) };
  }

  /** The invoice laid out, ready for bytes() or TS.paintPage. */
  function layOut(inv, cfg) {
    const c = TS.calc(inv.lines, inv.customer, cfg);
    const b = cfg.business || {}, look = cfg.template || {}, logo = cfg.logo && cfg.logo.src ? cfg.logo : null;
    const style = look.layout === 'band' || look.layout === 'plain' ? look.layout : 'classic';
    const accent = toRgb(look.colour);
    const strong = light(accent) ? mix(accent, INK, 0.55) : accent;   // a pale colour is darkened where it is used for words
    const tint = style === 'plain' ? WHITE : mix(accent, WHITE, 0.88);
    const credit = inv.credit;   // a credit note: the same layout, but nothing to pay
    const heading = inv.cancelled ? 'CANCELLED' : credit ? 'CREDIT NOTE' : c.vatReg ? 'VAT INVOICE' : 'INVOICE';
    const pdf = new Pdf();
    let y, top = 0;

    // --- the top: the business and its logo on the left, "INVOICE" on the right
    const box = logo ? fit(logo, style === 'band' ? 120 : 170, style === 'band' ? 46 : 62) : null;
    if (style === 'band') {
      const on = light(accent) ? INK : WHITE;
      const name = shrink(b.name, 18, box ? 215 : 330, 2, 11);
      const h = Math.max(name.lines.length > 1 ? 92 : 78, name.lines.length * name.step + 36);
      pdf.rect(0, 0, pdf.W, h, accent);
      let x = L;
      if (box) {
        pdf.rect(L - 6, (h - box.h) / 2 - 6, box.w + 12, box.h + 12, WHITE);
        pdf.image(L, (h - box.h) / 2, box.w, box.h, logo);
        x += box.w + 20;
      }
      name.lines.forEach(function (t, i) { pdf.text(x, h / 2 + name.size / 3 + (i - (name.lines.length - 1) / 2) * name.step, t, { size: name.size, bold: true, color: on }); });
      pdf.text(R, h / 2 + 7, heading, { size: 20, bold: true, align: 'right', color: on });
      top = h + 28;
      y = top;
    } else {
      y = 40;
      if (box) { pdf.image(L, y, box.w, box.h, logo); y += box.h + 24; } else y = 58;
      const name = shrink(b.name, 18, 300, 2, 11);
      name.lines.forEach(function (t) { pdf.text(L, y, t, { size: name.size, bold: true }); y += name.step; });
      y -= 3;
      pdf.text(R, 60, heading, { size: 22, bold: true, align: 'right', color: style === 'plain' ? INK : strong });
      top = 86;
    }
    wrap(b.address, 9.5, false, 260).concat([b.phone ? 'Tel: ' + b.phone : '', b.email || ''])
      .filter(Boolean).forEach(function (t) { pdf.text(L, y, t, { size: 9.5, color: GREY }); y += 13; });
    if (c.vatReg && cfg.vat.number) { pdf.text(L, y, 'VAT registration no: ' + cfg.vat.number, { size: 9.5, color: GREY }); y += 13; }
    if (cfg.cis && cfg.cis.registered && cfg.cis.utr) { pdf.text(L, y, 'UTR: ' + cfg.cis.utr, { size: 9.5, color: GREY }); y += 13; }
    const leftEnd = y;

    // --- the invoice details, top right
    y = top;
    const facts = credit ? [['Credit note number', inv.number], ['Credit note date', TS.ukDate(inv.date)], ['For invoice', credit.number], ['Invoice date', TS.ukDate(credit.date)]]
      : [['Invoice number', inv.number], ['Invoice date', TS.ukDate(inv.date)], ['Payment due', TS.ukDate(inv.dueDate)]];
    if (inv.ref) facts.push(['Your reference', inv.ref]);
    if (inv.amends) facts.push(['Amended', TS.ukDate(inv.amends.on)], ['Replaces the one sent', TS.ukDate(inv.amends.sent)]);
    if (inv.cancelled) facts.push(['Cancelled', TS.ukDate(inv.cancelled)]);
    facts.forEach(function (row) {
      const lines = wrap(row[1], 10, true, 116);
      pdf.text(R - 120, y, row[0], { size: 9, color: GREY, align: 'right' });
      lines.forEach(function (t, i) { pdf.text(R, y + i * 12, t, { size: 10, bold: true, align: 'right' }); });
      y += 15 + (lines.length - 1) * 12;
    });

    // --- who it's for
    y = Math.max(leftEnd, y) + 18;
    pdf.text(L, y, credit ? 'CREDIT TO' : 'BILL TO', { size: 8, bold: true, color: GREY });
    y += 15;
    wrap(inv.customer.name, 11, true, 330).forEach(function (t) { pdf.text(L, y, t, { size: 11, bold: true }); y += 14; });
    wrap(inv.customer.address, 9.5, false, 300).filter(Boolean).forEach(function (t) { pdf.text(L, y, t, { size: 9.5 }); y += 13; });

    // --- the lines
    const col = { amount: R - 8 };
    let x = col.amount - 78;
    if (c.vatReg) { col.vat = x; x -= 52; }
    col.unit = x; x -= 74;
    col.qty = x; x -= 36;
    if (c.cisOn) { col.type = x - 58; x = col.type; }
    const descW = x - (L + 8) - 14;

    function header() {
      if (style === 'plain') { pdf.line(L, y, R, y, { color: INK, width: 1 }); pdf.line(L, y + 20, R, y + 20, { color: INK, width: 1 }); }
      else pdf.rect(L, y, R - L, 20, tint);
      const t = y + 13.5, o = { size: 8.5, bold: true, color: style === 'plain' ? INK : mix(strong, INK, 0.35) };
      const right = Object.assign({ align: 'right' }, o);
      pdf.text(L + 8, t, 'DESCRIPTION', o);
      if (c.cisOn) pdf.text(col.type, t, 'TYPE', o);
      pdf.text(col.qty, t, 'QTY', right);
      pdf.text(col.unit, t, c.vatReg ? 'NET PRICE' : 'UNIT PRICE', right);
      if (c.vatReg) pdf.text(col.vat, t, 'VAT', right);
      pdf.text(col.amount, t, c.vatReg ? 'NET' : 'AMOUNT', right);
      y += 20;
    }
    function room(h, plain) {   // start a new page if this won't fit
      if (y + h <= pdf.H - 60) return;
      pdf.newPage();
      y = 50;
      pdf.text(L, y, b.name + (credit ? ' - credit note ' : ' - invoice ') + inv.number + ' (continued)', { size: 9, color: GREY });
      y += 14;
      if (!plain) header();
    }

    y += 22;
    header();
    c.rows.forEach(function (row) {
      const lines = wrap(row.desc, 9.5, false, descW);
      const h = 10 + lines.length * 12.5;
      room(h + 2);
      const t = y + 15;
      lines.forEach(function (ln, i) { pdf.text(L + 8, t + i * 12.5, ln, { size: 9.5 }); });
      if (c.cisOn) pdf.text(col.type, t, row.kind === 'materials' ? 'Materials' : 'Labour', { size: 9.5 });
      pdf.text(col.qty, t, String(row.qty), { size: 9.5, align: 'right' });
      pdf.text(col.unit, t, TS.money(row.unit), { size: 9.5, align: 'right' });
      if (c.vatReg) pdf.text(col.vat, t, row.vatRate + '%', { size: 9.5, align: 'right' });
      pdf.text(col.amount, t, TS.money(row.net), { size: 9.5, align: 'right' });
      y += h;
      pdf.line(L, y, R, y, { color: RULE });
    });

    // --- the totals, right hand side
    const totals = [];
    totals.push([c.vatReg ? 'Total excluding VAT' : credit ? 'Total' : 'Invoice total', TS.money(c.net), c.vatReg ? '' : 'bold']);
    if (c.vatReg && !c.drc) c.vatByRate.forEach(function (v) { totals.push(['VAT at ' + v.rate + '%', TS.money(v.vat)]); });
    if (c.drc) c.vatByRate.forEach(function (v) { totals.push(['VAT at ' + v.rate + '% (reverse charge, not added)', TS.money(v.vat), 'grey']); });
    if (c.vatReg) totals.push(['Total', TS.money(c.total), 'bold']);
    if (c.cisOn && c.cisDeduction) totals.push([(credit ? 'Less CIS not deducted, at ' : 'Less CIS deduction at ') + c.cisRate + '% of labour', '-' + TS.money(c.cisDeduction)]);

    room(totals.length * 17 + 60, true);
    y += 22;
    const lab = R - 130;
    totals.forEach(function (row) {
      const lines = wrap(row[0], 9.5, row[2] === 'bold', 200);
      lines.forEach(function (ln, i) {
        pdf.text(lab, y + i * 12, ln, { size: 9.5, bold: row[2] === 'bold', color: row[2] === 'grey' ? GREY : INK, align: 'right' });
      });
      pdf.text(R - 8, y, row[1], { size: 9.5, bold: row[2] === 'bold', color: row[2] === 'grey' ? GREY : INK, align: 'right' });
      y += 5 + lines.length * 12;
    });
    y += 4;
    const dueX = lab - 205, dueOn = style === 'band' ? (light(accent) ? INK : WHITE) : INK;
    if (style === 'plain') { pdf.line(dueX, y, R, y, { color: INK, width: 1 }); pdf.line(dueX, y + 28, R, y + 28, { color: INK, width: 1 }); }
    else pdf.rect(dueX, y, R - dueX, 28, style === 'band' ? accent : tint);
    pdf.text(lab, y + 18.5, credit ? 'AMOUNT CREDITED' : 'AMOUNT DUE', { size: 11, bold: true, align: 'right', color: dueOn });
    pdf.text(R - 8, y + 18.5, TS.money(inv.cancelled ? 0 : c.due), { size: 13, bold: true, align: 'right', color: dueOn });
    y += 46;
    if (inv.cancelled) {   // nothing to pay, and no tax to account for
      room(20, true);
      pdf.text(L, y + 6, credit ? 'This credit note was cancelled on ' + TS.ukDate(inv.cancelled) + '. Invoice ' + credit.number + ' stands as it was.'
        : 'This invoice was cancelled on ' + TS.ukDate(inv.cancelled) + '. Please don\'t pay it.', { size: 10, bold: true });
      return finished();
    }

    // --- notes: reverse charge and CIS
    function note(title, body) {
      const lines = wrap(body, 9, false, R - L - 24);
      const h = 30 + lines.length * 12;
      room(h + 10, true);
      pdf.rect(L, y, R - L, h, NOTE);
      pdf.text(L + 12, y + 18, title, { size: 10, bold: true });
      lines.forEach(function (ln, i) { pdf.text(L + 12, y + 33 + i * 12, ln, { size: 9, color: GREY }); });
      y += h + 10;
    }
    if (credit) {
      note('Credit for invoice ' + credit.number, 'Reason: ' + credit.reason + (/[.!?]$/.test(credit.reason) ? '' : '.') + ' This takes ' + TS.money(c.due) + ' off what is owed for that invoice.');
      if (c.drc) {
        note('Reverse charge: the customer accounts for the VAT to HMRC', 'No VAT was charged on that invoice, so none is credited here. ' +
          'The customer should reduce the VAT they accounted for to HMRC by ' + TS.money(c.vatReverse) + '.');
      }
      if (c.cisOn && c.cisRate > 0) {
        note('Construction Industry Scheme (CIS)', 'This credits labour of ' + TS.money(c.labour) + (c.materials ? ' and materials of ' + TS.money(c.materials) : '') +
          ', so the CIS deduction at ' + c.cisRate + '% is ' + TS.money(c.cisDeduction) + ' less.');
      }
      return finished();
    }
    if (c.drc) {
      note('Reverse charge: Customer to pay the VAT to HMRC',
        'This is a supply of building and construction services under the domestic reverse charge (VAT Act 1994, section 55A). ' +
        'The VAT of ' + TS.money(c.vatReverse) + ' shown above has not been charged: the customer must account for it to HMRC.');
    }
    if (c.cisOn && c.cisRate > 0) {
      note('Construction Industry Scheme (CIS)',
        'Labour ' + TS.money(c.labour) + (c.materials ? ', materials ' + TS.money(c.materials) : '') +
        '. CIS deduction at ' + c.cisRate + '% on the labour: ' + TS.money(c.cisDeduction) +
        '. Please send a payment and deduction statement.');
    } else if (c.cisOn) {
      note('Construction Industry Scheme (CIS)',
        'We have gross payment status, so no CIS deduction should be made. Labour ' + TS.money(c.labour) +
        (c.materials ? ', materials ' + TS.money(c.materials) : '') + '.');
    }

    // --- how to pay, and the client's own message
    const bank = cfg.bank || {}, days = Number(inv.terms);
    const pay = [];
    if (bank.sortCode && bank.accountNumber) {
      pay.push('Bank transfer to ' + (bank.accountName || b.name) + ', sort code ' + bank.sortCode + ', account number ' + bank.accountNumber + '.');
      pay.push('Please use ' + inv.number + ' as the reference.');
    }
    pay.push(days > 0 ? 'Payment due within ' + days + ' day' + (days === 1 ? '' : 's') + ', by ' + TS.ukDate(inv.dueDate) + '.' : 'Payment due on receipt.');
    room(36 + pay.length * 13, true);
    y += 6;
    pdf.text(L, y, 'HOW TO PAY', { size: 8, bold: true, color: GREY });
    y += 15;
    pay.forEach(function (t) { wrap(t, 9.5, false, R - L).forEach(function (ln) { pdf.text(L, y, ln, { size: 9.5 }); y += 13; }); });
    const message = wrap(look.note, 9.5, false, R - L).slice(0, 8);
    if (String(look.note || '').trim()) {
      room(16 + message.length * 13, true);
      y += 10;
      message.forEach(function (ln) { pdf.text(L, y, ln, { size: 9.5, color: GREY }); y += 13; });
    }

    return finished();
    function finished() {   // page numbers, when there is more than one page
      if (pdf.pages.length > 1) {
        pdf.pages.forEach(function (ops, i) {
          pdf.ops = ops;
          pdf.text(R, pdf.H - 30, 'Page ' + (i + 1) + ' of ' + pdf.pages.length, { size: 8, color: GREY, align: 'right' });
        });
      }
      return pdf;
    }
  }

  function fit(logo, maxW, maxH) {
    const k = Math.min(maxW / logo.w, maxH / logo.h);
    return { w: logo.w * k, h: logo.h * k };
  }

  /**
   * The invoice as PDF bytes.
   * inv: {number, date, dueDate, terms, ref, customer:{name,address}, lines, madeAt, madeWith};
   * cfg: {business, vat, cis, bank, template, logo}, as they were when the invoice was made.
   */
  TS.invoicePdf = function (inv, cfg) {
    return layOut(inv, cfg).bytes({ title: (inv.credit ? 'Credit note ' : 'Invoice ') + inv.number, author: (cfg.business || {}).name, made: inv.madeAt, by: inv.madeWith });
  };
  /** The same invoice as pages for TS.paintPage. */
  TS.invoicePages = function (inv, cfg) { return layOut(inv, cfg).pages; };

  TS._pdf = { clean: clean, width: width, wrap: wrap };   // for the tests
})(typeof window !== 'undefined' ? window : globalThis);
