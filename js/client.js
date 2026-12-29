(function (root) {
  'use strict';
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(s); }); }

  function isLocalHost(hostname) { return ['localhost', '127.0.0.1', '[::1]'].includes(hostname); }
  /* The demo backend is reachable only on localhost and only with an explicit mock: true. */
  function resolveMode(cfg, hostname) {
    if (!cfg) return 'unconfigured';
    if (cfg.mock === true && cfg.mode === 'mock') return isLocalHost(hostname) ? 'mock' : 'unconfigured';
    const set = (v) => typeof v === 'string' && v && !v.startsWith('REPLACE_WITH');
    return cfg.mode === 'live' && cfg.mock !== true && set(cfg.googleClientId) && set(cfg.apiUrl) ? 'live' : 'unconfigured';
  }
  function acceptsToken(mode, t) {
    if (mode === 'unconfigured') return false;
    return mode === 'mock' || !String(t).startsWith('mock:');
  }

  /* Small display helpers. The server remains the authority for every rule. */
  const LOG_LABELS = { assisted: 'Assisted', supervised: 'Supervised', 'independent-observed': 'Independent under observation' };
  const ROLE_LABELS = { mo: 'Medical Officer', supervisor: 'Supervisor', admin: 'Administrator', pending: 'Pending' };
  const roleLabel = (r) => (Object.prototype.hasOwnProperty.call(ROLE_LABELS, r) ? ROLE_LABELS[r] : String(r));
  const NOTE_MAX = 140;
  function cleanNote(s) {
    const raw = String(s == null ? '' : s);
    if (raw.length > NOTE_MAX) throw new Error('The note can be at most ' + NOTE_MAX + ' characters.');
    return raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
  }
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  function checkDates(start, end) {
    if (!isDate(start) || !isDate(end)) return 'start and end must be YYYY-MM-DD dates';
    if (end <= start) return 'end must be after start';
    return null;
  }
  const showDummyBanner = (info) => !!info && info.dummy === true;

  async function createClient(cfg) {
    const mode = resolveMode(cfg, location.hostname);
    let token = null;
    const client = { mode, setToken: (t) => { token = acceptsToken(mode, t) ? t : null; }, loadScript, demoInfo: null };
    let send;
    const post = async (url, body) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow', credentials: 'omit' });
      return r.json();
    };
    if (mode === 'mock' && isLocalHost(location.hostname)) {
      const LOCAL = '/__local_mock/';
      // The mock backend runs in the local Node server; nothing of it is bundled here.
      client.refresh = async () => {
        const r = await fetch(LOCAL + 'info', { cache: 'no-store' });
        if (!r.ok) throw new Error('The LOCAL MOCK server is not running. Start it with npm run demo.');
        client.demoInfo = await r.json();
      };
      await client.refresh();
      client.reset = () => fetch(LOCAL + 'reset', { method: 'POST' });
      send = (body) => post(LOCAL + 'api', body);
    } else if (mode === 'live') {
      send = (body) => post(cfg.apiUrl, body);
    } else {
      send = async () => ({ ok: false, error: { code: 'unconfigured', message: 'This app is not configured yet.' } });
    }
    client.call = async (action, params) => {
      let res;
      try { res = await send({ idToken: token, action, params: params || {} }); }
      catch (e) { res = { ok: false, error: { code: 'network', message: 'Could not reach the server. Check your connection and try again.' } }; }
      if (!res.ok) { const err = new Error(res.error.message); err.code = res.error.code; throw err; }
      return res.data;
    };
    return client;
  }
  root.CSClient = { resolveMode, isLocalHost, acceptsToken, createClient, LOG_LABELS, ROLE_LABELS, roleLabel, NOTE_MAX, cleanNote, checkDates, showDummyBanner };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CSClient;
})(typeof globalThis !== 'undefined' ? globalThis : this);
