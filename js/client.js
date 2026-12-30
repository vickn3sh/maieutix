(function (root) {
  'use strict';
  const SESSION_KEY = 'maieutix.session.v1';
  const SESSION_RE = /^mt1_[A-Za-z0-9_-]{32,128}$/;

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

  function storageGet() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o.sessionToken !== 'string' || !SESSION_RE.test(o.sessionToken)) return null;
      if (!(Number(o.expiresAt) > Date.now())) { localStorage.removeItem(SESSION_KEY); return null; }
      return { sessionToken: o.sessionToken, expiresAt: Number(o.expiresAt) };
    } catch (e) { return null; }
  }
  function storageSet(val) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (!val) localStorage.removeItem(SESSION_KEY);
      else localStorage.setItem(SESSION_KEY, JSON.stringify(val));
    } catch (e) { /* storage unavailable in private mode */ }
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

  /* ---------- IndexedDB offline cache & idempotent sync queue ---------- */
  const IDB_NAME = 'maieutix_offline_v1';
  const IDB_VERSION = 1;
  function createOfflineStore(dbName) {
    const name = dbName || IDB_NAME;
    const hasIdb = typeof indexedDB !== 'undefined' && indexedDB && typeof indexedDB.open === 'function';
    let mem = { snapshot: null, packs: new Map(), queue: new Map(), seq: 0 };
    let dbPromise = null;
    function openDb() {
      if (!hasIdb) return Promise.resolve(null);
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(name, IDB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
            if (!db.objectStoreNames.contains('packs')) db.createObjectStore('packs', { keyPath: 'testId' });
            if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'eventId' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
      return dbPromise;
    }
    function tx(storeName, mode, fn) {
      return openDb().then((db) => {
        if (!db) return null;
        return new Promise((resolve, reject) => {
          try {
            const t = db.transaction(storeName, mode);
            const st = t.objectStore(storeName);
            const req = fn(st);
            let val;
            if (req && typeof req === 'object' && 'onsuccess' in req) req.onsuccess = () => { val = req.result; };
            t.oncomplete = () => resolve(val);
            t.onerror = () => reject(t.error || new Error('idb error'));
            t.onabort = () => reject(t.error || new Error('idb abort'));
          } catch (e) { reject(e); }
        }).catch(() => null);
      });
    }
    return {
      async getSnapshot() {
        if (!hasIdb) return mem.snapshot;
        const v = await tx('state', 'readonly', (st) => st.get('snapshot'));
        return v || mem.snapshot;
      },
      async setSnapshot(snap) {
        mem.snapshot = snap || null;
        if (!hasIdb) return;
        await tx('state', 'readwrite', (st) => (snap ? st.put(snap, 'snapshot') : st.delete('snapshot')));
      },
      async getPack(testId) {
        if (!hasIdb) return mem.packs.get(testId) || null;
        const v = await tx('packs', 'readonly', (st) => st.get(testId));
        return v || mem.packs.get(testId) || null;
      },
      async listPacks() {
        if (!hasIdb) return Array.from(mem.packs.values());
        const v = await tx('packs', 'readonly', (st) => st.getAll());
        return Array.isArray(v) ? v : Array.from(mem.packs.values());
      },
      async putPack(pack) {
        if (!pack || !pack.testId) return;
        mem.packs.set(pack.testId, pack);
        if (!hasIdb) return;
        await tx('packs', 'readwrite', (st) => st.put(pack));
      },
      async setPacks(tests) {
        const list = Array.isArray(tests) ? tests : [];
        mem.packs.clear();
        list.forEach((p) => { if (p && p.testId) mem.packs.set(p.testId, p); });
        if (!hasIdb) return;
        await tx('packs', 'readwrite', (st) => {
          st.clear();
          list.forEach((p) => { if (p && p.testId) st.put(p); });
        });
      },
      async deletePack(testId) {
        mem.packs.delete(testId);
        if (!hasIdb) return;
        await tx('packs', 'readwrite', (st) => st.delete(testId));
      },
      async enqueue(ev) {
        if (!ev || !ev.eventId) return;
        if (!mem.queue.has(ev.eventId)) {
          const item = Object.assign({ seq: Date.now() * 1000 + (++mem.seq % 1000) }, ev);
          mem.queue.set(ev.eventId, item);
          if (!hasIdb) return;
          const existing = await tx('queue', 'readonly', (st) => st.get(ev.eventId));
          if (!existing) await tx('queue', 'readwrite', (st) => st.put(item));
        }
      },
      async listQueue() {
        let rows;
        if (!hasIdb) rows = Array.from(mem.queue.values());
        else {
          const v = await tx('queue', 'readonly', (st) => st.getAll());
          rows = Array.isArray(v) ? v : Array.from(mem.queue.values());
        }
        return rows.sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
      },
      async removeEvents(ids) {
        const list = Array.isArray(ids) ? ids : [];
        list.forEach((id) => mem.queue.delete(id));
        if (!hasIdb || !list.length) return;
        await tx('queue', 'readwrite', (st) => { list.forEach((id) => st.delete(id)); });
      },
      async clearAll() {
        mem = { snapshot: null, packs: new Map(), queue: new Map(), seq: 0 };
        if (!hasIdb) return;
        await tx('state', 'readwrite', (st) => st.clear());
        await tx('packs', 'readwrite', (st) => st.clear());
        await tx('queue', 'readwrite', (st) => st.clear());
      },
    };
  }

  async function createClient(cfg) {
    const mode = resolveMode(cfg, location.hostname);
    let token = null;
    const saved = mode === 'unconfigured' ? null : storageGet();
    let sessionToken = saved ? saved.sessionToken : null;
    let sessionExpiresAt = saved ? saved.expiresAt : null;

    const client = {
      mode,
      setToken: (t) => { token = acceptsToken(mode, t) ? t : null; },
      setSession: (tok, expiresAt, persist) => {
        if (!tok || !SESSION_RE.test(String(tok))) {
          sessionToken = null; sessionExpiresAt = null; storageSet(null);
          return;
        }
        sessionToken = String(tok);
        sessionExpiresAt = Number(expiresAt) || (Date.now() + 30 * 86400000);
        if (persist !== false) storageSet({ sessionToken, expiresAt: sessionExpiresAt });
      },
      hasSavedSession: () => !!sessionToken,
      getSessionToken: () => sessionToken,
      getSessionExpiry: () => sessionExpiresAt,
      offline: createOfflineStore(),
      loadScript,
      demoInfo: null,
    };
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
      try { await client.refresh(); }
      catch (e) {
        if (!sessionToken) throw e;
        client.demoInfo = { dummy: true, users: [] };
      }
      client.reset = () => fetch(LOCAL + 'reset', { method: 'POST' });
      send = (body) => post(LOCAL + 'api', body);
    } else if (mode === 'live') {
      send = (body) => post(cfg.apiUrl, body);
    } else {
      send = async () => ({ ok: false, error: { code: 'unconfigured', message: 'This app is not configured yet.' } });
    }
    client.call = async (action, params, opts) => {
      const useId = opts && opts.useIdToken;
      const payload = (!useId && sessionToken)
        ? { sessionToken, action, params: params || {} }
        : { idToken: token, action, params: params || {} };
      let res;
      try { res = await send(payload); }
      catch (e) { res = { ok: false, error: { code: 'network', message: 'Could not reach the server. Check your connection and try again.' } }; }
      if (!res.ok) {
        if (res.error && res.error.code === 'unauthenticated' && payload.sessionToken && payload.sessionToken === sessionToken) client.setSession(null);
        const err = new Error(res.error.message); err.code = res.error.code; throw err;
      }
      /* Keep the fixed expiry issued by the server; activity must not extend it past the absolute limit. */
      const newExp = action === 'me'
        ? (res.data && res.data.sessionExpiresAt)
        : (action === 'bootstrap' && res.data && res.data.me ? res.data.me.sessionExpiresAt : null);
      if (payload.sessionToken && payload.sessionToken === sessionToken && Number.isFinite(newExp)) {
        sessionExpiresAt = newExp;
        const stored = storageGet();
        if (stored && stored.sessionToken === sessionToken) storageSet({ sessionToken, expiresAt: sessionExpiresAt });
      }
      return res.data;
    };
    return client;
  }
  root.CSClient = { resolveMode, isLocalHost, acceptsToken, createClient, createOfflineStore, LOG_LABELS, ROLE_LABELS, roleLabel, NOTE_MAX, cleanNote, checkDates, showDummyBanner };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CSClient;
})(typeof globalThis !== 'undefined' ? globalThis : this);
