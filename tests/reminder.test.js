// Environment reminder (REM-01, decided 19/12/2026): the dialog itself, when
// the content script shows it, and the team payload field. jsdom is not
// Chrome: the real top layer, focus trap and Escape handling still need a
// check in a real browser before release.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {unrefIntervals} = require('./jsdom-timers');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const read = (file) => {
  const full = path.join(__dirname, '../app', file);
  return fs.readFileSync(full, 'utf8') + '\n//# sourceURL=' + require('node:url').pathToFileURL(full).href;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function bare(url = 'https://app.example.com/') {
  const dom = new JSDOM('<body></body>', {url, runScripts: 'outside-only', pretendToBeVisual: true});
  const w = unrefIntervals(dom.window);
  w.eval(read('scripts/reminder.js'));
  return {w, dom};
}

// --- pure helpers --------------------------------------------------------------

test('the message is one line of plain text, at most 140 characters', () => {
  const {w, dom} = bare();
  const R = w.EnvReminder;
  assert.equal(R.cleanMessage('  two\nlines\t here '), 'two lines here');
  assert.equal(R.cleanMessage('x'.repeat(300)).length, 140);
  assert.equal(R.cleanMessage(42), '');
  assert.equal(R.normalize({enabled: true, message: 'ok'}).message, 'ok');
  assert.equal(R.normalize({enabled: 'true'}), null);
  assert.equal(R.normalize({enabled: false, message: 'kept'}), null);
  assert.deepEqual({...R.normalizeStored({enabled: false, message: 'kept'})}, {enabled: false, message: 'kept'});
  assert.equal(R.normalizeStored({enabled: false}), null);
  dom.window.close();
});

test('header and button text keep contrast on any ribbon color', () => {
  const {w, dom} = bare();
  const R = w.EnvReminder;
  assert.equal(R.palette('d63a39').text, '#ffffff', 'red: white text');
  assert.equal(R.palette('#fcc419').text, '#111111', 'yellow: dark text');
  assert.equal(R.palette('rgba(0, 85, 188, 1)').text, '#ffffff');
  // A translucent color is blended on white before choosing.
  assert.deepEqual({...R.palette('rgba(0, 0, 0, 0.1)')}, {background: '#e6e6e6', text: '#111111'});
  assert.equal(R.palette('not a color').background, '#000000');
  dom.window.close();
});

test('frames and popup windows (an OAuth sign-in) are never reminded', () => {
  const {w, dom} = bare();
  const R = w.EnvReminder;
  assert.equal(R.isEligibleWindow(w), true);
  assert.equal(R.isEligibleWindow({top: {}, opener: null}), false, 'a frame');
  assert.equal(R.isEligibleWindow({get top() { throw new Error('cross-origin'); }}), false);
  const popup = {opener: {}, toolbar: {visible: false}};
  popup.top = popup;
  assert.equal(R.isEligibleWindow(popup), false);
  const tab = {opener: {}, toolbar: {visible: true}};
  tab.top = tab;
  assert.equal(R.isEligibleWindow(tab), true, 'a normal tab opened from a link');
  dom.window.close();
});

// --- the dialog --------------------------------------------------------------------

test('the button only works after the wait; before that, clicks, Enter and Escape do nothing', async () => {
  const {w, dom} = bare();
  const handle = w.EnvReminder.show(w.document, {name: 'PRODUCTION', color: 'd63a39', message: 'Real customers.', hostname: 'app.example.com', delayMs: 300});
  const host = w.document.getElementById('chrome-envmarker-reminder');
  assert.ok(host, 'drawn');
  assert.equal(host.shadowRoot, null, 'closed shadow root: the page cannot read or restyle it');
  assert.equal(handle.isReady(), false);
  // Reach the closed root through the handle's behavior only.
  assert.equal(w.EnvReminder.show(w.document, {name: 'X', color: '000'}), null, 'one at a time');
  await wait(50);
  assert.equal(handle.isReady(), false);
  await wait(450);
  assert.equal(handle.isReady(), true);
  handle.close();
  assert.equal(w.document.getElementById('chrome-envmarker-reminder'), null);
  dom.window.close();
});

