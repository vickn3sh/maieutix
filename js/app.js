(function () {
  'use strict';
  const C = window.CSClient; const cfg = window.CS_CONFIG;
  const app = document.getElementById('app');
  let client; let me = null;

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
  function render(screen, ...kids) {
    toast(''); clearTimeout(toast.t); app.dataset.screen = screen; app.replaceChildren(...kids.flat(Infinity).filter(Boolean)); window.scrollTo(0, 0); app.focus({ preventScroll: true });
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
  async function signOut(msg) { client.setToken(null); me = null; setWho(); if (client.refresh) { try { await client.refresh(); } catch (e) { /* keep */ } } signIn(msg); }
  const fmt = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtY = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  async function call(action, params) { return client.call(action, params); }

  /* ---------- sign in ---------- */
  function signIn(msg) {
    const intro = [h('h1', { class: 'lockup' }, h('img', { src: 'icons/icon.svg', alt: '', width: 48, height: 48 }), 'Maieutix'), h('p', { class: 'lede' }, 'Knowledge checks and case logbook for medical officers on the caesarean section OT posting.')];
    const err = msg ? h('div', { class: 'error', role: 'alert' }, msg) : null;
    if (client.mode === 'mock' && C.isLocalHost(location.hostname)) {
      const users = client.demoInfo.users;
      const sel = h('select', { id: 'mock-user' }, users.map((u) => h('option', { value: u.email }, u.name + ' (' + C.roleLabel(u.role) + ')')), (client.demoInfo.outsider ? h('option', { value: client.demoInfo.outsider }, 'Someone not on the list') : null));
      render('signin', intro, err, h('section', { class: 'card mock-card' },
        h('p', { class: 'tag' }, 'LOCAL MOCK sign-in'),
        h('p', { class: 'muted' }, 'The deployed app uses Google sign-in. This picker only exists on the local demo.'),
        h('label', { for: 'mock-user' }, 'Demo account'), sel,
        btn('Sign in (LOCAL MOCK)', () => completeSignIn('mock:' + sel.value), 'primary'),
        btn('Reset demo data', async () => { client.reset(); location.reload(); }, 'ghost')));
    } else if (client.mode === 'live') {
      const slot = h('div', { class: 'gsi' });
      render('signin', intro, err, h('section', { class: 'card' }, h('h2', null, 'Sign in'), h('p', { class: 'muted' }, 'Use the Google account your supervisor added to the access list, or sign in to request access.'), slot));
      const init = () => { window.google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: (r) => completeSignIn(r.credential), auto_select: false }); window.google.accounts.id.renderButton(slot, { theme: 'outline', size: 'large', text: 'signin_with', width: 280 }); };
      if (window.google && window.google.accounts) init(); else client.loadScript('https://accounts.google.com/gsi/client').then(init).catch(showError);
    } else {
      render('signin', intro, h('div', { class: 'error', role: 'alert' }, 'This app is not configured yet. Set the Google client ID and API URL in js/config.js.'));
    }
  }
  async function completeSignIn(token) {
    client.setToken(token);
    try { me = await call('me'); } catch (e) {
      me = null;
      if (e.code === 'not_allowed' || e.code === 'pending') {
        try { accessScreen(await call('accessStatus'), token); return; }
        catch (e2) { if (e2.code !== 'not_allowed' && e2.code !== 'unknown_action') e = e2; }
      }
      client.setToken(null); signIn(e.message); return;
    }
    banners(me.bank); setWho();
    try { await home(); } catch (e) { render('error', h('h1', null, 'Something went wrong')); showError(e); }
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
  function home() { return me.user.role === 'mo' ? moHome() : dashboard('mo'); }

  /* ---------- MO ---------- */
  async function moHome() {
    const d = await call('moHome');
    const before = d.postingDay < 1; const after = d.postingDay > d.postingLength;
    const dayText = before ? 'Your posting starts ' + fmtY(d.start) : after ? 'Your posting has ended' : 'Day ' + d.postingDay + ' of ' + d.postingLength;
    const open = d.tests.filter((t) => t.unlocked); const next = d.tests.find((t) => !t.unlocked);
    const row = (t) => h('li', { class: 'test-row' },
      h('div', null, h('div', { class: 't-title' }, t.title), h('div', { class: 'muted small' }, t.submitted ? 'Submitted' : 'Available now')),
      btn(t.submitted ? 'Retake' : 'Start', () => startTest(t.id), t.submitted ? 'small' : 'primary small'));
    const pending = open.filter((t) => !t.submitted); const done = open.filter((t) => t.submitted).reverse();
    render('mo-home',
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
  }

  async function startTest(testId) {
    const s = await call('startTest', { testId });
    const done = {}; let pending = null; const mine = {}; startTest.current = mine;
    const total = s.items.length;
    s.items.forEach((it) => { if (it.feedback) done[it.id] = it.feedback; });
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

  /* ---------- staff ---------- */
  const TABS = [['mo', 'Per MO'], ['cohort', 'Cohort & CSV'], ['log', 'Logbook'], ['items', 'Items'], ['access', 'Access']];
  async function dashboard(tab, arg) {
    const tabs = TABS.filter(([id]) => id !== 'access' || me.user.role === 'admin');
    const view = await VIEWS[tab](arg);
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
    async mo(email) {
      const { mos } = await call('cohort');
      if (!mos.length) return h('p', { class: 'muted' }, 'No medical officers on the access list yet.');
      const pick = email || mos[0].email;
      const r = await call('report', { email: pick });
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

  (async function boot() {
    try {
      client = await window.CSClient.createClient(cfg);
      banners(client.demoInfo);
      signIn();
    } catch (e) { render('error', h('h1', null, 'Could not start')); showError(e); }
    if ('serviceWorker' in navigator && client && client.mode !== 'unconfigured') navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
})();
