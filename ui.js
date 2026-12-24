/* Easy Invoice: small building blocks for the screens, shared by the app and the firm's page. */
(function (g) {
  'use strict';
  const UI = g.UI = {};
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      const v = attrs[k];
      if (v == null || v === false) return;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (let i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { add(el, k); }); return; }
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  UI.h = h;
  UI.show = function (root, kids, keepPlace) {
    const at = window.scrollY;
    root.replaceChildren.apply(root, kids.flat(9).filter(Boolean));
    window.scrollTo(0, keepPlace ? at : 0);
  };
  UI.field = function (label, input, hint) {
    return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
  };
  /** Two or three choices side by side. options: [[value, words], ...] */
  UI.seg = function (label, options, value, pick) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(function (o) {
      return h('button', { type: 'button', class: o[0] === value ? 'on' : '', 'aria-pressed': String(o[0] === value), onclick: function () { pick(o[0]); } }, o[1]);
    }));
  };
  UI.errors = function (list, title) {
    list = [].concat(list || []).filter(Boolean);
    if (!list.length) return null;
    return h('div', { class: 'errors', role: 'alert' }, title ? h('b', null, title) : null,
      list.length === 1 && !title ? list[0] : h('ul', null, list.map(function (e) { return h('li', null, e); })));
  };
  UI.kv = function (k, v) { return h('div', null, h('dt', null, k), h('dd', null, v)); };
  UI.bar = function (title, opts) {
    opts = opts || {};
    return h('header', { class: 'bar' },
      opts.back ? h('button', { class: 'iconbtn', onclick: opts.back, 'aria-label': 'Back' }, '‹ Back') : null,
      h('h1', null, title, opts.sub ? h('span', { class: 'sub' }, opts.sub) : null), opts.right || null);
  };
  UI.when = function (iso) {
    const d = new Date(iso);
    const two = function (n) { return String(n).padStart(2, '0'); };
    return two(d.getDate()) + '/' + two(d.getMonth() + 1) + '/' + d.getFullYear();
  };
  /** A time in the next few days: "14:05 today", "14:05 tomorrow", "14:05 on 25/12/2026". */
  UI.until = function (iso) {
    const d = new Date(iso), day = new Date(); day.setHours(0, 0, 0, 0);
    const days = Math.floor((new Date(d).setHours(0, 0, 0, 0) - day) / 86400000 + 0.5);
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + (days === 0 ? ' today' : days === 1 ? ' tomorrow' : ' on ' + UI.when(iso));
  };
  const DARK = '#1e293b';   // behind a white logo
  /** Where the artwork is in a picture {data, width, height}: {x, y, w, h} without the blank edges, and whether it is
      `white`: lettering or shapes on a see-through background that nobody could see on an invoice. */
  UI.findArtwork = function (picture) {
    const px = picture.data, W = picture.width, H = picture.height, n = W * H;
    const least = function (i) { return Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); };
    // Each separate shape: is it white all the way through? White words on a coloured badge are part of the badge.
    const seen = new Uint8Array(n), todo = new Int32Array(n);
    let solid = 0, lost = 0, clear = false;
    for (let i = 0; i < n; i++) {
      if (px[i * 4 + 3] < 128) { clear = true; continue; }
      if (seen[i]) continue;
      let at = 0, end = 1, coloured = 0;
      todo[0] = i; seen[i] = 1;
      const look = function (j) { if (!seen[j] && px[j * 4 + 3] >= 128) { seen[j] = 1; todo[end++] = j; } };
      while (at < end) {
        const j = todo[at++], x = j % W;
        if (least(j) < 225) coloured++;
        if (x) look(j - 1);
        if (x < W - 1) look(j + 1);
        if (j >= W) look(j - W);
        if (j < n - W) look(j + W);
      }
      solid += end;
      if (coloured * 50 < end) lost += end;
    }
    const white = clear && lost > solid * 0.15;
    let x1 = W, y1 = H, x2 = -1, y2 = -1;
    for (let i = 0; i < n; i++) {
      const a = px[i * 4 + 3];
      if (a < 16 || (!white && (255 - least(i)) * a / 255 < 11)) continue;   // blank, once it's on white paper
      const x = i % W, y = (i - x) / W;
      if (x < x1) x1 = x;
      if (x > x2) x2 = x;
      if (y < y1) y1 = y;
      y2 = y;
    }
    return x2 < 0 ? { x: 0, y: 0, w: W, h: H, white: false } : { x: x1, y: y1, w: x2 - x1 + 1, h: y2 - y1 + 1, white: white };
  };
  /** A picture chosen on this device, made ready for an invoice: {src, w, h}. It is made small, blank edges are cut off
      so the logo fills its space, and a white logo is put on a dark background so it can be seen. */
  UI.shrinkPicture = async function (file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise(function (ok, no) {
        const i = new Image();
        i.onload = function () { ok(i); };
        i.onerror = function () { no(new Error('That file isn\'t a picture this device can open. Try a JPG or PNG.')); };
        i.src = url;
      });
      const iw = img.naturalWidth || 600, ih = img.naturalHeight || 300;
      const canvas = function (w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
      const fit = Math.min(1, 1600 / iw, 1600 / ih), whole = canvas(iw * fit, ih * fit), wctx = whole.getContext('2d');
      wctx.imageSmoothingQuality = 'high';
      wctx.drawImage(img, 0, 0, whole.width, whole.height);
      const art = UI.findArtwork(wctx.getImageData(0, 0, whole.width, whole.height));
      const edge = art.white ? Math.max(art.w, art.h) * 0.06 : 0, w = art.w + edge * 2, h = art.h + edge * 2;
      const k = Math.min(1, 640 / w, 320 / h), c = canvas(w * k, h * k), ctx = c.getContext('2d');
      ctx.fillStyle = art.white ? DARK : '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(whole, art.x, art.y, art.w, art.h, edge * k, edge * k, c.width - edge * k * 2, c.height - edge * k * 2);
      return { src: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height };
    } finally { URL.revokeObjectURL(url); }
  };
})(window);