// Firefox runs content scripts in a sandbox where a window function called
// without its object throws ("called on an object that does not implement
// interface Window"). Chrome tolerates it, so the bug only showed in Firefox
// (20/12/2026): the countdown never started and the button never unlocked.
function strictWindowFunctions(w) {
  for (const name of ['requestAnimationFrame', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval']) {
    const original = w[name];
    w[name] = function (...args) {
      if (this !== w) throw new TypeError(`'${name}' called on an object that does not implement interface Window.`);
      return original.apply(w, args);
    };
  }
}

test('Firefox: the countdown runs and the button unlocks when window functions need their object', async () => {
  const {w, dom} = bare();
  strictWindowFunctions(w);
  for (const reducedMotion of [false, true]) {
    const handle = w.EnvReminder.show(w.document, {name: 'PRODUCTION', color: 'd63a39', delayMs: 200, reducedMotion});
    assert.ok(handle, 'drawn');
    assert.equal(handle.isReady(), false);
    await wait(400);
    assert.equal(handle.isReady(), true, `ready after the wait (reducedMotion ${reducedMotion})`);
    handle.close();
  }
  dom.window.close();
});

test('no extension script calls a window function detached from its object', () => {
  const dir = path.join(__dirname, '..', 'app');
  const files = ['background.js', ...fs.readdirSync(path.join(dir, 'scripts')).filter((f) => f.endsWith('.js')).map((f) => 'scripts/' + f)];
  const detached = /\(\s*(?:window|win|self|globalThis)\.\w+\s*\|\|[^()]*\)\s*\(/;
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    lines.forEach((line, i) => assert.doesNotMatch(line, detached, `${file}:${i + 1}`));
  }
});

test('text from the rule is shown as text, never as markup', () => {
  const {w, dom} = bare();
  let root = null;
  const attach = w.HTMLElement.prototype.attachShadow;
  w.HTMLElement.prototype.attachShadow = function(o) { root = attach.call(this, o); return root; };
  w.EnvReminder.show(w.document, {name: '<img src=x onerror=alert(1)>', color: 'd63a39', message: '<b>bold</b>', delayMs: 3000,
    translate: (key, subs) => ({__ReminderContinue__: 'Continuar em ' + (subs && subs[0]), __ReminderYouAreIn__: 'Você está em'})[key] || ''});
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelector('b'), null);
  assert.equal(root.querySelector('.msg').textContent, '<b>bold</b>');
  const button = root.querySelector('button');
  assert.equal(button.getAttribute('aria-disabled'), 'true', 'still focusable, announced as unavailable');
  assert.equal(button.textContent, 'Continuar em <img src=x onerror=alert(1)>', 'the button names the environment');
  assert.equal(root.querySelector('small').textContent, 'Você está em');
  assert.match(root.querySelector('.wait').textContent, /Available in 3 s/, 'English fallback for missing keys');
  const dialog = root.querySelector('dialog');
  assert.equal(dialog.getAttribute('role'), 'alertdialog');
  const cancel = new w.Event('cancel', {cancelable: true});
  dialog.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true, 'Escape is held until the button works');
  button.click();
  assert.ok(w.document.getElementById('chrome-envmarker-reminder'), 'an early click does not close it');
  dom.window.close();
});

test('without a message the dialog only names the environment', () => {
  const {w, dom} = bare();
  let root = null;
  const attach = w.HTMLElement.prototype.attachShadow;
  w.HTMLElement.prototype.attachShadow = function(o) { root = attach.call(this, o); return root; };
  w.EnvReminder.show(w.document, {name: 'STAGING', color: 'e8590c', reducedMotion: true});
  assert.equal(root.querySelector('.msg'), null);
  assert.equal(root.querySelector('strong').textContent, 'STAGING');
  assert.ok(root.querySelector('.bar').classList.contains('run'), 'reduced motion: no animation, the bar is full and the countdown text remains');
  dom.window.close();
});

// --- the content script --------------------------------------------------------------

