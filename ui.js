/* TradeSlip: small building blocks for the screens, shared by the app and the firm's page. */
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
  /** A picture chosen on this device, made small enough for an invoice: {src, w, h}, on white. */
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
      const k = Math.min(1, 640 / iw, 320 / ih);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return { src: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height };
    } finally { URL.revokeObjectURL(url); }
  };
})(window);
