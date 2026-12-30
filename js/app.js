(function () {
  'use strict';
  const C = window.CSClient; const cfg = window.CS_CONFIG;
  const app = document.getElementById('app');
  let client; let me = null;
  const cache = { study: null, selfcheck: null, cards: null };
  let cachedHome = null;
  let syncState = { status: 'idle', pending: 0, offline: false };
  let flushing = null;

  function updateSyncBar() {
    const bar = document.getElementById('sync-bar');
    if (!bar) return;
    if (!syncState.offline && syncState.status !== 'checking' && syncState.pending === 0) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    bar.className = 'sync-bar' + (syncState.offline ? ' offline' : '');
    const msg = syncState.problem
      ? 'This test could not be saved. Please contact your supervisor.'
      : syncState.offline
      ? (syncState.pending ? 'Offline · ' + syncState.pending + ' saved item(s) waiting to sync' : 'Offline · using saved copy on this device')
      : syncState.pending
        ? syncState.pending + ' saved item(s) waiting to sync'
        : 'Checking access…';
    bar.replaceChildren(
      h('span', null, msg),
      syncState.pending > 0 && !syncState.offline ? btn('Sync now', () => flushQueue().then(() => { if (app.dataset.screen === 'mo-home') moHome(true); }), 'small') : null
    );
  }

  async function persistSnapshot() {
    if (!client || !client.offline || !client.hasSavedSession || !client.hasSavedSession() || !me || !me.user) return;
    const tok = client.getSessionToken ? client.getSessionToken() : null;
    if (!tok) return;
    await client.offline.setSnapshot({
      email: me.user.email,
      sessionToken: tok,
      savedAt: Date.now(),
      me,
      moHome: cachedHome ? cachedHome.moHome : null,
      moHomeError: cachedHome ? cachedHome.moHomeError : null,
      cohort: cachedHome ? cachedHome.cohort : null,
      report: cachedHome ? cachedHome.report : null,
    });
  }

  async function mergeOfflinePack(pack) {
    if (!client || !client.offline || !pack || !Array.isArray(pack.tests)) return;
    const [existing, queue] = await Promise.all([client.offline.listPacks(), client.offline.listQueue()]);
    const byTest = new Map(existing.map((p) => [p.testId, p]));
    const submittedSessions = new Set(queue.filter((e) => e.type === 'submit').map((e) => e.sessionId));
    const merged = [];
    for (const t of pack.tests) {
      if (submittedSessions.has(t.sessionId)) {
        const kept = byTest.get(t.testId);
        if (kept && kept.sessionId === t.sessionId) merged.push(kept);
        continue;
      }
      const loc = byTest.get(t.testId);
      if (loc && loc.sessionId === t.sessionId) {
        const localPicks = new Map();
        (loc.items || []).forEach((it) => { if (it.picked !== null && it.picked !== undefined) localPicks.set(it.id, it.picked); });
        t.items.forEach((it) => {
          if ((it.picked === null || it.picked === undefined) && localPicks.has(it.id)) it.picked = localPicks.get(it.id);
        });
      }
      merged.push(t);
    }
    /* A completed offline test stays on the phone until the server confirms the submit. */
    for (const loc of existing) {
      if (submittedSessions.has(loc.sessionId) && !merged.some((m) => m.testId === loc.testId)) {
        merged.push(loc);
      }
    }
    await client.offline.setPacks(merged);
  }

  async function flushQueue() {
    if (!client || !client.offline || !me || me.user.role !== 'mo') return { synced: true, remaining: 0 };
    if (flushing) return flushing;
    flushing = (async () => {
      try {
        const rows = await client.offline.listQueue();
        syncState.pending = rows.length;
        if (!rows.length) { syncState.problem = false; updateSyncBar(); return { synced: true, remaining: 0 }; }
        const events = rows.map(({ seq, ...rest }) => rest);
        const res = await call('syncOffline', { events });
        const doneIds = [];
        let rejected = false;
        for (const r of (res.results || [])) {
          if (r && r.eventId && ['synced', 'duplicate', 'conflict'].includes(r.status)) doneIds.push(r.eventId);
          if (r && r.status === 'rejected') rejected = true;
        }
        syncState.problem = rejected;
        if (doneIds.length) await client.offline.removeEvents(doneIds);
        const confirmed = new Set((res.results || []).filter((r) => r && (r.status === 'synced' || r.status === 'duplicate') && typeof r.eventId === 'string' && r.eventId.startsWith('submit:')).map((r) => r.eventId.slice('submit:'.length)));
        if (confirmed.size) {
          const packs = await client.offline.listPacks();
          for (const pk of packs) if (confirmed.has(pk.sessionId)) await client.offline.deletePack(pk.testId);
        }
        const left = await client.offline.listQueue();
        syncState.pending = left.length;
        syncState.offline = false;
        updateSyncBar();
        return { synced: left.length === 0, remaining: left.length, results: res.results || [] };
      } catch (e) {
        if (e.code === 'unauthenticated' || e.code === 'not_allowed' || e.code === 'pending') {
          await signOut('Your session ended. Please sign in again.');
          return { synced: false, remaining: syncState.pending };
        }
        syncState.offline = true;
        updateSyncBar();
        return { synced: false, remaining: syncState.pending };
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }
  function svgIcon(paths) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      s.appendChild(p);
    }
    return s;
  }
  const ICONS = {
    study: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
    tests: ['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
    dash: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
    cards: ['M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M8 8h8', 'M8 12h8', 'M8 16h5'],
    me: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  };

  const btn = (label, fn, cls) => h('button', { type: 'button', class: 'btn ' + (cls || ''), onclick: (e) => run(e.currentTarget, fn) }, label);
  async function run(button, fn) {
    if (button) button.disabled = true;
    try { await fn(); } catch (e) { showError(e); } finally { if (button && button.isConnected) button.disabled = false; }
  }
  function showError(e) {
    if (e.code === 'unauthenticated' && me) { signOut('Your session ended. Please sign in again.'); return; }
    const old = app.querySelector('.error'); if (old) old.remove();
    app.prepend(h('div', { class: 'error', role: 'alert' }, e.message || String(e)));
    window.scrollTo(0, 0);
  }
  function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => { t.textContent = ''; }, 3000); }
  function updateTabbar(screen) {
    const tb = document.getElementById('tabbar');
    if (!tb) return;
    const hide = !me || ['test', 'signin', 'request', 'pending'].includes(screen);
    tb.hidden = hide;
    if (document.body && document.body.classList) document.body.classList.toggle('has-tabs', !hide);
    if (hide) { tb.replaceChildren(); return; }
    const isMo = me.user.role === 'mo';
    const items = [['study', 'Study', studyHome],
      isMo ? ['tests', 'Tests', me.offline ? restoreSession : moHome] : ['dash', 'Dashboard', () => dashboard('mo')],
      ['cards', 'Cards', cardsHome], ['me', 'Me', mePage]];
    let active = isMo ? 'tests' : 'dash';
    if (screen.startsWith('study')) active = 'study';
    else if (screen.startsWith('card')) active = 'cards';
    else if (screen === 'me') active = 'me';
    tb.replaceChildren(...items.map(([id, label, fn]) => h('button', {
      type: 'button', class: 'tabbar-btn', 'aria-current': active === id ? 'page' : null,
      onclick: (e) => run(e.currentTarget, () => me && me.offline && id !== 'study' && id !== 'cards' ? restoreSession() : fn()),
    }, svgIcon(ICONS[id]), h('span', null, label))));
  }

  function render(screen, ...kids) {
    toast(''); clearTimeout(toast.t); app.dataset.screen = screen; app.replaceChildren(...kids.flat(Infinity).filter(Boolean)); window.scrollTo(0, 0); updateTabbar(screen);
    app.focus({ preventScroll: true });
  }
  function banners(bankInfo) {
    const b = document.getElementById('banners'); b.replaceChildren();
    if (C.showDummyBanner(bankInfo)) b.append(h('div', { class: 'banner dummy', role: 'note' }, h('strong', null, 'DUMMY BANK'), ' – placeholder questions only'));
    if (client.mode === 'mock' && C.isLocalHost(location.hostname)) b.append(h('div', { class: 'banner mock', role: 'note' }, h('strong', null, 'LOCAL MOCK'), ' – demo data stays in the local server'));
  }
  function setWho() {
    const w = document.getElementById('who'); w.replaceChildren();
    if (me) w.append(h('span', { class: 'who-name' }, me.user.name), h('button', { type: 'button', class: 'link-btn', onclick: () => signOut() }, 'Sign out'));
  }
  async function signOut(msg, allDevices) {
    let notice = msg;
    const revoke = client.hasSavedSession && client.hasSavedSession() ? client.call('revokeSession', allDevices ? { all: true } : {}) : Promise.resolve();
    if (client.setSession) client.setSession(null);
    if (client.offline) await client.offline.clearAll();
    client.setToken(null); me = null; cachedHome = null; syncState = { status: 'idle', pending: 0, offline: false }; setWho();
    if (window.google && window.google.accounts && window.google.accounts.id && window.google.accounts.id.disableAutoSelect) window.google.accounts.id.disableAutoSelect();
    try { await revoke; }
    catch (e) {
      if (e.code !== 'unauthenticated') notice = 'You are signed out on this device, but the server could not confirm it. Connect and sign in to sign out on all devices.';
    }
    if (client.refresh) { try { await client.refresh(); } catch (e) { /* keep */ } }
    signIn(notice);
  }
  const fmt = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtY = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  async function call(action, params) { return client.call(action, params); }

  const fmtMyt = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }) + ' MYT';
  /* ---------- bundled static content loaders (offline via SW) ---------- */
  async function loadJson(key, path) {
    if (cache[key]) return cache[key];
    const r = await fetch(path);
    if (!r.ok) throw new Error('Could not load ' + path);
    cache[key] = await r.json();
    return cache[key];
  }
  const loadStudy = () => loadJson('study', 'content/study.json');
  const loadSelfCheck = () => loadJson('selfcheck', 'content/selfcheck.json');
  const loadCards = () => loadJson('cards', 'content/cards.json');

  function modColor(id) {
    const n = /^M(\d+)$/.exec(id) ? Number(id.slice(1)) : Number(id);
    if (n >= 1 && n <= 3) return 'navy';
    if (n >= 4 && n <= 6) return 'teal';
    if (n >= 7 && n <= 9) return 'amber';
    if (n >= 10 && n <= 12) return 'green';
    return 'slate';
  }

  /* ---------- sign in ---------- */
  function signIn(msg) {
    const intro = [h('h1', { class: 'lockup' }, h('img', { src: 'icons/icon.svg', alt: '', width: 48, height: 48 }), 'Maieutix'), h('p', { class: 'lede' }, 'The manual, tests, theatre reference cards and case logbook for the caesarean section OT posting.')];
    const err = msg ? h('div', { class: 'error', role: 'alert' }, msg) : null;
    const remember = h('input', { id: 'stay-signed-in', type: 'checkbox', checked: true });
    const stay = [h('label', { class: 'check-row', for: 'stay-signed-in' }, remember, h('span', null, 'Stay signed in on this device')),
      h('p', { class: 'signin-hint' }, 'You’ll stay signed in for 30 days (7 days for administrators). Clear this box on a shared device.')];
    if (client.mode === 'mock' && C.isLocalHost(location.hostname)) {
      const users = client.demoInfo.users;
      const sel = h('select', { id: 'mock-user' }, users.map((u) => h('option', { value: u.email }, u.name + ' (' + C.roleLabel(u.role) + ')')), (client.demoInfo.outsider ? h('option', { value: client.demoInfo.outsider }, 'Someone not on the list') : null));
      render('signin', intro, err, h('section', { class: 'card mock-card' },
        h('p', { class: 'tag' }, 'LOCAL MOCK sign-in'),
        h('p', { class: 'muted' }, 'The deployed app uses Google sign-in. This picker only exists on the local demo.'),
        h('label', { for: 'mock-user' }, 'Demo account'), sel,
        ...stay, btn('Sign in (LOCAL MOCK)', () => completeSignIn('mock:' + sel.value, remember.checked), 'primary'),
        btn('Reset demo data', async () => { await client.reset(); location.reload(); }, 'ghost')));
    } else if (client.mode === 'live') {
      const slot = h('div', { class: 'gsi' });
      render('signin', intro, err, h('section', { class: 'card' }, h('h2', null, 'Sign in'), h('p', { class: 'muted' }, 'Use the Google account your supervisor added to the access list, or sign in to request access.'), slot, ...stay));
      const init = () => { window.google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: (r) => completeSignIn(r.credential, remember.checked), auto_select: false }); window.google.accounts.id.renderButton(slot, { theme: 'outline', size: 'large', text: 'signin_with', width: 280 }); };
      if (window.google && window.google.accounts) init(); else client.loadScript('https://accounts.google.com/gsi/client').then(init).catch(showError);
    } else {
      render('signin', intro, h('div', { class: 'error', role: 'alert' }, 'This app is not configured yet. Set the Google client ID and API URL in js/config.js.'));
    }
  }
  async function completeSignIn(token, remember) {
    if (client.setSession) client.setSession(null);
    if (client.offline) await client.offline.clearAll();
    client.setToken(token);
    const persist = remember !== false;
    let bootRes;
    try {
      bootRes = await client.call('bootstrap', { createSession: persist, includeOfflinePack: true }, { useIdToken: true });
    } catch (e) {
      me = null; cachedHome = null;
      if (e.code === 'not_allowed' || e.code === 'pending') {
        try { accessScreen(await call('accessStatus'), token); return; }
        catch (e2) { if (e2.code !== 'not_allowed' && e2.code !== 'unknown_action') e = e2; }
      }
      client.setToken(null); signIn(e.message); return;
    }
    me = bootRes.me;
    if (persist && bootRes.session && client.setSession) {
      client.setSession(bootRes.session.sessionToken, bootRes.session.expiresAt, true);
      client.setToken(null);
    }
    cachedHome = {
      moHome: bootRes.moHome || null,
      moHomeError: bootRes.moHomeError || null,
      cohort: bootRes.cohort || null,
      report: bootRes.report || null,
    };
    syncState = { status: 'synced', pending: 0, offline: false };
    if (persist) {
      await persistSnapshot();
      if (bootRes.offlinePack) await mergeOfflinePack(bootRes.offlinePack);
    }
    banners(me.bank); setWho();
    try {
      await home(true);
    } catch (e) { render('error', h('h1', null, 'Something went wrong')); showError(e); }
  }
  /* ---------- access requests ---------- */
  function accessScreen(st, token) {
    const w = document.getElementById('who');
    w.replaceChildren(h('span', { class: 'who-name' }, st.name || st.email), h('button', { type: 'button', class: 'link-btn', onclick: () => signOut() }, 'Sign out'));
    const brand = h('h1', { class: 'lockup' }, h('img', { src: 'icons/icon.svg', alt: '', width: 48, height: 48 }), 'Maieutix');
    if (st.status === 'pending') {
      render('pending', brand, h('section', { class: 'card' },
        h('h2', { role: 'status' }, 'Request sent, waiting for an administrator'),
        h('p', { class: 'muted wrap' }, 'Signed in as ' + st.email + '.'),
        h('p', { class: 'muted' }, 'Sign in again once an administrator has approved your request.')));
      return;
    }
    const count = h('span', { class: 'muted small', 'aria-live': 'polite' }, '0/' + C.NOTE_MAX);
    const note = h('textarea', { id: 'rnote', rows: 3, maxlength: C.NOTE_MAX, oninput: () => {
      if (note.value.length > C.NOTE_MAX) note.value = note.value.slice(0, C.NOTE_MAX);
      count.textContent = note.value.length + '/' + C.NOTE_MAX;
    } });
    const form = h('form', { class: 'card form', onsubmit: (e) => { e.preventDefault(); run(form.querySelector('[type=submit]'), async () => {
      try { accessScreen(await call('requestAccess', { note: C.cleanNote(note.value) }), token); }
      catch (err) { if (err.code === 'unauthenticated') { signOut('Your session ended. Please sign in again.'); return; } throw err; }
    }); } },
      h('h2', null, 'Request access'),
      h('p', { class: 'muted wrap' }, st.email + ' is not on the access list yet. An administrator will review your request and assign your role.'),
      h('label', { for: 'rnote' }, 'Note (optional) ', count), note,
      h('button', { type: 'submit', class: 'btn primary' }, 'Request access'));
    render('request', brand, form);
  }
  function home(useCache) { return me.user.role === 'mo' ? moHome(useCache) : dashboard('mo', undefined, useCache); }

  /* ---------- MO ---------- */
  async function moHome(useCache) {
    let d;
    if (useCache && cachedHome && cachedHome.moHome) {
      d = cachedHome.moHome;
    } else if (useCache && cachedHome && cachedHome.moHomeError) {
      const err = new Error(cachedHome.moHomeError.message); err.code = cachedHome.moHomeError.code;
      throw err;
    } else {
      try {
        d = await call('moHome');
        cachedHome = Object.assign(cachedHome || {}, { moHome: d, moHomeError: null });
        syncState.offline = false;
        await persistSnapshot();
      } catch (e) {
        if (cachedHome && cachedHome.moHome && (e.code === 'network' || e.code === 'busy')) {
          d = cachedHome.moHome;
          syncState.offline = true;
        } else throw e;
      }
    }
    const before = d.postingDay < 1; const after = d.postingDay > d.postingLength;
    const dayText = before ? 'Your posting starts ' + fmtY(d.start) : after ? 'Your posting has ended' : 'Day ' + d.postingDay + ' of ' + d.postingLength;
    const open = d.tests.filter((t) => t.unlocked); const next = d.tests.find((t) => !t.unlocked);
    const row = (t) => h('li', { class: 'test-row' },
      h('div', null, h('div', { class: 't-title' }, t.title), h('div', { class: 'muted small' }, t.submitted ? 'Submitted' : 'Available now')),
      btn(t.submitted ? 'Retake' : 'Start', () => startTest(t.id), t.submitted ? 'small' : 'primary small'));
    const pending = open.filter((t) => !t.submitted); const done = open.filter((t) => t.submitted).reverse();
    const syncBar = h('div', { id: 'sync-bar', class: 'sync-bar', hidden: true });
    render('mo-home',
      syncBar,
      h('h1', null, 'Hello, ' + me.user.name),
      h('section', { class: 'card hero' }, h('p', { class: 'kicker' }, 'Posting day'), h('p', { class: 'big' }, dayText),
        h('progress', { max: d.postingLength, value: Math.max(0, Math.min(d.postingDay, d.postingLength)), 'aria-label': 'Posting progress' }),
        h('p', { class: 'small' }, fmtY(d.start) + ' – ' + fmtY(d.end))),
      h('section', { class: 'card' }, h('h2', null, 'Tests'),
        open.length ? h('ul', { class: 'list' }, pending.map(row), done.map(row)) : h('p', { class: 'muted' }, 'No tests are open yet.'),
        next ? h('p', { class: 'muted small' }, 'Next: ' + next.title + ' opens ' + fmtY(next.unlockDate) + '.') : null),
      done.length ? h('section', { class: 'card' }, h('h2', null, 'Reviews'), h('p', { class: 'muted' }, 'Look back at the questions from tests you have submitted.'), btn('My submitted attempts', attemptList, 'secondary')) : null,
      h('section', { class: 'card' }, h('h2', null, 'Logbook'), h('p', { class: 'muted' }, 'Record each case you take part in.'),
        before ? h('p', { class: 'muted small' }, 'The logbook opens on day 1.') : btn('Log a case', () => logEntry(d), 'secondary')));
    updateSyncBar();
  }

  async function startTest(testId) {
    let pack = client.offline ? await client.offline.getPack(testId) : null;
    let offlineMode = !!(pack && Array.isArray(pack.items) && pack.items.length);
    let s = offlineMode ? pack : null;
    if (!s) {
      s = await call('startTest', { testId });
    }
    const done = {}; let pending = null; const mine = {}; startTest.current = mine;
    const total = s.items.length;
    if (offlineMode) {
      s.items.forEach((it) => {
        if (it.picked !== null && it.picked !== undefined) {
          done[it.id] = { itemId: it.id, choice: it.picked, correct_index: it.key, teaching: it.teaching, source: it.source };
        }
      });
    } else {
      s.items.forEach((it) => { if (it.feedback) done[it.id] = it.feedback; });
    }
    let i = s.items.findIndex((it) => !done[it.id]);
    if (i < 0) i = total - 1;
    function option(it, o, k) {
      const f = done[it.id];
      if (f) {
        const isKey = k === f.correct_index; const isBad = !isKey && k === f.choice;
        return h('div', { class: 'opt locked' + (isKey ? ' key' : '') + (isBad ? ' bad' : ''), 'aria-disabled': 'true' },
          h('span', { class: 'opt-mark', 'aria-hidden': 'true' }, isKey ? '✓' : isBad ? '✗' : ''),
          h('span', { class: 'opt-text' }, o,
            isKey ? h('span', { class: 'rv-mark' }, f.choice === k ? 'Correct · your pick' : 'Correct') : null,
            isBad ? h('span', { class: 'rv-mark' }, 'Your pick') : null));
      }
      const waiting = pending && pending.id === it.id;
      return h('button', { type: 'button', class: 'opt' + (waiting && pending.choice === k ? ' on' : ''), disabled: !!pending, onclick: () => pick(it, k) },
        h('span', { class: 'opt-dot', 'aria-hidden': 'true' }), h('span', { class: 'opt-text' }, o));
    }
    function show() {
      const it = s.items[i]; const f = done[it.id];
      const nav = (label, fn, cls) => { const b = btn(label, fn, cls); if (pending) b.disabled = true; return b; };
      render('test',
        h('div', { class: 'test-head' }, h('span', { class: 'kicker' }, s.title), h('span', { class: 'small muted' }, 'Question ' + (i + 1) + ' of ' + total)),
        h('progress', { max: total, value: i + 1, 'aria-label': 'Question position' }),
        h('fieldset', { class: 'card question' }, h('legend', null, it.stem),
          it.options.map((o, k) => option(it, o, k)),
          f ? h('div', { class: 'feedback', role: 'status' },
            h('p', { class: 'rv-teach' }, f.teaching),
            h('dl', { class: 'rv-cite' }, f.source.map((c) => h('div', null, h('dt', null, c.label), h('dd', null, c.value))))) : null,
          pending && pending.failed ? h('div', { class: 'feedback' }, h('p', { class: 'small' }, 'Your pick was not confirmed.'), btn('Try again', () => pick(it, pending.choice), 'secondary')) : null),
        h('p', { id: 'count', class: 'muted small', 'aria-live': 'polite' }, Object.keys(done).length + ' of ' + total + ' completed'),
        h('div', { class: 'nav' },
          i > 0 ? nav('Back', () => { i--; show(); }) : h('span'),
          i < total - 1 ? nav('Next', () => { i++; show(); }, 'primary') : nav('Submit', submit, 'primary')),
        pending && !pending.failed ? null : btn('Leave for now', () => { startTest.current = null; return moHome(); }, 'ghost'));
    }
    async function pick(it, k) {
      if (done[it.id] || (pending && !pending.failed)) return;
      if (offlineMode) {
        done[it.id] = { itemId: it.id, choice: k, correct_index: it.key, teaching: it.teaching, source: it.source };
        it.picked = k;
        show();
        if (client.offline) {
          await client.offline.putPack(s);
          await client.offline.enqueue({
            eventId: 'pick:' + s.sessionId + ':' + it.id,
            type: 'pick',
            sessionId: s.sessionId,
            testId: s.testId,
            bankVersion: s.bankVersion,
            n: s.n,
            fresh: s.fresh,
            seed: s.seed,
            itemIds: s.items.map((x) => x.id),
            packSig: s.packSig || null,
            itemId: it.id,
            choice: k,
            at: new Date().toISOString(),
          });
          syncState.pending++;
          flushQueue();
        }
        return;
      }
      pending = { id: it.id, choice: k, failed: false };
      show();
      try {
        done[it.id] = await call('pickItem', { sessionId: s.sessionId, itemId: it.id, choice: k });
        pending = null;
        if (startTest.current === mine && app.dataset.screen === 'test') show();
      } catch (e) {
        if (e.code === 'unauthenticated') { showError(e); return; }
        if (startTest.current !== mine || app.dataset.screen !== 'test') return;
        if (e.code === 'already_picked') {
          try {
            const again = await call('startTest', { testId });
            if (again.sessionId === s.sessionId) again.items.forEach((x) => { if (x.feedback) done[x.id] = x.feedback; });
          } catch (e2) { /* the original error is shown below */ }
          pending = done[it.id] ? null : { id: it.id, choice: k, failed: true };
        } else pending = { id: it.id, choice: k, failed: true };
        if (startTest.current !== mine || app.dataset.screen !== 'test') return;
        show(); showError(e);
      }
    }
    async function submit() {
      const left = total - Object.keys(done).length;
      if (left && !window.confirm(left + ' question(s) not completed. Submit anyway?')) return;
      if (offlineMode) {
        if (client.offline) {
          await client.offline.enqueue({
            eventId: 'submit:' + s.sessionId,
            type: 'submit',
            sessionId: s.sessionId,
            testId: s.testId,
            bankVersion: s.bankVersion,
            n: s.n,
            fresh: s.fresh,
            seed: s.seed,
            itemIds: s.items.map((x) => x.id),
            packSig: s.packSig || null,
            at: new Date().toISOString(),
          });
        }
        if (cachedHome && cachedHome.moHome && Array.isArray(cachedHome.moHome.tests)) {
          cachedHome.moHome.tests.forEach((t) => { if (t.id === s.testId) t.submitted = true; });
          await persistSnapshot();
        }
        const fl = await flushQueue();
        if (fl && fl.synced) {
          call('offlinePack', {}).then((p) => mergeOfflinePack(p)).catch(() => {});
          await review(s.sessionId, true);
        } else {
          render('submitted', h('section', { class: 'card done' },
            h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'),
            h('h1', null, 'Saved on this device'),
            h('p', { class: 'muted' }, 'Your completed test is queued and will sync automatically when you are back online.'),
            btn('Back to home', () => moHome(true), 'primary')));
        }
        return;
      }
      const res = await call('submitTest', { sessionId: s.sessionId, choices: {} });
      await review(res.attemptId, true);
    }
    show();
  }

  async function attemptList() {
    const { attempts } = await call('myAttempts');
    render('attempts', h('h1', null, 'My submitted attempts'),
      attempts.length ? h('ul', { class: 'list card' }, attempts.map((a) => h('li', { class: 'test-row' },
        h('div', { class: 'grow' }, h('div', { class: 't-title' }, a.title), h('div', { class: 'muted small' }, fmtY(a.date))),
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Review ' + a.title, onclick: (e) => run(e.currentTarget, () => review(a.attemptId)) }, 'Review')))) : h('p', { class: 'muted' }, 'You have not submitted any tests yet.'),
      btn('Back to home', moHome, 'ghost'));
  }
  async function review(attemptId, fresh) {
    let r;
    try { r = await call('review', { attemptId }); } catch (e) {
      if (!fresh) throw e;
      render('submitted', h('section', { class: 'card done' }, h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'), h('h1', null, 'Submitted'), btn('Back to home', moHome, 'primary')));
      showError(e); return;
    }
    const card = (it, i) => {
      const wrong = it.pick !== it.key;
      return h('article', { class: 'card rv' + (wrong ? ' wrong' : '') },
        h('div', { class: 'rv-head' }, h('span', { class: 'kicker' }, 'Question ' + (i + 1)),
          h('span', { class: 'rv-tag ' + (wrong ? 'fail' : 'pass') }, it.pick === null ? 'Not completed' : wrong ? 'Mistake' : 'Correct')),
        h('h2', null, it.stem),
        h('ol', { class: 'rv-opts' }, it.options.map((o, k) => {
          const isKey = k === it.key; const isBad = wrong && k === it.pick;
          return h('li', { class: 'rv-opt' + (isKey ? ' key' : '') + (isBad ? ' bad' : '') },
            h('span', null, o),
            isKey ? h('span', { class: 'rv-mark' }, it.pick === k ? '✓ Correct · your pick' : '✓ Correct') : null,
            isBad ? h('span', { class: 'rv-mark' }, '✗ Your pick') : null);
        })),
        h('p', { class: 'rv-teach' }, it.teaching),
        h('dl', { class: 'rv-cite' }, it.citation.map((c) => h('div', null, h('dt', null, c.label), h('dd', null, c.value)))));
    };
    render('review',
      h('p', { class: 'kicker' }, fresh ? 'Submitted · review' : 'Review · ' + fmtY(r.date)),
      h('h1', null, r.title),
      r.items.map(card),
      fresh ? null : btn('Back to my attempts', attemptList, 'secondary'),
      btn('Back to home', moHome, 'primary'));
  }

  function logEntry(d) {
    const max = d.today < d.end ? d.today : d.end;
    const date = h('input', { type: 'date', id: 'ldate', min: d.start, max, value: max, required: true });
    const role = h('select', { id: 'lrole', required: true }, h('option', { value: '' }, 'Choose a role'), Object.keys(C.LOG_LABELS).map((r) => h('option', { value: r }, C.LOG_LABELS[r])));
    const sup = h('select', { id: 'lsup', required: true }, h('option', { value: '' }, 'Choose your supervisor'), d.supervisors.map((s) => h('option', { value: s }, s)));
    const form = h('form', { class: 'card form', onsubmit: (e) => { e.preventDefault(); run(form.querySelector('[type=submit]'), async () => {
      await call('logCase', { entry: { date: date.value, role: role.value, supervisor: sup.value } });
      render('logged', h('section', { class: 'card done' }, h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'), h('h1', null, 'Entry recorded'),
        btn('Log another case', () => logEntry(d), 'secondary'), btn('Back to home', moHome, 'primary')));
    }); } },
      h('label', { for: 'ldate' }, 'Date of case'), date,
      h('label', { for: 'lrole' }, 'Your role'), role,
      h('label', { for: 'lsup' }, 'Supervisor'), sup,
      h('button', { type: 'submit', class: 'btn primary' }, 'Save entry'));
    render('log', h('h1', null, 'Log a case'),
      h('p', { class: 'note' }, 'Do not enter any patient details. Only the date, your role and your supervisor are stored.'),
      form, btn('Cancel', moHome, 'ghost'));
  }

  function groupCode(id) {
    const labels = { COVER: 'Cover', TOC: 'Contents', 'FM-HOW': 'Guide', 'FM-OVR': 'Overview', P3: 'Part 3', P4: 'Part 4', P5: 'Part 5' };
    return h('span', { class: 'mod-code c-' + modColor(id) + (labels[id] ? ' other' : '') }, labels[id] || id.replace('M', ''));
  }

  /* ---------- ME TAB ---------- */
  async function mePage() {
    let d = null; let postingError = null;
    if (me.user.role === 'mo') {
      try { d = await call('moHome'); }
      catch (e) {
        if (e.code === 'unauthenticated' || e.code === 'not_allowed') throw e;
        if (cachedHome && cachedHome.moHome) d = cachedHome.moHome;
        else postingError = e.message;
      }
    }
    const exp = client.getSessionExpiry ? client.getSessionExpiry() : null;
    const row = (k, v) => h('div', { class: 'kv-row' }, h('dt', null, k), h('dd', null, v));
    const role = me.user.role;
    render('me', h('h1', null, 'Me'),
      h('section', { class: 'profile' },
        h('h2', null, me.user.name),
        h('p', { class: 'muted wrap' }, C.roleLabel(role) + ' · Hospital Pulau Pinang O&G'),
        h('p', { class: 'small muted wrap' }, me.user.email)),
      role === 'admin' ? h('div', { class: 'me-actions' }, btn('Manage access', () => dashboard('access'), 'secondary')) : null,
      role === 'mo' ? h('section', { class: 'card' }, h('h2', null, 'My posting'),
        d ? [h('dl', { class: 'kv' },
            row('Dates', fmtY(d.start) + ' – ' + fmtY(d.end)),
            row('Tests', d.tests.filter((t) => t.submitted).length + ' of ' + d.tests.length + ' submitted')),
          d.postingDay < 1 ? h('p', { class: 'muted small' }, 'The logbook opens on day 1.') : btn('Log a case', () => { logEntry(d); updateTabbar('me'); }, 'secondary'),
          btn('My submitted attempts', async () => { await attemptList(); updateTabbar('me'); })]
          : h('p', { class: 'muted' }, postingError)) : null,
      h('section', { class: 'card' }, h('h2', null, 'Sign-in'),
        h('p', { class: 'muted' }, exp
          ? 'This device stays signed in until the expiry below. You will then need to sign in with Google again.'
          : 'This device will ask you to sign in again when you close or reload the app.'),
        exp ? h('p', { class: 'small muted' }, 'Current expiry: ' + fmtMyt(exp)) : null,
        btn('Sign out', () => signOut(), 'secondary'),
        btn('Sign out on all devices', async () => {
          if (!window.confirm('Sign out of Maieutix on all devices?')) return;
          if (client.hasSavedSession && client.hasSavedSession()) { await signOut('Signed out on all devices.', true); return; }
          await call('revokeSession', { all: true });
          await signOut('Signed out on all devices.');
        }, 'ghost center')),
      h('section', { class: 'card' }, h('h2', null, 'About this app'),
        h('dl', { class: 'kv' },
          row('App version', 'v' + (cfg.version || '1.0')),
          me.bank && me.bank.version ? row('Question bank', me.bank.version) : null,
          row('Manual', 'Version 1.0')),
        h('p', { class: 'small muted offline-status' }, await offlineStatus())));
  }
  async function offlineStatus() {
    try {
      if (!('caches' in window) || !('serviceWorker' in navigator)) return 'Offline storage is not available in this browser.';
      const saved = await Promise.all(['content/cards.json', 'content/study.json', 'css/manual.css'].map((f) => caches.match(new URL(f, location.href).href)));
      return saved.every(Boolean) ? 'The manual and reference cards are saved for offline use.' : 'Offline content is still being saved. Stay connected for a moment.';
    } catch (e) { return 'Offline storage is not available in this browser.'; }
  }

  /* ---------- STUDY (Manual v1.0 + Self-check) ---------- */
  async function studyHome() {
    const [study, sc] = await Promise.all([loadStudy(), loadSelfCheck()]);
    const scByMod = new Map();
    for (const it of sc.items) scByMod.set(it.module, (scByMod.get(it.module) || 0) + 1);
    const modOrder = [];
    const mods = new Map();
    for (const sec of study.sections) {
      if (!mods.has(sec.module.id)) {
        const entry = { id: sec.module.id, title: sec.module.title, sections: [], scCount: scByMod.get(sec.module.id) || 0 };
        mods.set(sec.module.id, entry);
        modOrder.push(entry);
      }
      mods.get(sec.module.id).sections.push(sec);
    }

    const search = h('input', { type: 'search', id: 'study-search', placeholder: 'Search modules or topics…', 'aria-label': 'Search manual' });
    const listWrap = h('div');

    function drawList(q) {
      const term = (q || '').trim().toLowerCase();
      listWrap.replaceChildren();
      const groups = [
        ['Core Modules (01–12)', modOrder.filter((m) => /^M[0-9]+$/.test(m.id))],
        ['Getting Started', modOrder.filter((m) => ['COVER', 'TOC', 'FM-HOW', 'FM-OVR'].includes(m.id))],
        ['Reference & Review', modOrder.filter((m) => ['P3', 'P4', 'P5'].includes(m.id))],
      ];
      let any = false;
      for (const [label, items] of groups) {
        const matched = term
          ? items.filter((m) => m.title.toLowerCase().includes(term) || m.id.toLowerCase().includes(term) || m.sections.some((s) => s.title.toLowerCase().includes(term)))
          : items;
        if (!matched.length) continue;
        any = true;
        listWrap.append(h('h2', { class: 'group-label' }, label),
          h('ul', { class: 'mod-list' }, matched.map((m) => h('li', null,
            h('button', { type: 'button', class: 'mod-btn', onclick: (e) => run(e.currentTarget, () => studyModule(m.id, 'read')) },
              groupCode(m.id),
              h('span', { class: 'grow' },
                h('span', { class: 't-title' }, m.title),
                h('span', { class: 'mod-meta' }, m.sections.length + ' section' + (m.sections.length === 1 ? '' : 's') + (m.scCount ? ' · ' + m.scCount + ' self-check' : ''))))))));
      }
      if (!any) listWrap.append(h('p', { class: 'muted' }, 'No manual sections match "' + q + '".'));
    }
    search.addEventListener('input', () => drawList(search.value));
    drawList('');

    render('study-home',
      h('h1', null, 'Study'),
      h('p', { class: 'muted small' }, 'Caesarean Section Training Manual, version 1.0.'),
      h('div', { class: 'search-bar' }, search),
      listWrap);
  }

  async function studyModule(modId, viewMode) {
    const [study, sc] = await Promise.all([loadStudy(), loadSelfCheck()]);
    const allModIds = [...new Set(study.sections.map((s) => s.module.id))];
    const idx = allModIds.indexOf(modId);
    const sections = study.sections.filter((s) => s.module.id === modId);
    if (!sections.length) { await studyHome(); return; }
    const modTitle = sections[0].module.title;
    const scItems = sc.items.filter((it) => it.module === modId);
    const mode = (viewMode === 'selfcheck' && scItems.length) ? 'selfcheck' : 'read';

    const seg = scItems.length ? h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Module view' },
      h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'read' ? 'true' : 'false', class: mode === 'read' ? 'active' : '', onclick: (e) => run(e.currentTarget, () => studyModule(modId, 'read')) }, 'Read manual'),
      h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'selfcheck' ? 'true' : 'false', class: mode === 'selfcheck' ? 'active' : '', onclick: (e) => run(e.currentTarget, () => studyModule(modId, 'selfcheck')) }, 'Self-check (' + scItems.length + ')')) : null;

    const bodyNodes = [];
    if (mode === 'read') {
      if (sections.length > 1) {
        const jump = h('select', { class: 'sec-jump', 'aria-label': 'Jump to section', onchange: (e) => {
          const target = document.getElementById('sec-' + e.target.value);
          if (target) target.scrollIntoView({ block: 'start' });
        } }, sections.map((s, i) => h('option', { value: s.section_id }, (i + 1) + '. ' + s.title)));
        bodyNodes.push(jump);
      }
      const prose = h('div', { class: 'study-prose' });
      // Parse the module together because manual sections can split wrapper elements.
      prose.innerHTML = sections.map((s) => '<span class="sec-anchor" id="sec-' + s.section_id + '"></span>' + s.body_html).join('');
      {
        const secEl = prose;
        // The page heading already names the module.
        const firstHeader = secEl.querySelector('.module-header');
        if (firstHeader && firstHeader.querySelector('h1') && firstHeader.querySelector('h1').textContent.trim() === modTitle.trim()) firstHeader.classList.add('duplicate-heading');
        secEl.querySelectorAll('.svg-wrap').forEach((w) => {
          w.setAttribute('tabindex', '0'); w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'Diagram; scroll sideways to see all of it');
          w.after(h('p', { class: 'diagram-hint' }, 'Scroll the diagram sideways to see all of it.'));
        });
        // Wrap tables for safe horizontal scroll on 390px phone screens
        secEl.querySelectorAll('table').forEach((tbl) => {
          if (tbl.classList.contains('cover-meta-table')) return;
          const wrap = document.createElement('div');
          wrap.className = 'table-scroll';
          tbl.parentNode.insertBefore(wrap, tbl);
          wrap.appendChild(tbl);
          const cols = tbl.querySelector('tr') ? tbl.querySelector('tr').children.length : 0;
          if (cols >= 3) {
            wrap.classList.add('wide');
            wrap.setAttribute('tabindex', '0'); wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Table; scroll sideways for more columns');
            wrap.after(h('p', { class: 'scroll-hint' }, 'Scroll sideways for more columns.'));
          }
        });
        // External video links open safely in a new tab
        secEl.querySelectorAll('a[href^="http"]').forEach((a) => {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
        });
        secEl.querySelectorAll('a[href^="#"]').forEach((a) => {
          a.addEventListener('click', (e) => {
            e.preventDefault();
            const id = decodeURIComponent(a.getAttribute('href').slice(1));
            const marker = 'id="' + id + '"';
            const dest = study.sections.find((x) => x.body_html.includes(marker));
            if (!dest) return;
            run(null, async () => {
              if (!document.getElementById(id)) await studyModule(dest.module.id, 'read');
              const target = document.getElementById(id);
              if (target) target.scrollIntoView({ block: 'start' });
            });
          });
        });
      }
      bodyNodes.push(prose);
    } else {
      const cardsWrap = h('div');
      const controls = scItems.map((it) => {
        const id = 'reveal-' + it.id;
        const reveal = h('div', { class: 'sc-reveal', id, hidden: true },
          h('div', { class: 'sc-reveal-label' }, 'Model response'),
          h('p', { class: 'sc-reveal-text' }, it.model_response),
          h('p', { class: 'sc-source' }, 'Source: ' + it.source));
        const b = h('button', { type: 'button', class: 'btn secondary small', 'aria-expanded': 'false', 'aria-controls': id }, 'Show model response');
        const set = (open) => { reveal.hidden = !open; b.setAttribute('aria-expanded', open ? 'true' : 'false'); b.textContent = open ? 'Hide model response' : 'Show model response'; };
        b.addEventListener('click', () => set(reveal.hidden));
        cardsWrap.append(h('article', { class: 'sc-card', 'data-sc-id': it.id },
          h('p', { class: 'kicker' }, 'Question ' + it.manual_number),
          h('p', { class: 'sc-stem' }, it.stem), b, reveal));
        return set;
      });
      bodyNodes.push(
        h('p', { class: 'note' }, 'Short-recall practice from Manual v1.0. Unscored and kept on this device only.'),
        h('div', { class: 'grid2', style: 'margin-bottom:12px' },
          h('button', { type: 'button', class: 'btn secondary', onclick: () => { controls.forEach((set) => set(true)); } }, 'Show all'),
          h('button', { type: 'button', class: 'btn', onclick: () => { controls.forEach((set) => set(false)); } }, 'Hide all')),
        cardsWrap);
    }

    const nav = h('div', { class: 'nav' },
      idx > 0 ? btn('Previous module', () => studyModule(allModIds[idx - 1], 'read')) : h('span'),
      idx < allModIds.length - 1 ? btn('Next module', () => studyModule(allModIds[idx + 1], 'read'), 'primary') : h('span'));

    if (mode === 'read' && scItems.length) bodyNodes.push(btn('Practise this module', () => studyModule(modId, 'selfcheck'), 'secondary'));
    render(mode === 'selfcheck' ? 'study-selfcheck' : 'study-module',
      btn('All modules', studyHome, 'ghost back'),
            h('h1', null, modTitle),
      seg,
      ...bodyNodes,
      nav);
  }

  /* ---------- PHONE OT REFERENCE CARDS ---------- */
  function parseCardTitle(html, key) {
    const t = document.createElement('template'); t.innerHTML = html;
    const title = t.content.querySelector('.qc-title');
    return title ? title.textContent.trim() : 'Module ' + String(key).padStart(2, '0');
  }

  async function cardsHome() {
    const cards = await loadCards();
    const keys = Object.keys(cards).sort((a, b) => Number(a) - Number(b));
    render('cards-home',
      h('h1', null, 'Reference cards'),
      h('p', { class: 'muted small' }, '12 theatre reference cards, saved for offline use.'),
      h('ul', { class: 'mod-list' }, keys.map((k) => {
        const num = String(k).padStart(2, '0');
        return h('li', null, h('button', { type: 'button', class: 'card-index-btn', onclick: (e) => run(e.currentTarget, () => cardView(k)) },
          h('span', { class: 'mod-code c-' + modColor(k) }, num),
          h('span', { class: 'grow' },
            h('span', { class: 't-title' }, parseCardTitle(cards[k], k)),
            null)));
      })));
  }

  async function cardView(key) {
    const cards = await loadCards();
    const keys = Object.keys(cards).sort((a, b) => Number(a) - Number(b));
    const idx = keys.indexOf(String(key));
    if (idx < 0) { await cardsHome(); return; }
    const frame = h('div', { class: 'ot-card-frame mod-' + modColor(key) });
    // Static bundled HTML from approved cards.json (never user input)
    frame.innerHTML = cards[String(key)];
    const nav = h('div', { class: 'nav' },
      idx > 0 ? btn('Previous card', () => cardView(keys[idx - 1])) : h('span'),
      idx < keys.length - 1 ? btn('Next card', () => cardView(keys[idx + 1]), 'primary') : h('span'));

    render('card-view',
      btn('All cards', cardsHome, 'ghost back'),
      h('span', { class: 'sr-only' }, 'Card ' + (idx + 1) + ' of ' + keys.length),
      frame,
      nav);
  }

  /* ---------- staff ---------- */
  const TABS = [['mo', 'Per MO'], ['cohort', 'Cohort & CSV'], ['log', 'Logbook'], ['items', 'Items'], ['access', 'Access']];
  async function dashboard(tab, arg, useCache) {
    const tabs = TABS.filter(([id]) => id !== 'access' || me.user.role === 'admin');
    const view = await VIEWS[tab](arg, useCache);
    render('dash-' + tab, h('h1', { class: 'sr-only' }, 'Maieutix dashboard'),
      h('nav', { class: 'tabs', 'aria-label': 'Dashboard sections' }, tabs.map(([id, label]) =>
        h('button', { type: 'button', class: 'tab' + (id === tab ? ' active' : ''), 'aria-current': id === tab ? 'page' : null, onclick: (e) => run(e.currentTarget, () => dashboard(id)) }, label))),
      me.bank.status ? h('p', { class: 'status', role: 'note' }, me.bank.status.indexOf(me.bank.version) === 0 ? 'Question bank ' : 'Question bank ' + me.bank.version + ': ', h('strong', null, me.bank.status)) : null,
      view);
  }
  const bar = (v, cls, label) => h('div', { class: 'bar ' + (cls || ''), role: 'img', 'aria-label': label || v + '%' }, h('span', { style: 'width:' + Math.min(100, v) + '%' }));
  const scoreTag = (s) => (s.short
    ? h('span', null, h('span', { class: 'score excluded' }, s.percent + '%', h('small', null, ' excluded')), h('span', { class: 'sub flagtext' }, s.short))
    : h('span', { class: 'score ' + (s.pass ? 'pass' : 'fail') }, s.percent + '%', h('small', null, s.pass ? ' pass' : ' fail')));
  const short = (id) => (id === 'pre' ? 'Pre' : id === 'post' ? 'Post' : 'D' + Number(id.slice(1)));

  const droppedNote = (list) => {
    if (!list || !list.length) return null;
    const same = list.filter((t) => t.reason.indexOf('same day') === 0); const later = list.length - same.length;
    const bits = same.map((t) => t.title + ' dropped: same day as the post-test.');
    if (later) bits.push(later + ' quiz' + (later > 1 ? 'zes' : '') + ' dropped: after the posting ends.');
    return h('p', { class: 'status small', role: 'note' }, bits.join(' '));
  };

  const VIEWS = {
    async mo(email, useCache) {
      const c = (useCache && cachedHome && cachedHome.cohort) ? cachedHome.cohort : await call('cohort');
      const { mos } = c;
      if (!mos.length) return h('p', { class: 'muted' }, 'No medical officers on the access list yet.');
      const pick = email || mos[0].email;
      const r = (useCache && cachedHome && cachedHome.report && cachedHome.report.email === pick) ? cachedHome.report : await call('report', { email: pick });
      const sel = h('select', { id: 'mo-pick', onchange: (e) => run(null, () => dashboard('mo', e.target.value)) }, mos.map((m) => h('option', { value: m.email, selected: m.email === pick }, m.name)));
      const taken = r.tests.filter((t) => t.result);
      return [
        h('label', { for: 'mo-pick' }, 'Medical officer'), sel,
        h('p', { class: 'muted small' }, r.posting ? 'Posting ' + fmtY(r.posting.start) + ' – ' + fmtY(r.posting.end) + ' · day ' + r.postingDay : 'No posting dates set'),
        droppedNote(r.dropped),
        h('section', { class: 'card' }, h('h2', null, 'Scores'),
          taken.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Test'), h('th', { scope: 'col' }, 'First'), h('th', { scope: 'col' }, 'Best'))),
            h('tbody', null, taken.map((t) => h('tr', null, h('th', { scope: 'row' }, short(t.id), h('span', { class: 'sub' }, t.result.attempts + ' attempt' + (t.result.attempts > 1 ? 's' : '')), (t.result.excluded || []).map((x) => h('span', { class: 'sub flagtext' }, '#' + x.n + ' ' + x.short + ' excluded'))),
              h('td', null, scoreTag(t.result.first)), h('td', null, scoreTag(t.result.best)))))) : h('p', { class: 'muted' }, 'No attempts yet.')),
        r.posting ? h('details', { class: 'card' }, h('summary', null, 'Schedule' + (r.dropped.length ? ' · ' + r.dropped.length + ' quiz' + (r.dropped.length > 1 ? 'zes' : '') + ' dropped' : '')),
          h('ul', { class: 'list small' }, r.schedule.concat(r.dropped).sort((x, y) => x.day - y.day || (y.reason ? 1 : 0) - (x.reason ? 1 : 0)).map((t) => t.reason
            ? h('li', null, h('span', { class: 'dropped' }, t.title), h('span', { class: 'flag' }, 'Dropped: ' + t.reason))
            : h('li', { class: 'test-row' }, h('span', null, t.title), h('span', { class: 'muted' }, (t.unlocked ? 'Opened ' : 'Opens ') + fmt(t.unlockDate)))))) : null,
        Object.keys(r.topics).sort().map((topic) => h('section', { class: 'card' }, h('h3', null, topic),
          h('p', { class: 'legend small' }, h('i', { class: 'k1' }), 'First ', h('i', { class: 'k2' }), 'Best'),
          r.topics[topic].map((p) => h('div', { class: 'trend' }, h('span', { class: 'tl' }, short(p.testId)),
            h('div', { class: 'bars' }, bar(p.first.percent, 'f', 'First ' + p.first.percent + '%'), bar(p.best.percent, 'b', 'Best ' + p.best.percent + '%')),
            h('span', { class: 'tv' }, p.first.percent + ' / ' + p.best.percent + '%'))))),
        r.attempts.length ? h('details', { class: 'card' }, h('summary', null, 'All attempts (' + r.attempts.length + ')'),
          h('ul', { class: 'list' }, r.attempts.map((a) => h('li', { class: 'test-row' }, h('span', null, short(a.testId) + ' #' + a.n + ' · ' + a.correct + '/' + a.total), scoreTag(a))))) : null,
      ];
    },
    async cohort() {
      const c = await call('cohort');
      const kinds = [['summary', 'First & best'], ['topics', 'By topic'], ['attempts', 'All attempts'], ['logbook', 'Logbook']];
      const exp = async (kind) => {
        const r = await call('csv', { kind });
        const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
        const a = h('a', { href: url, download: r.filename }); document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Exported ' + r.filename);
      };
      return [
        h('section', { class: 'card' }, h('h2', null, 'Export CSV'), h('div', { class: 'grid2' }, kinds.map(([k, l]) => btn(l, () => exp(k), 'secondary')))),
        h('section', { class: 'card' }, h('h2', null, 'Cohort'), h('p', { class: 'muted small' }, c.mos.length + ' medical officers · pass mark 60%'),
          h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Test', 'Mean first', 'Mean best', 'Passed'].map((x) => h('th', { scope: 'col' }, x)))),
            h('tbody', null, c.tests.map((t) => h('tr', null, h('th', { scope: 'row' }, short(t.id)), h('td', null, t.meanFirst + '%'), h('td', null, t.meanBest + '%'), h('td', null, t.passBest + '/' + t.mos))))),
          h('p', { class: 'muted small' }, 'Passed counts officers whose best score reached 60%.')),
        
        h('section', { class: 'card' }, h('h2', null, 'Officers'), h('ul', { class: 'list' }, c.mos.map((m) => h('li', { class: 'test-row' },
          h('div', null, h('div', { class: 't-title' }, m.name), h('div', { class: 'small muted' }, m.testsTaken + ' tests · ' + m.attempts + ' attempts' + (m.postingDay ? ' · day ' + m.postingDay : '') + (m.shortRetakes ? ' · ' + m.shortRetakes + ' short retake' + (m.shortRetakes > 1 ? 's' : '') + ' excluded' : ''))),
          h('button', { type: 'button', class: 'btn small', onclick: (e) => run(e.currentTarget, () => dashboard('mo', m.email)) }, 'View'))))),
        h('section', { class: 'card' }, h('h2', null, 'Topics'), h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Topic', 'First', 'Best'].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', null, c.topics.map((t) => h('tr', null, h('th', { scope: 'row' }, t.topic), h('td', null, t.first + '%'), h('td', null, t.best + '%')))))),
      ];
    },
    async log() {
      const r = await call('logbookProgress');
      return [h('h2', null, 'Logbook progress'), r.mos.map((m) => h('section', { class: 'card' }, h('h3', null, m.name),
        Object.entries(m.counts).map(([k, v]) => h('div', { class: 'lp' }, h('div', { class: 'lp-top' }, h('span', null, C.LOG_LABELS[k]), h('strong', null, v.count + ' / ' + v.target + (v.met ? ' ✓' : ''))),
          bar((v.count / v.target) * 100, v.met ? 'b' : 'f', C.LOG_LABELS[k] + ': ' + v.count + ' of ' + v.target))),
        m.duplicates ? h('p', { class: 'status small', role: 'note' }, h('strong', null, m.duplicates + ' possible duplicate' + (m.duplicates > 1 ? 's' : '')), ' for review. Repeats are still counted.') : null,
        m.entries.length ? h('details', null, h('summary', null, 'Entries'), h('ul', { class: 'list small' }, m.entries.map((e) => h('li', null, fmt(e.date) + ' · ' + C.LOG_LABELS[e.role] + ' · ' + e.supervisor, e.possibleDuplicate ? h('span', { class: 'flag' }, 'possible duplicate') : null)))) : null))];
    },
    async items(id) {
      if (id) {
        const r = await call('item', { id }); const it = r.item; const c = it.citation;
        const page = /^\d/.test(String(c.page)) ? 'p. ' + c.page : String(c.page);
        return [btn('← All items', () => dashboard('items'), 'ghost back'), h('section', { class: 'card' },
          h('p', { class: 'kicker' }, it.id + ' · ' + it.topic + (it.form ? ' · old label ' + it.form : '')), h('h2', null, it.stem),
          h('ol', { class: 'olist' }, it.options.map((o, k) => h('li', { class: k === it.key ? 'correct' : null }, o, k === it.key ? ' (correct)' : ''))),
          it.conflictsWith ? h('p', { class: 'muted small' }, 'Conflicts with: ' + it.conflictsWith.join(', ')) : null,
          h('h3', null, 'Teaching'), h('p', null, it.teaching),
          h('h3', null, 'Rationale'), h('p', null, it.rationale),
          h('h3', null, 'Source'), h('p', null, c.doc + ' · ' + (c.chapter && c.chapter !== c.section ? c.chapter + ' · ' : '') + c.section + ' · ' + page + (c.bookPage != null ? ' (book p. ' + c.bookPage + ')' : '')),
          h('p', { class: 'excerpt' }, c.excerpt),
          h('p', { class: 'muted small' }, 'Correct ' + r.correct + ' of ' + r.seen + ' times.'))];
      }
      const r = await call('listItems');
      return [h('h2', null, 'Question items'), h('p', { class: 'muted small' }, 'Bank ' + me.bank.version + ' · ' + r.items.length + ' items'),
        h('ul', { class: 'list card' }, r.items.map((it) => h('li', null, h('button', { type: 'button', class: 'item-link', onclick: (e) => run(e.currentTarget, () => dashboard('items', it.id)) }, it.stem, h('span', { class: 'sub' }, it.id + ' · ' + it.topic + (it.form ? ' · old label ' + it.form : '') + (it.conflictsWith ? ' · conflicts with ' + it.conflictsWith.join(', ') : ''))))))];
    },
    async access(editEmail) {
      const { users, pending = [] } = await call('listUsers');
      const { sessions } = await call('openSessions');
      const req = editEmail && editEmail.grantRole ? pending.find((r) => r.email === editEmail.email) : null;
      const ed = req ? Object.assign({}, req, { role: editEmail.grantRole }) : users.find((u) => u.email === editEmail) || null;
      const f = {
        email: h('input', { type: 'email', id: 'uem', value: ed ? ed.email : '', readonly: !!ed, required: true, autocomplete: 'off' }),
        name: h('input', { type: 'text', id: 'unm', value: ed ? ed.name : '', required: true, maxlength: 60, autocomplete: 'off' }),
        role: h('select', { id: 'url', disabled: !!(ed && ed.owner) }, ['mo', 'supervisor', 'admin'].map((r) => h('option', { value: r, selected: (ed ? ed.role : 'mo') === r }, C.roleLabel(r)))),
        start: h('input', { type: 'date', id: 'ust', value: ed && ed.posting ? ed.posting.start : '' }),
        end: h('input', { type: 'date', id: 'uen', value: ed && ed.posting ? ed.posting.end : '' }),
      };
      const dates = h('fieldset', { class: 'dates' }, h('legend', null, 'Posting dates'), h('label', { for: 'ust' }, 'Start'), f.start, h('label', { for: 'uen' }, 'End'), f.end);
      const syncDates = () => { dates.hidden = f.role.value !== 'mo'; }; f.role.addEventListener('change', syncDates); syncDates();
      const form = h('form', { class: 'card form', onsubmit: (e) => { e.preventDefault(); run(form.querySelector('[type=submit]'), async () => {
        const email = f.email.value.trim().toLowerCase();
        const isMO = f.role.value === 'mo';
        if (isMO && (f.start.value || f.end.value)) { const err = C.checkDates(f.start.value, f.end.value); if (err) throw new Error(err); }
        if (f.role.value === 'admin' && (!ed || req || ed.role !== 'admin') && !confirm('Make ' + email + ' an Administrator? Administrators can manage access for everyone except the owner.')) return;
        if (ed && !req && ed.role === 'admin' && f.role.value !== 'admin' && !confirm('Revoke Administrator from ' + email + '?')) return;
        await call(req ? 'assignRequest' : 'upsertUser', { email, name: f.name.value.trim(), role: f.role.value });
        if (isMO && f.start.value) await call('setPosting', { email, start: f.start.value, end: f.end.value });
        await dashboard('access'); toast('Saved ' + email);
      }); } },
        h('h2', null, req ? 'Approve ' + ed.name : ed ? 'Edit ' + ed.name : 'Add to access list'),
        h('label', { for: 'uem' }, 'Google account email'), f.email, h('label', { for: 'unm' }, 'Display name'), f.name, h('label', { for: 'url' }, 'Role'), f.role,
        ed && ed.owner ? h('p', { class: 'muted small' }, 'This is the owner account. It is always an Administrator and cannot be removed.') : null,
        dates, h('button', { type: 'submit', class: 'btn primary' }, req ? 'Approve access' : 'Save'),
        ed ? btn('Cancel', () => dashboard('access'), 'ghost') : null,
        ed && !req && !ed.owner && ed.email !== me.user.email ? btn('Remove access', async () => { if (!confirm('Remove ' + ed.email + ' from the access list?')) return; await call('removeUser', { email: ed.email }); await dashboard('access'); }, 'danger') : null);
      const list = h('section', { class: 'card' }, h('h2', null, 'Access list & postings'), h('ul', { class: 'list' }, users.map((u) => h('li', { class: 'test-row' },
        h('div', { class: 'grow' }, h('div', { class: 't-title' }, u.name + ' ', h('span', { class: 'pill' }, u.owner ? C.roleLabel(u.role) + ' · owner' : C.roleLabel(u.role))), h('div', { class: 'small muted wrap' }, u.email),
          u.role === 'mo' ? h('div', { class: 'small' }, u.posting ? fmtY(u.posting.start) + ' – ' + fmtY(u.posting.end) : 'No posting set') : null,
          (u.dropped || []).filter((t) => t.reason.indexOf('same day') === 0).map((t) => h('div', { class: 'small flagtext' }, t.title + ' dropped (post-test day)'))),
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Edit ' + u.name, onclick: (e) => run(e.currentTarget, () => dashboard('access', u.email)) }, 'Edit')))));
      const open = h('section', { class: 'card' }, h('h2', null, 'Open test sessions'),
        sessions.length ? h('ul', { class: 'list' }, sessions.map((x) => h('li', { class: 'test-row' },
          h('div', { class: 'grow' }, h('div', { class: 't-title wrap' }, x.email), h('div', { class: 'small muted' }, x.testId + ' #' + x.n + ' · ' + x.items + '/' + x.planned + ' items', x.stuck ? h('span', { class: 'flag' }, 'stuck') : null)),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Close session ' + x.email + ' ' + x.testId, onclick: (e) => run(e.currentTarget, async () => {
            if (!confirm('Close this open session? The MO will start that test again.')) return;
            await call('closeSession', { id: x.id }); await dashboard('access'); toast('Session closed');
          }) }, 'Close')))) : h('p', { class: 'muted small' }, 'No open sessions.'));
      const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }) + ' MYT';
      const queue = h('section', { class: 'card' }, h('h2', null, 'Pending requests (' + pending.length + ')'),
        pending.length ? h('ul', { class: 'list' }, pending.map((r) => h('li', { class: 'req-row' },
          h('div', { class: 't-title' }, r.name), h('div', { class: 'small muted wrap' }, r.email),
          h('div', { class: 'small muted' }, 'Requested ' + when(r.requested_at)),
          r.note ? h('p', { class: 'small wrap' }, r.note) : null,
          h('div', { class: 'req-actions' },
            ['mo', 'supervisor', 'admin'].map((role) => h('button', { type: 'button', class: 'btn small', 'aria-label': 'Approve ' + r.name + ' as ' + C.roleLabel(role),
              onclick: (e) => run(e.currentTarget, () => dashboard('access', { email: r.email, grantRole: role })) }, C.roleLabel(role))),
            h('button', { type: 'button', class: 'btn small danger', 'aria-label': 'Reject ' + r.name, onclick: (e) => run(e.currentTarget, async () => {
              if (!confirm('Reject the request from ' + r.email + '?')) return;
              await call('rejectRequest', { email: r.email }); await dashboard('access'); toast('Request rejected');
            }) }, 'Reject'))))) : h('p', { class: 'muted small' }, 'No pending requests.'));
      return ed ? [form, queue, list, open] : [queue, list, form, open];
    },
  };

  async function verifyInBackground() {
    if (!client || !client.hasSavedSession || !client.hasSavedSession()) return;
    if (me && me.user && me.user.role === 'mo') await flushQueue();
    try {
      const bootRes = await call('bootstrap', { createSession: false, includeOfflinePack: true });
      me = bootRes.me;
      cachedHome = {
        moHome: bootRes.moHome || null,
        moHomeError: bootRes.moHomeError || null,
        cohort: bootRes.cohort || null,
        report: bootRes.report || null,
      };
      syncState.status = 'synced';
      syncState.offline = false;
      await persistSnapshot();
      if (bootRes.offlinePack) await mergeOfflinePack(bootRes.offlinePack);
      banners(me.bank); setWho();
      const cur = app.dataset.screen;
      if (cur === 'mo-home' || cur === 'dash-mo') await home(true);
      else updateSyncBar();
    } catch (e) {
      if (e.code === 'unauthenticated' || e.code === 'not_allowed' || e.code === 'pending') {
        await signOut(e.code === 'unauthenticated' ? 'Your session ended. Please sign in again.' : e.message);
        return;
      }
      syncState.status = 'offline';
      syncState.offline = true;
      updateSyncBar();
    }
  }

  async function restoreSession() {
    const tok = client.getSessionToken ? client.getSessionToken() : null;
    const snap = client.offline ? await client.offline.getSnapshot() : null;
    if (snap && tok && snap.sessionToken === tok && snap.me && snap.me.user) {
      me = snap.me;
      cachedHome = {
        moHome: snap.moHome || null,
        moHomeError: snap.moHomeError || null,
        cohort: snap.cohort || null,
        report: snap.report || null,
      };
      const queued = client.offline ? await client.offline.listQueue() : [];
      syncState = { status: 'checking', pending: queued.length, offline: false };
      banners(me.bank); setWho();
      try { await home(true); } catch (e) { render('error', h('h1', null, 'Something went wrong')); showError(e); }
      verifyInBackground();
      return;
    }
    let bootRes;
    try {
      bootRes = await call('bootstrap', { createSession: false, includeOfflinePack: true });
    } catch (e) {
      me = null;
      if (e.code === 'network' || e.code === 'busy' || e.code === 'internal' || e.code === 'bank_mismatch') {
        render('error', h('h1', null, 'Could not connect'),
          h('p', { class: 'lede' }, e.message),
          btn('Try again', restoreSession, 'primary'),
          h('section', { class: 'card offline-card' }, h('h2', null, 'Use offline content'),
            h('p', { class: 'muted' }, 'Read the manual and reference cards saved on this device.'),
            btn('Open reference cards', async () => { me = { user: { name: 'Offline', role: 'mo' }, offline: true }; await cardsHome(); }, 'secondary'),
            btn('Open manual', async () => { me = { user: { name: 'Offline', role: 'mo' }, offline: true }; await studyHome(); })),
          btn('Sign out', () => signOut(), 'ghost center'));
        return;
      }
      if (client.setSession) client.setSession(null);
      if (client.offline) await client.offline.clearAll();
      signIn(e.code === 'unauthenticated' ? 'Your session ended. Please sign in again.' : e.message);
      return;
    }
    me = bootRes.me;
    cachedHome = {
      moHome: bootRes.moHome || null,
      moHomeError: bootRes.moHomeError || null,
      cohort: bootRes.cohort || null,
      report: bootRes.report || null,
    };
    syncState = { status: 'synced', pending: 0, offline: false };
    await persistSnapshot();
    if (bootRes.offlinePack) await mergeOfflinePack(bootRes.offlinePack);
    banners(me.bank); setWho();
    try { await home(true); } catch (e) { render('error', h('h1', null, 'Something went wrong')); showError(e); }
  }

  function showUpdateBanner(registration) {
    if (document.getElementById('update-banner')) return;
    const b = h('button', {
      id: 'update-banner',
      class: 'update-banner',
      type: 'button',
      onclick: () => {
        if (app.dataset.screen === 'test' && !window.confirm('Leave this test to reload with the latest update?')) return;
        window.dispatchEvent(new Event('maieutix-update'));
        if (registration.waiting) registration.waiting.postMessage('skip-waiting');
      },
    }, 'A new version of Maieutix is ready. Tap to update.');
    /* Own container: banners() clears #banners whenever bank info is refreshed. */
    let host = document.getElementById('updates');
    if (!host) {
      host = h('div', { id: 'updates' });
      const bannersEl = document.getElementById('banners');
      if (bannersEl && bannersEl.after) bannersEl.after(host);
      else if (document.body) document.body.prepend(host);
    }
    host.append(b);
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('load', () => {
      if (!cfg || cfg.mode === 'unconfigured') return;
      navigator.serviceWorker.register('sw.js').then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(reg);
          });
        });
      }).catch(() => {});
      let reloadOnChange = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!reloadOnChange) return;
        reloadOnChange = false;
        window.location.reload();
      });
      window.addEventListener('maieutix-update', () => { reloadOnChange = true; });
    });
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('online', () => {
      syncState.offline = false;
      if (me && me.user && me.user.role === 'mo') flushQueue();
    });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && me && me.user && me.user.role === 'mo') flushQueue();
    });
  }

  (async function boot() {
    try {
      client = await window.CSClient.createClient(cfg);
      banners(client.demoInfo);
      if (!client.hasSavedSession || !client.hasSavedSession()) signIn();
      else await restoreSession();
    } catch (e) { render('error', h('h1', null, 'Could not start')); showError(e); }
  })();
})();