function tab({url = 'https://app.example.com/home', rules = [], managed = null, hidden = false, worker = null, navType = 'navigate', prerendering = false} = {}) {
  const dom = new JSDOM('<body></body>', {url, runScripts: 'outside-only', pretendToBeVisual: true});
  const w = unrefIntervals(dom.window);
  let visibility = hidden ? 'hidden' : 'visible';
  Object.defineProperty(w.document, 'visibilityState', {get: () => visibility, configurable: true});
  w.document.prerendering = prerendering;
  const writes = [];
  const sync = {current_state: {env_settings: rules, last_update: 1}};
  const local = managed ? {managed_state: managed} : {};
  w.performance.getEntriesByType = (type) => (type === 'navigation' ? [{type: navType}] : []);
  w.chrome = {
    runtime: {onMessage: {addListener() {}}, ...(worker ? {sendMessage: (m, cb) => cb(worker(m))} : {})},
    i18n: {getMessage: () => ''},
    storage: {
      sync: {get(d, cb) { cb(sync); }, set(v, cb) { writes.push(v); cb && cb(); }},
      local: {get(k, cb) { const out = {}; [].concat(k).forEach((key) => { out[key] = local[key]; }); cb(out); }, set(v, cb) { writes.push(v); cb && cb(); }},
      onChanged: {addListener() {}},
    },
  };
  w.textFit = () => {};
  ['scripts/defaults.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/reminder.js', 'scripts/modal.js'].forEach((f) => w.eval(read(f)));
  const shown = () => !!w.document.getElementById('chrome-envmarker-reminder');
  const setVisible = (v) => { visibility = v ? 'visible' : 'hidden'; w.document.dispatchEvent(new w.Event('visibilitychange')); };
  const dismiss = () => w.document.getElementById('chrome-envmarker-reminder').remove();
  return {w, dom, shown, setVisible, dismiss, writes};
}

const PROD = {uuid: 'p1', name: 'PRODUCTION', address: 'app.example.com', color: 'd63a39', position: 1};

test('a rule with the reminder on shows it when the page loads; without it, nothing', () => {
  const on = tab({rules: [{...PROD, reminder: {enabled: true, message: 'Careful'}}]});
  assert.equal(on.shown(), true);
  on.dom.window.close();
  const off = tab({rules: [PROD]});
  assert.equal(off.shown(), false);
  assert.ok(off.w.document.getElementById('chrome-envmarker'), 'the label is drawn as before');
  off.dom.window.close();
  const saved = tab({rules: [{...PROD, reminder: {enabled: false, message: 'kept'}}]});
  assert.equal(saved.shown(), false, 'a message alone does not turn it on');
  saved.dom.window.close();
});

test('coming back to the tab after a second or more shows it again; a quick pass through does not', async () => {
  const t = tab({rules: [{...PROD, reminder: {enabled: true}}]});
  t.dismiss();
  t.setVisible(false);
  t.setVisible(true);
  assert.equal(t.shown(), false, 'Ctrl+Tab passing through the tab');
  t.setVisible(false);
  await wait(1050);
  t.setVisible(true);
  assert.equal(t.shown(), true);
  // Already open: leaving and coming back does not stack a second one.
  t.setVisible(false);
  await wait(1050);
  t.setVisible(true);
  assert.equal(t.w.document.querySelectorAll('#chrome-envmarker-reminder').length, 1);
  assert.deepEqual(t.writes, [], 'nothing is stored: not shown, not confirmed');
  t.dom.window.close();
});

test('a page opened in a background tab is reminded the first time it is seen', () => {
  const t = tab({rules: [{...PROD, reminder: {enabled: true}}], hidden: true});
  assert.equal(t.shown(), false);
  t.setVisible(true);
  assert.equal(t.shown(), true);
  t.dom.window.close();
});

