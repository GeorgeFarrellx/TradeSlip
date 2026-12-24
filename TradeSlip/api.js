/* Easy Invoice: signing in, staying signed in, and asking the server. Used by the app and the firm's page. */
(function (g) {
  'use strict';
  const TS = g.TS = g.TS || {};
  const C = g.TRADESLIP;

  /** kind: 'offline' (no signal, or the server can't be reached: try later), 'signin' (sign in again),
      'refused' (the server said no, and why). */
  class ApiError extends Error {
    constructor(kind, message, status) { super(message); this.kind = kind; this.status = status || 0; }
  }
  TS.ApiError = ApiError;

  async function ask(path, body, bearer) {
    let res, out = null;
    const stop = new AbortController();
    const timer = setTimeout(function () { stop.abort(); }, 45000);
    try {
      res = await fetch(C.url + path, {
        method: 'POST', cache: 'no-store', signal: stop.signal,
        headers: Object.assign({ apikey: C.key, 'Content-Type': 'application/json' }, bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        body: JSON.stringify(body || {}),
      });
      const text = await res.text();
      try { out = text ? JSON.parse(text) : null; } catch (e) { out = null; }
    } catch (e) {
      throw new ApiError('offline', 'No internet at the moment.');
    } finally { clearTimeout(timer); }
    if (res.ok) return out;
    const why = out && (out.error_description || out.msg || out.message || out.error) || '';
    if (res.status === 429 || res.status >= 500 && !(out && out.error)) throw new ApiError('offline', 'The server is busy. It will try again.', res.status);
    throw new ApiError(res.status === 401 ? 'signin' : 'refused', String(why || 'Something went wrong.'), res.status);
  }

  /** One signed-in person on this device. The app and the firm's page each keep their own. */
  TS.session = function (key) {
    let s = null, refreshing = null;
    try { s = JSON.parse(localStorage.getItem(key)); } catch (e) { s = null; }

    function keep(answer) {
      s = {
        access: answer.access_token, refresh: answer.refresh_token,
        until: Date.now() + (Number(answer.expires_in) || 3600) * 1000,
        id: answer.user.id, username: String(answer.user.email || '').split('@')[0],
        role: (answer.user.app_metadata || {}).role || '',
      };
      localStorage.setItem(key, JSON.stringify(s));
      return s;
    }
    function refresh() {
      if (refreshing) return refreshing;
      refreshing = (async function () {
        // Another window of the app may have done it already.
        try { const other = JSON.parse(localStorage.getItem(key)); if (other && other.refresh !== s.refresh) { s = other; if (s.until - Date.now() > 60000) return s; } } catch (e) { /* use ours */ }
        try { return keep(await ask('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh })); }
        catch (e) { if (e.kind !== 'offline') { s.ended = true; throw new ApiError('signin', 'Please sign in again.'); } throw e; }
      })().finally(function () { refreshing = null; });
      return refreshing;
    }
    async function token() {
      if (!s || s.ended) throw new ApiError('signin', 'Please sign in.');
      if (s.until - Date.now() < 60000) await refresh();
      return s.access;
    }
    /** Asks with the sign-in, renewing it once if the server says it has run out. */
    async function send(path, body) {
      try { return await ask(path, body, await token()); }
      catch (e) {
        if (e.kind !== 'signin' || !s || s.ended) throw e;
        await refresh();
        return ask(path, body, s.access);
      }
    }
    return {
      get who() { return s && !s.ended ? s : null; },
      get last() { return s; },
      keep: keep,
      signIn: async function (username, password) {
        const name = TS.tidyUsername(username);
        if (!name || !password) throw new ApiError('refused', 'Type your username and password.');
        try { return keep(await ask('/auth/v1/token?grant_type=password', { email: name + '@tradeslip.invalid', password: password })); }
        catch (e) {
          if (e.kind === 'offline' && e.status === 429) throw new ApiError('refused', 'Too many tries. Wait a few minutes, then try again.');
          if (e.kind === 'offline') throw new ApiError('offline', 'You need the internet to sign in. Check your signal and try again.');
          throw new ApiError('refused', 'That username and password don\'t match. Check them and try again.');
        }
      },
      signOut: async function () {
        const old = s;
        s = null; localStorage.removeItem(key);
        if (old) { try { await ask('/auth/v1/logout?scope=local', {}, old.access); } catch (e) { /* it runs out by itself */ } }
      },
      rpc: function (name, args) { return send('/rest/v1/rpc/' + name, args); },
      job: function (action, body) { return send('/functions/v1/account', Object.assign({ action: action }, body)); },
    };
  };

  /** The jobs that don't need a sign-in: opening a link. */
  TS.openJob = function (action, body) { return ask('/functions/v1/account', Object.assign({ action: action }, body)); };

  /** However it is typed: "Sam Marlow " and "sammarlow" are the same. */
  TS.tidyUsername = function (v) { return String(v || '').trim().toLowerCase().replace(/@tradeslip\.invalid$/, '').replace(/[^a-z0-9._-]/g, ''); };

  /** "#join=abc&u=paul" -> {join: 'abc', u: 'paul'} */
  TS.hash = function () {
    const out = {};
    location.hash.replace(/^#/, '').split('&').forEach(function (p) {
      const at = p.indexOf('=');
      if (at > 0) { try { out[p.slice(0, at)] = decodeURIComponent(p.slice(at + 1)); } catch (e) { /* not ours */ } }
    });
    return out;
  };

  /** The app has two addresses, with the same files at both. Icons already on home screens open the old one, and carry on there
      (`installed`). A browser goes on to the new one if it can be reached: it's the same site, so they stay signed in.
      True: on the way there, so do nothing else. */
  TS.movedOn = async function (installed) {
    const at = location.pathname, m = C.moved;
    if (installed || !m || at.indexOf(m.from) !== 0 || navigator.onLine === false) return false;
    const stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 4000);
    try { if (!(await fetch(m.to + 'config.js', { cache: 'no-store', signal: stop.signal })).ok) return false; }
    catch (e) { return false; }
    finally { clearTimeout(timer); }
    location.replace(m.to + at.slice(m.from.length) + location.search + location.hash);
    return true;
  };
})(window);