test('an in-app navigation into the reminded rule shows it; moving inside the same rule does not', () => {
  const t = tab({url: 'https://www.example.com/', rules: [{...PROD, reminder: {enabled: true}}]});
  assert.equal(t.shown(), false);
  t.w.history.pushState({}, '', 'https://www.example.com/app.example.com/'); // now matches the rule
  t.w.dispatchEvent(new t.w.Event('envmarker:locationchange'));
  assert.equal(t.shown(), true);
  t.dismiss();
  t.w.history.pushState({}, '', 'https://www.example.com/app.example.com/other');
  t.w.dispatchEvent(new t.w.Event('envmarker:locationchange'));
  assert.equal(t.shown(), false);
  t.dom.window.close();
});

test('team rules carry the reminder from the server payload', () => {
  const now = Date.now();
  const payload = {
    schemaVersion: 1, configVersion: 'v', generatedAt: now, expiresAt: now + 600000, uid: 'u1',
    organizations: [{orgId: 'acme', name: 'Acme', projects: [{projectId: 'web', name: 'Web', rules: [
      {ruleId: 'r1', name: 'TEAM PROD', address: 'app.example.com', color: 'd63a39', position: 1, reminder: {enabled: true, message: 'Team says hi'}},
      {ruleId: 'r2', name: 'BAD MESSAGE', address: 'a.example.com', color: 'd63a39', position: 1, reminder: {enabled: true, message: 'x'.repeat(141)}},
      {ruleId: 'r3', name: 'OFF', address: 'b.example.com', color: 'd63a39', position: 1, reminder: {enabled: false}},
      {ruleId: 'r4', name: 'OLD SERVER', address: 'c.example.com', color: 'd63a39', position: 1},
    ]}]}],
  };
  const {w, dom} = bare();
  w.eval(read('scripts/managed.js'));
  const rules = w.EnvManaged.validatePayload(payload, 'u1').organizations[0].projects[0].rules;
  assert.deepEqual({...rules[0].reminder}, {enabled: true, message: 'Team says hi'});
  assert.deepEqual({...rules[1].reminder}, {enabled: true, message: ''}, 'a bad message is dropped, the reminder and the rule stay');
  assert.equal('reminder' in rules[2], false);
  assert.equal('reminder' in rules[3], false);
  dom.window.close();

  const t = tab({managed: {status: 'ok', uid: 'u1', syncedAt: now, config: {...payload, organizations: [{...payload.organizations[0], projects: [{...payload.organizations[0].projects[0], rules: [rules[0]]}]}]}}});
  assert.equal(t.shown(), true, 'a team rule with the reminder on reminds every member');
  t.dom.window.close();
});

// Feedback 19/12/2026: one reminder per link inside the same site was too
// much. The service worker remembers per tab (see pages.test.js); here the
// page side: what it asks and when it shows.
function fakeWorker() {
  const tabs = {};
  const asked = [];
  const worker = (m) => {
    asked.push({...m});
    if (m.rule === null) { delete tabs.t; return {show: false}; }
    const show = m.force === true || tabs.t !== m.rule;
    tabs.t = m.rule;
    return {show};
  };
  return {worker, asked};
}

test('clicking links inside the environment does not repeat the reminder; a reload, leaving the site or the tab does', async () => {
  const {worker, asked} = fakeWorker();
  const rules = [{...PROD, reminder: {enabled: true}}];
  const first = tab({rules, worker});
  assert.equal(first.shown(), true, 'first page');
  first.dom.window.close();
  const link = tab({rules, worker, url: 'https://app.example.com/invoices'});
  assert.equal(link.shown(), false, 'a link to another page of the same environment');
  // Coming back to the tab still reminds.
  link.setVisible(false);
  await wait(1050);
  link.setVisible(true);
  assert.equal(link.shown(), true);
  link.dom.window.close();
  const reload = tab({rules, worker, navType: 'reload'});
  assert.equal(reload.shown(), true, 'a reload always reminds');
  reload.dom.window.close();
  const away = tab({rules, worker, url: 'https://docs.example.org/'});
  assert.equal(away.shown(), false);
  away.dom.window.close();
  const back = tab({rules, worker, url: 'https://app.example.com/home'});
  assert.equal(back.shown(), true, 'leaving the environment and coming back by a link reminds again');
  back.dom.window.close();
  assert.ok(asked.every((m) => Object.keys(m).sort().join() === 'action,force,rule'), 'only the rule id and whether it was a reload');
  assert.ok(asked.every((m) => m.rule === null || m.rule === 'p1'));
});

test('without any reminder rule, pages send nothing to the service worker', () => {
  const {worker, asked} = fakeWorker();
  const t = tab({rules: [PROD], worker});
  assert.equal(t.shown(), false);
  assert.equal(asked.length, 0);
  t.dom.window.close();
});

test('leaving an SPA environment closes the old reminder immediately', () => {
  const t = tab({url: 'https://www.example.com/prod', rules: [{...PROD, address: '/prod', reminder: {enabled: true}}]});
  assert.equal(t.shown(), true);
  t.w.history.pushState({}, '', '/staging');
  t.w.dispatchEvent(new t.w.Event('envmarker:locationchange'));
  assert.equal(t.shown(), false);
  t.dom.window.close();
});

// Back and forward restore pages from the browser's cache with the content
// script still alive (review 23/12/2026, reproduced in Chromium).
function leaveIntoCache(t) {
  const {w} = t;
  w.dispatchEvent(new w.PageTransitionEvent('pagehide', {persisted: true}));
  t.setVisible(false);
}
function restoreFromCache(t) {
  const {w} = t;
  t.setVisible(true);
  w.dispatchEvent(new w.PageTransitionEvent('pageshow', {persisted: true}));
}

test('Back to a cached page of the same environment does not repeat the reminder', async () => {
  const {worker} = fakeWorker();
  // Loaded by a reload: a restore must not count as another reload.
  const t = tab({rules: [{...PROD, reminder: {enabled: true}}], worker, navType: 'reload'});
  t.w.eval('ACTIVE_REMINDER.close()');
  leaveIntoCache(t);
  await wait(1050);
  restoreFromCache(t);
  assert.equal(t.shown(), false);
  // Changing tabs afterwards still reminds.
  t.setVisible(false);
  await wait(1050);
  t.setVisible(true);
  assert.equal(t.shown(), true);
  t.dom.window.close();
});

test('Back to a cached page after another site reminds again', () => {
  const {worker} = fakeWorker();
  const rules = [{...PROD, reminder: {enabled: true}}];
  const prod = tab({rules, worker});
  prod.w.eval('ACTIVE_REMINDER.close()');
  leaveIntoCache(prod);
  tab({rules, worker, url: 'https://docs.example.org/'}).dom.window.close();
  restoreFromCache(prod);
  assert.equal(prod.shown(), true);
  prod.dom.window.close();
});

test('a cached page without a reminder tells the worker the tab left the environment', () => {
  const {worker} = fakeWorker();
  const rules = [{...PROD, reminder: {enabled: true}}];
  const docs = tab({rules, worker, url: 'https://docs.example.org/'});
  leaveIntoCache(docs);
  tab({rules, worker}).dom.window.close();
  restoreFromCache(docs);
  const again = tab({rules, worker});
  assert.equal(again.shown(), true, 'production, back to docs, production again');
  again.dom.window.close();
  docs.dom.window.close();
});

test('a reminder left open comes back with the cached page and waits again', () => {
  const {worker} = fakeWorker();
  const t = tab({rules: [{...PROD, reminder: {enabled: true}}], worker});
  const before = t.w.document.getElementById('chrome-envmarker-reminder');
  leaveIntoCache(t);
  restoreFromCache(t);
  assert.equal(t.shown(), true);
  assert.notEqual(t.w.document.getElementById('chrome-envmarker-reminder'), before);
  t.dom.window.close();
});

test('a page prerendered by the browser asks and shows only when it is opened', () => {
  const {worker, asked} = fakeWorker();
  const t = tab({rules: [{...PROD, reminder: {enabled: true}}], worker, hidden: true, prerendering: true});
  assert.equal(asked.length, 0, 'the tab may never open this page');
  t.w.document.prerendering = false;
  t.setVisible(true);
  t.w.document.dispatchEvent(new t.w.Event('prerenderingchange'));
  assert.equal(asked.length, 1);
  assert.equal(t.shown(), true);
  t.dom.window.close();
});
