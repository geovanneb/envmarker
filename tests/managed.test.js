// M4 (EXT-01, S11, P7): matching limits and precedence, the managed payload
// contract, closed Shadow DOM rendering, SPA navigation and the sync state
// machine of the service worker. jsdom is not Chrome: real-browser checks
// are still required before release.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {unrefIntervals} = require('./jsdom-timers');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

// Scripts run inside JSDOM through eval; the sourceURL lets V8 coverage map
// them back to the real file (npm run test:coverage).
const read = (file) => {
  const full = path.join(__dirname, '../app', file);
  const source = fs.readFileSync(full, 'utf8');
  return file.endsWith('.js') ? source + '\n//# sourceURL=' + require('node:url').pathToFileURL(full).href : source;
};

function page(url = 'https://app.example.com/home') {
  const dom = new JSDOM('<body></body>', {url, runScripts: 'outside-only'});
  const w = unrefIntervals(dom.window);
  const sync = {current_state: {env_settings: [], last_update: 1}};
  const local = {};
  const listeners = {};
  w.chrome = {
    runtime: {onMessage: {addListener(fn) { listeners.message = fn; }}},
    storage: {
      sync: {get(d, cb) { cb(sync); }, set(v, cb) { Object.assign(sync, v); cb && cb(); }},
      local: {get(k, cb) { const out = {}; [].concat(k).forEach((key) => { out[key] = local[key]; }); cb(out); }, set(v, cb) { Object.assign(local, v); cb && cb(); }},
      onChanged: {addListener(fn) { listeners.storage = fn; }},
    },
  };
  w.textFit = () => {};
  const load = (file) => w.eval(read(file));
  load('scripts/defaults.js');
  load('scripts/matcher.js');
  load('scripts/managed.js');
  const ask = (action, parameter) => {
    let out;
    listeners.message({action, parameter}, {}, (v) => { out = v; });
    return out;
  };
  return {w, dom, sync, local, listeners, load, ask};
}

const payload = (overrides = {}) => ({
  schemaVersion: 1,
  configVersion: 'abc123',
  generatedAt: Date.now(),
  expiresAt: Date.now() + 15 * 60 * 1000,
  uid: 'u1',
  organizations: [{
    orgId: 'acme', name: 'Acme',
    projects: [{projectId: 'web', name: 'Web', rules: [
      {ruleId: 'r1', name: 'TEAM PROD', address: 'app.example.com', color: '1f7a3d', position: 2},
    ]}],
  }],
  ...overrides,
});

// --- matcher ---------------------------------------------------------------

test('regex safety: typical hostname patterns pass, catastrophic shapes are refused', () => {
  const {w, dom} = page();
  const safe = ['^app\\.example\\.com$', '^(www\\.)?example\\.com$', '^[a-z0-9-]+\\.prod\\.example\\.com$',
    '^(dev|qa)\\.example\\.com$', '\\d+\\.example\\.com', '^(?:dev|qa)\\.example\\.com$',
    '.*\\.example\\.com', '^.*-(dev|qa)\\..*$', '^app.*?\\.com$',
    // Security audit 04/12/2026: help center examples stay valid.
    '^https://(?!dev|qa|stg)[^/]*api\\.example\\.com/.+', '^https?://(www\\.)?(dev|qa)\\.example\\.com/.*$',
    '^(dev|qa|stage|uat|prod|demo|sandbox|preview)\\.example\\.com$', '/accounts/12345/', '^.*\\.example\\.com$', '^[^/]*\\.example\\.com/.*$', 'https?://(www\\.)?app\\.example\\.com/.*'];
  for (const s of safe) assert.equal(w.EnvMatcher.isSafeRegexSource(s), true, s);
  const unsafe = ['(a+)+$', '(a*)*b', '(a|aa)+', '(\\w+\\.)*x', '(.*a){20}', '(a)\\1', 'x'.repeat(501), '',
    // Security audit 25/11/2026: optional quantifiers and long quantifier chains.
    '^(.?){40}!', '^([a-z][a-z]?)+$', '(aa?)+$', '.*'.repeat(30) + '!', '.*.*.*.*!', '.?'.repeat(20) + '!',
    // A literal '{' must not hide what follows from the check.
    '^(?:q{|)(b+)+(?:}|)$', 'x{(b+)+}',
    // Security audit 04/12/2026: unrepeated alternation and optional chains.
    '(.|.)'.repeat(40) + '!', '(.|.|.)'.repeat(16) + '!', '(a|aa)'.repeat(7) + '!',
    '.*.?.?.?.?.*!', '.*(.|.)(.|.).*!', '.*(dev|qa)?.*!x?', 'a|a|a|a|a|a|a|a',
    '(?i:dev|DEV)(?i:dev|DEV)(?i:dev|DEV)(?i:dev|DEV)(?i:dev|DEV)(?i:dev|DEV)(?i:dev|DEV)',
    // Unanchored search is retried at every position: two repeats need ^.
    '.*-(dev|qa)\\..*$', '.*.*!', '.*.?.?.?!', '[^/]*[^/]*(.|.)(dev|qa)!', '(?=.*.*!)'];
  for (const s of unsafe) assert.equal(w.EnvMatcher.isSafeRegexSource(s), false, s);
  dom.window.close();
});

// Feedback 27/11/2026 (5.1): after the extension reloads, the script left in
// an open tab threw "Extension context invalidated" on every SPA navigation.
test('an orphaned page script stops quietly instead of throwing on navigation', () => {
  const {w, dom, load} = page();
  load('scripts/modal.js');
  let calls = 0;
  w.chrome.storage.sync.get = () => { calls++; throw new Error('Extension context invalidated.'); };
  assert.doesNotThrow(() => w.dispatchEvent(new w.Event('envmarker:locationchange')));
  assert.equal(calls, 1);
  // Detached: further navigations no longer touch chrome.*.
  w.dispatchEvent(new w.Event('popstate'));
  w.dispatchEvent(new w.HashChangeEvent('hashchange'));
  assert.equal(calls, 1);
  dom.window.close();
});

test('team rules: the most specific match wins across projects, ties keep server order', () => {
  const {w, dom} = page();
  const M = w.EnvMatcher;
  // Server order: project "A" (broad) before project "B" (precise).
  const managed = M.compile([
    {uuid: 'a-broad', name: 'A BROAD', address: 'example.com'},
    {uuid: 'a-regex', name: 'A REGEX', address: 'regex:^staging\\.'},
    {uuid: 'b-precise', name: 'B PRECISE', address: 'staging.example.com'},
    {uuid: 'c-same', name: 'C SAME LENGTH', address: 'staging.example.org'},
  ], 'managed');
  const local = M.compile([{uuid: 'l1', name: 'LOCAL', address: 'staging.example.com/admin'}], 'local');
  // Longer URL beats shorter, URL beats regex, team beats a longer local rule.
  assert.equal(M.findMatch(managed, local, 'https://staging.example.com/admin', 'staging.example.com').uuid, 'b-precise');
  assert.equal(M.findMatch(managed, [], 'https://www.example.com/', 'www.example.com').uuid, 'a-broad');
  // Only the regex matches: it is used.
  assert.equal(M.findMatch(managed, [], 'https://staging.other.net/', 'staging.other.net').uuid, 'a-regex');
  // Same length: the earlier rule in server order wins, every time.
  const tie = M.compile([
    {uuid: 'first', name: 'FIRST', address: 'app.example.com'},
    {uuid: 'second', name: 'SECOND', address: 'app.example.com'},
  ], 'managed');
  for (let i = 0; i < 3; i++) {
    assert.equal(M.findMatch(tie, [], 'https://app.example.com/', 'app.example.com').uuid, 'first');
  }
  dom.window.close();
});

test('managed rules win and the first managed match is used', () => {
  const {w, dom} = page();
  const M = w.EnvMatcher;
  const managed = M.compile([
    {uuid: 'm1', name: 'FIRST', address: 'example.com'},
    {uuid: 'm2', name: 'SECOND', address: 'regex:^app\\.'},
  ], 'managed');
  const local = M.compile([{uuid: 'l1', name: 'LOCAL', address: 'app.example.com'}], 'local');
  assert.equal(M.findMatch(managed, local, 'https://app.example.com/', 'app.example.com').uuid, 'm1');
  assert.equal(M.findMatch([], local, 'https://app.example.com/', 'app.example.com').uuid, 'l1');
  dom.window.close();
});

test('local rules keep the v1.2.1 precedence (first URL rule, else first regex)', () => {
  const {w, dom} = page();
  const M = w.EnvMatcher;
  const local = M.compile([
    {uuid: 'r1', address: 'regex:example'},
    {uuid: 's1', address: 'example'},
    {uuid: 'r2', address: 'regex:^app'},
    {uuid: 's2', address: 'app'},
  ], 'local');
  assert.equal(M.findMatch([], local, 'https://app.example.com', 'app.example.com').uuid, 's1');
  const onlyRegex = M.compile([{uuid: 'r1', address: 'regex:example'}, {uuid: 'r2', address: 'regex:^app'}], 'local');
  assert.equal(M.findMatch([], onlyRegex, 'https://app.example.com', 'app.example.com').uuid, 'r1');
  dom.window.close();
});

test('without an account, local regex rules work as before (the slow-regex guard is for team rules)', () => {
  const {w, dom} = page();
  const M = w.EnvMatcher;
  const own = {uuid: 'mine', address: 'regex:^(dev|qa)+\\.example\\.com$'};
  assert.equal(M.compile([own], 'local').length, 1);
  assert.equal(M.compile([own], 'managed').length, 0);
  assert.equal(M.findMatch([], M.compile([own], 'local'), 'https://dev.example.com/', 'dev.example.com').uuid, 'mine');
  dom.window.close();
});

test('regex is tested against the hostname only, substrings against the full URL', () => {
  const {w, dom} = page();
  const M = w.EnvMatcher;
  const rules = M.compile([{uuid: 'r', address: 'regex:^app\\.example\\.com$'}], 'local');
  assert.equal(M.findMatch([], rules, 'https://app.example.com:8443/x', 'app.example.com').uuid, 'r');
  assert.equal(M.findMatch([], rules, 'https://evil.com/?app.example.com', 'evil.com'), null);
  dom.window.close();
});

// --- payload contract -------------------------------------------------------

test('payload: unknown schema and another account are refused, bad rules dropped', () => {
  const {w, dom} = page();
  const V = w.EnvManaged.validatePayload;
  assert.throws(() => V(payload({schemaVersion: 2}), 'u1'), (e) => e.code === 'unsupported_schema');
  assert.throws(() => V(payload(), 'someone-else'), (e) => e.code === 'wrong_account');
  assert.throws(() => V({...payload(), organizations: null}, 'u1'), (e) => e.code === 'invalid_payload');
  const mixed = payload();
  mixed.organizations[0].projects[0].rules.push(
    {ruleId: 'bad', name: 'X', address: 'a', color: 'red;display:none', position: 1},
    {ruleId: 'bad2', name: 'X'.repeat(51), address: 'a', color: '000000', position: 1});
  const valid = V(mixed, 'u1');
  assert.deepEqual(valid.organizations[0].projects[0].rules.map((r) => r.ruleId), ['r1']);
  dom.window.close();
});

// Found 25/11/2026: team rules could not use the frame, a font size or a
// see-through color, which local rules always had.
test('payload: team rules carry the same marker options as local ones', () => {
  const {w, dom} = page();
  const p = payload();
  p.organizations[0].projects[0].rules = [
    {ruleId: 'frame', name: 'F', address: 'a', color: 'D63A3980', position: 5, fontSize: null},
    {ruleId: 'font', name: 'S', address: 'b', color: '1f7a3d', position: 1, fontSize: 25},
    {ruleId: 'odd', name: 'O', address: 'c', color: '1f7a3d', position: 1, fontSize: 17},
    {ruleId: 'old', name: 'L', address: 'd', color: '1f7a3d', position: 1},
    {ruleId: 'bad', name: 'B', address: 'e', color: '1f7a3d', position: 6},
    {ruleId: 'rgba', name: 'R', address: 'f', color: 'rgba(0,0,0,1)', position: 1},
  ];
  const rules = w.EnvManaged.validatePayload(p, 'u1').organizations[0].projects[0].rules;
  assert.deepEqual(rules.map((r) => [r.ruleId, r.color, r.position, r.fontSize]), [
    ['frame', 'd63a3980', 5, null],
    ['font', '1f7a3d', 1, 25],
    ['odd', '1f7a3d', 1, null],
    ['old', '1f7a3d', 1, null],
  ]);
  dom.window.close();
});

test('a team frame with a see-through color and a team font size render like local ones', () => {
  const {w, dom, local, load} = page();
  const roots = captureShadow(w);
  const p = payload();
  p.organizations[0].projects[0].rules = [
    {ruleId: 'r1', name: 'TEAM', address: 'app.example.com', color: 'd63a3980', position: 5, fontSize: null},
  ];
  local.managed_state = {status: 'ok', uid: 'u1', config: w.EnvManaged.validatePayload(p, 'u1')};
  load('scripts/modal.js');
  assert.equal(roots[0].querySelector('.frame').style.borderColor, 'rgba(214, 58, 57, 0.5)');
  dom.window.close();
});

test('a team ribbon keeps its fixed font size', () => {
  const {w, dom, local, load} = page();
  const roots = captureShadow(w);
  const p = payload();
  p.organizations[0].projects[0].rules[0].fontSize = 30;
  local.managed_state = {status: 'ok', uid: 'u1', config: w.EnvManaged.validatePayload(p, 'u1')};
  load('scripts/modal.js');
  assert.equal(roots[0].querySelector('.text').style.fontSize, '30px');
  dom.window.close();
});

test('the connected account e-mail is kept only when it is a plain e-mail', () => {
  const {w, dom} = page();
  const V = (account) => w.EnvManaged.validatePayload({...payload(), account}, 'u1').account.email;
  assert.equal(V({email: 'dev@acme.test'}), 'dev@acme.test');
  for (const bad of [undefined, null, {}, {email: ''}, {email: 'no-at-sign'}, {email: 'a@b\u0000c'}, {email: 'x'.repeat(250) + '@a.io'}, {email: 42}]) {
    assert.equal(V(bad), null, JSON.stringify(bad));
  }
  dom.window.close();
});

// Decided 26/11/2026: when the server cannot be reached, the last team rules
// keep showing for 7 days (a vanished label is the mistake the product
// prevents). Any answer from the server still revokes at once (see sync tests).
test('last rules keep showing for 7 days without reaching the server, then stop', () => {
  const {w, dom} = page();
  const syncedAt = Date.now();
  const state = {status: 'error', reason: 'unreachable', uid: 'u1', syncedAt, config: w.EnvManaged.validatePayload(payload(), 'u1')};
  const grace = w.EnvManaged.OFFLINE_GRACE_MS;
  assert.equal(grace, 7 * 24 * 60 * 60 * 1000);
  assert.equal(w.EnvManaged.rulesFrom(state, Date.now()).length, 1);
  assert.equal(w.EnvManaged.rulesFrom(state, state.config.expiresAt + 60 * 60 * 1000).length, 1, 'an outage of an hour keeps the labels');
  assert.equal(w.EnvManaged.rulesFrom(state, syncedAt + grace - 1).length, 1);
  assert.equal(w.EnvManaged.rulesFrom(state, syncedAt + grace).length, 0);
  assert.match(w.EnvManaged.describe(state, syncedAt + grace).text, /unavailable/i);
  assert.match(w.EnvManaged.describe(state, Date.now()).text, /last sync failed/i);
  // Without a recorded sync, only the server's own expiry counts.
  const noSync = {...state, syncedAt: null};
  assert.equal(w.EnvManaged.rulesFrom(noSync, state.config.expiresAt).length, 0);
  assert.match(w.EnvManaged.describe(null, Date.now()).text, /not connected/i);
  dom.window.close();
});

// --- content script ---------------------------------------------------------

test('marker renders in a closed shadow root, as text, pinned with !important', () => {
  const {w, dom, sync, load} = page();
  sync.current_state.env_settings = [{uuid: 'l1', name: '<img src=x onerror=alert(1)>', address: 'example.com', color: 'ff0000', position: 3}];
  load('scripts/modal.js');
  const host = w.document.getElementById('chrome-envmarker');
  assert.ok(host);
  assert.equal(host.shadowRoot, null, 'shadow root must be closed');
  assert.equal(w.document.querySelector('img'), null);
  assert.equal(host.style.getPropertyPriority('position'), 'important');
  assert.equal(host.style.right, '-72px');
  assert.equal(host.style.bottom, '45px');
  dom.window.close();
});

// v1.2 styles (frame, rgba transparency, fixed font size) on the hardened
// renderer. The test opens a window into the closed root to inspect it.
function captureShadow(w) {
  const roots = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function(init) {
    const root = attach.call(this, init);
    roots.push(root);
    return root;
  };
  return roots;
}

test('v1.2 frame position draws a border around the whole page', () => {
  const {w, dom, sync, load} = page();
  const roots = captureShadow(w);
  sync.current_state.env_settings = [{uuid: 'l1', name: 'PROD', address: 'example.com', color: 'rgba(255, 0, 0, 0.5)', position: '5'}];
  load('scripts/modal.js');
  const host = w.document.getElementById('chrome-envmarker');
  assert.equal(host.style.top, '0px');
  assert.equal(host.style.bottom, '0px');
  const frame = roots[0].querySelector('.frame');
  assert.ok(frame);
  assert.equal(frame.style.borderColor, 'rgba(255, 0, 0, 0.5)');
  assert.equal(roots[0].querySelector('.ribbon'), null);
  dom.window.close();
});

test('v1.2 ribbon keeps rgba transparency and a fixed font size', () => {
  const {w, dom, sync, load} = page();
  const roots = captureShadow(w);
  sync.current_state.env_settings = [{uuid: 'l1', name: 'QA', address: 'example.com', color: 'rgba(0, 85, 188, 0.4)', fontSize: '30px', position: 2}];
  load('scripts/modal.js');
  assert.equal(roots[0].querySelector('.ribbon').style.backgroundColor, 'rgba(0, 85, 188, 0.4)');
  assert.equal(roots[0].querySelector('.text').style.fontSize, '30px');
  dom.window.close();
});

test('a color that is not a plain color never reaches the page style', () => {
  const {w, dom, sync, load} = page();
  const roots = captureShadow(w);
  sync.current_state.env_settings = [{uuid: 'l1', name: 'X', address: 'example.com', color: 'red;background:url(https://evil.test/x)', fontSize: '1px;x', position: 1}];
  load('scripts/modal.js');
  const ribbon = roots[0].querySelector('.ribbon');
  assert.equal(ribbon.style.backgroundColor, 'rgb(0, 0, 0)');
  assert.equal(ribbon.style.backgroundImage, '');
  assert.equal(roots[0].querySelector('.text').style.fontSize, '');
  dom.window.close();
});

test('managed rule wins over local, is read-only, and disappears when expired', () => {
  const {w, dom, sync, local, load, ask, listeners} = page();
  sync.current_state.env_settings = [{uuid: 'l1', name: 'LOCAL', address: 'example.com', color: 'ff0000', position: 1}];
  local.managed_state = {status: 'ok', uid: 'u1', config: w.EnvManaged.validatePayload(payload(), 'u1')};
  load('scripts/modal.js');
  assert.equal(w.CURRENT_CONFIG.name, 'TEAM PROD');
  assert.equal(w.document.getElementById('chrome-envmarker').style.left, '-72px');
  assert.equal(JSON.stringify(ask('getConfig').managed), JSON.stringify({name: 'TEAM PROD', orgName: 'Acme', projectName: 'Web'}));
  assert.equal(ask('getConfig').currentConfig, undefined);
  assert.equal(ask('setConfig', {uuid: w.CURRENT_CONFIG.uuid, name: 'HACK', address: 'x', color: '000000', position: 1}).success, false);

  local.managed_state.config.expiresAt = Date.now() - 1;
  listeners.storage({managed_state: {}}, 'local');
  assert.equal(w.CURRENT_CONFIG.name, 'LOCAL');
  dom.window.close();
});

test('SPA navigation updates the marker without duplicating it', () => {
  const {w, dom, sync, load} = page('https://app.example.com/');
  sync.current_state.env_settings = [{uuid: 'l1', name: 'ADMIN', address: '/admin', color: 'ff0000', position: 1}];
  load('scripts/modal.js');
  load('scripts/history-hook.js');
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  w.history.pushState({}, '', '/admin/users');
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  w.history.replaceState({}, '', '/admin/roles');
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  w.history.pushState({}, '', '/home');
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  dom.window.close();
});

test('hiding from the popup survives SPA navigation in the same tab', () => {
  const {w, dom, sync, load, ask} = page('https://app.example.com/a');
  sync.current_state.env_settings = [
    {uuid: 'a', name: 'A', address: '/a', color: 'ff0000', position: 1},
    {uuid: 'b', name: 'B', address: '/b', color: '00ff00', position: 1},
  ];
  load('scripts/modal.js');
  load('scripts/history-hook.js');
  ask('toggle');
  w.history.pushState({}, '', '/b');
  assert.equal(w.document.getElementById('chrome-envmarker').style.display, 'none');
  dom.window.close();
});

// Safari runs no "world": "MAIN" content script and the Firefox manifest
// does not load history-hook.js: the label only followed pushState there
// after a reload. Without the hook, the page script notices the new address.
function withTimers(w) {
  const ticks = [];
  w.setInterval = (fn) => { ticks.push(fn); return ticks.length; };
  w.clearInterval = (id) => { ticks[id - 1] = null; };
  return () => ticks.forEach((fn) => fn && fn());
}

test('without the page hook, the label follows pushState on the next check', () => {
  const {w, dom, sync, load} = page('https://app.example.com/');
  sync.current_state.env_settings = [{uuid: 'l1', name: 'ADMIN', address: '/admin', color: 'ff0000', position: 1}];
  const tick = withTimers(w);
  load('scripts/modal.js');
  w.history.pushState({}, '', '/admin/users');
  assert.equal(w.document.getElementById('chrome-envmarker'), null, 'not seen before the check');
  tick();
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  tick();
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1, 'same address: no redraw');
  w.history.pushState({}, '', '/home');
  tick();
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  dom.window.close();
});

test('with the Navigation API, pushState is seen without polling', () => {
  const {w, dom, sync, load} = page('https://app.example.com/');
  sync.current_state.env_settings = [{uuid: 'l1', name: 'ADMIN', address: '/admin', color: 'ff0000', position: 1}];
  let polls = 0;
  w.setInterval = () => { polls++; return 1; };
  w.navigation = new w.EventTarget();
  load('scripts/modal.js');
  assert.equal(polls, 0);
  w.history.pushState({}, '', '/admin');
  w.navigation.dispatchEvent(new w.Event('currententrychange'));
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  dom.window.close();
});

test('a hidden tab is not polled and catches up when shown', () => {
  const {w, dom, sync, load} = page('https://app.example.com/');
  sync.current_state.env_settings = [{uuid: 'l1', name: 'ADMIN', address: '/admin', color: 'ff0000', position: 1}];
  const tick = withTimers(w);
  let state = 'hidden';
  Object.defineProperty(w.document, 'visibilityState', {get: () => state});
  load('scripts/modal.js');
  w.history.pushState({}, '', '/admin');
  tick();
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  state = 'visible';
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  dom.window.close();
});

test('the page hook and the address check never draw the label twice', () => {
  const {w, dom, sync, load} = page('https://app.example.com/');
  sync.current_state.env_settings = [{uuid: 'l1', name: 'ADMIN', address: '/admin', color: 'ff0000', position: 1}];
  const tick = withTimers(w);
  load('scripts/modal.js');
  load('scripts/history-hook.js');
  let reads = 0;
  const get = w.chrome.storage.sync.get;
  w.chrome.storage.sync.get = (d, cb) => { reads++; get(d, cb); };
  w.history.pushState({}, '', '/admin');
  tick();
  assert.equal(reads, 1, 'the check sees the address the hook already handled');
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  dom.window.close();
});

test('an orphaned page script stops checking the address', () => {
  const {w, dom, load} = page();
  const tick = withTimers(w);
  load('scripts/modal.js');
  let calls = 0;
  w.chrome.storage.sync.get = () => { calls++; throw new Error('Extension context invalidated.'); };
  w.history.pushState({}, '', '/elsewhere');
  tick();
  assert.equal(calls, 1);
  w.history.pushState({}, '', '/again');
  tick();
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  assert.equal(calls, 1);
  dom.window.close();
});

// --- service worker sync ----------------------------------------------------

function worker() {
  const dom = new JSDOM('', {url: 'chrome-extension://id/', runScripts: 'outside-only'});
  const w = dom.window;
  const noop = {addListener() {}};
  w.chrome = {runtime: {id: 'id', onInstalled: noop, onStartup: noop, onMessage: noop},
    alarms: {onAlarm: noop, create() {}}, storage: {sync: {}, local: {get(_keys, done) { done({}); }, set(_value, done) { done(); }}}};
  // Vendored libs (Firebase) are copied at build time; the build also fills
  // the Firebase config, which is absent (null) in local builds.
  w.importScripts = (...files) => files.filter((f) => !f.includes('/libs/')).forEach((f) => w.eval(read(f)));
  w.eval(read('background.js').replaceAll('%%FIREBASE_CONFIG%%', 'null'));
  return {w, dom};
}

const respond = (status, body) => async () => ({status, ok: status >= 200 && status < 300, json: async () => body});

async function runSync(w, {session, previous, fetchImpl}) {
  let saved;
  const state = await w.syncManagedConfig({
    now: () => Date.now(),
    apiBase: 'https://api.test',
    getSession: async () => session,
    load: async () => previous,
    save: async (s) => { saved = s; },
    fetch: fetchImpl,
  });
  assert.deepEqual(saved, state);
  return state;
}

test('sync: signed out wipes team rules', async () => {
  const {w, dom} = worker();
  const state = await runSync(w, {session: null, previous: {uid: 'u1', config: payload()}});
  assert.equal(state.status, 'signed_out');
  assert.equal(state.config, null);
  dom.window.close();
});

test('sync: success stores the validated config for that account', async () => {
  const {w, dom} = worker();
  let request;
  const state = await runSync(w, {
    session: {uid: 'u1', token: 'tok'},
    fetchImpl: async (url, init) => { request = {url, init}; return respond(200, {result: payload()})(); },
  });
  assert.equal(request.url, 'https://api.test/extensionApi/config');
  assert.equal(request.init.headers.Authorization, 'Bearer tok');
  assert.equal(state.status, 'ok');
  assert.equal(state.config.organizations[0].orgId, 'acme');
  dom.window.close();
});

test('sync: revoked access (401/403) drops the cache immediately', async () => {
  const {w, dom} = worker();
  for (const status of [401, 403]) {
    const state = await runSync(w, {session: {uid: 'u1', token: 'tok'},
      previous: {uid: 'u1', config: payload(), syncedAt: 1}, fetchImpl: respond(status, {})});
    assert.equal(state.config, null);
    assert.match(state.lastError, /reconnect/i);
    assert.equal(state.reason, 'not_connected');
    assert.equal(w.EnvManaged.needsReconnect(state), false);
  }
  dom.window.close();
});

test('sync: the refusal reason says whether the web app can reconnect by itself', async () => {
  const {w, dom} = worker();
  for (const [reason, healable] of [['account_changed', true], ['expired', true], ['not_connected', false]]) {
    const state = await runSync(w, {session: {uid: 'u1', token: 'tok'},
      previous: {uid: 'u1', config: payload(), syncedAt: 1},
      fetchImpl: respond(401, {error: 'unauthenticated', reason, message: 'Server says ' + reason})});
    assert.equal(state.config, null, 'any refusal removes the rules');
    assert.equal(state.reason, reason);
    assert.equal(state.lastError, 'Server says ' + reason);
    assert.equal(w.EnvManaged.needsReconnect(state), healable, reason);
  }
  dom.window.close();
});

test('sync: the session end date follows the server renewal', async () => {
  const {w, dom} = worker();
  const renewed = [];
  const run = (expiresAt) => w.syncManagedConfig({
    now: () => Date.now(), apiBase: 'https://api.test',
    getSession: async () => ({uid: 'u1', token: 'tok', expiresAt: 100}),
    load: async () => null, save: async () => {},
    renewSession: async (session, value) => { renewed.push([session.token, value]); },
    fetch: respond(200, {result: payload(), session: expiresAt === undefined ? undefined : {expiresAt}}),
  });
  await run(999);
  await run(100);
  await run(undefined);
  assert.equal(JSON.stringify(renewed), JSON.stringify([['tok', 999]]));
  dom.window.close();
});

test('sync: network failure keeps the last config only for the same account', async () => {
  const {w, dom} = worker();
  const offline = async () => { throw new Error('Failed to fetch'); };
  const kept = await runSync(w, {session: {uid: 'u1', token: 't'},
    previous: {uid: 'u1', config: payload(), syncedAt: 1}, fetchImpl: offline});
  assert.equal(kept.status, 'error');
  assert.equal(kept.reason, 'unreachable');
  assert.ok(kept.config);
  const outage = await runSync(w, {session: {uid: 'u1', token: 't'},
    previous: {uid: 'u1', config: payload(), syncedAt: 1}, fetchImpl: respond(503, {})});
  assert.equal(outage.reason, 'unreachable');
  assert.ok(outage.config, 'a server outage keeps the labels too');
  const other = await runSync(w, {session: {uid: 'u2', token: 't'},
    previous: {uid: 'u1', config: payload(), syncedAt: 1}, fetchImpl: offline});
  assert.equal(other.config, null);
  dom.window.close();
});

test('sync: an unsupported schema is reported and nothing is applied', async () => {
  const {w, dom} = worker();
  const state = await runSync(w, {session: {uid: 'u1', token: 't'},
    previous: {uid: 'u1', config: payload(), syncedAt: 1},
    fetchImpl: respond(200, {result: payload({schemaVersion: 99})})});
  assert.equal(state.config, null);
  assert.match(state.lastError, /update the extension/i);
  assert.equal(state.reason, 'update_required');
  dom.window.close();
});

test('sync: an expired session is never used', async () => {
  const {w, dom} = worker();
  let called = false;
  const state = await runSync(w, {session: {uid: 'u1', expired: true},
    previous: {uid: 'u1', config: payload()}, fetchImpl: async () => { called = true; }});
  assert.equal(called, false);
  assert.equal(state.config, null);
  assert.equal(state.reason, 'expired');
  dom.window.close();
});

// --- connection -------------------------------------------------------------

const TOKEN = 'emx_' + 'a'.repeat(30) + '_' + 'B'.repeat(43);
const APP = 'https://app.envmarker.test';
const APP2 = 'https://envmarker.test';

function bridge(url, {privateWindow = false} = {}) {
  const dom = new JSDOM('<body></body>', {url, runScripts: 'outside-only'});
  const w = dom.window;
  const sent = [];
  const replies = [];
  w.chrome = {runtime: {id: 'ext-id', getManifest: () => ({version: '9.9'}), lastError: null,
    sendMessage(msg, cb) { sent.push(msg); cb({ok: true, status: 'ok'}); }}};
  if (privateWindow) w.chrome.extension = {inIncognitoContext: true};
  w.addEventListener('message', (e) => { if (e.data && e.data.source === 'environment-marker-extension') replies.push(e.data); });
  w.eval(read('scripts/env.js'));
  w.eval(`ENVMARKER_ENV = {apiBase: 'https://api.test', appOrigin: '${APP}', appOrigins: ['${APP}', '${APP2}']};`);
  w.eval(read('scripts/connect-bridge.js'));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // jsdom's postMessage leaves origin/source empty; Chrome fills both.
  const post = (data, origin = APP, source = w) =>
    w.dispatchEvent(new w.MessageEvent('message', {data, origin, source}));
  return {w, dom, sent, replies, tick, post};
}

test('env: production defaults allow only the web app, exact match only', () => {
  const dom = new JSDOM('', {runScripts: 'outside-only'});
  dom.window.eval(read('scripts/env.js'));
  const ok = dom.window.envmarkerIsAppOrigin;
  assert.equal(dom.window.eval('ENVMARKER_ENV.appOrigin'), 'https://app.environmentmarker.io');
  assert.equal(ok('https://app.environmentmarker.io'), true);
  // The marketing site must never connect a browser (security review, 26/11/2026).
  for (const bad of ['https://environmentmarker.io', 'https://www.environmentmarker.io', 'http://environmentmarker.io',
    'https://environmentmarker.io.evil.com', 'https://evil.com', null]) assert.equal(ok(bad), false, String(bad));
  dom.window.close();
});

test('bridge: also active on the second app domain', async () => {
  const {w, dom} = bridge(APP2 + '/account/extension');
  assert.equal(w.document.documentElement.getAttribute('data-envmarker-extension'), '9.9');
  dom.window.close();
});

test('bridge: inactive outside the app origin', async () => {
  const {w, dom, sent, tick, post} = bridge('https://evil.test/');
  assert.equal(w.document.documentElement.getAttribute('data-envmarker-extension'), null);
  post({source: 'environment-marker-app', type: 'connect', token: TOKEN, uid: 'u1'}, 'https://evil.test');
  await tick();
  assert.equal(sent.length, 0);
  dom.window.close();
});

test('bridge: on the app it announces itself and forwards connect', async () => {
  const {w, dom, sent, replies, tick, post} = bridge(APP + '/extension/connect');
  assert.equal(w.document.documentElement.getAttribute('data-envmarker-extension'), '9.9');
  const msg = {source: 'environment-marker-app', type: 'connect', token: TOKEN, uid: 'u1', expiresAt: 5};
  post(msg, 'https://evil.test');
  post(msg, APP, null);
  assert.equal(sent.length, 0, 'other origins and frames are ignored');
  post(msg);
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'connectExtension');
  assert.equal(sent[0].token, TOKEN);
  assert.ok(replies.some((r) => r.type === 'connect-result' && r.ok === true));
  dom.window.close();
});

test('bridge: answers the app page whether this browser is connected (no token)', async () => {
  const {w, dom, sent, replies, tick, post} = bridge(APP + '/account/extension');
  w.chrome.runtime.sendMessage = (msg, cb) => { sent.push(msg); cb({ok: true, connected: true, uid: 'u1', sessionId: 's1', email: 'ana@acme.test'}); };
  post({source: 'environment-marker-app', type: 'status'}, 'https://evil.test');
  assert.equal(sent.length, 0);
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(sent[0].action, 'connectionStatus');
  const reply = replies.find((r) => r.type === 'status');
  assert.equal(JSON.stringify({c: reply.connected, u: reply.uid, s: reply.sessionId, e: reply.email, p: reply.privateWindow}),
    JSON.stringify({c: true, u: 'u1', s: 's1', e: 'ana@acme.test', p: false}));
  w.chrome.runtime.sendMessage = (msg, cb) => cb(undefined);
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(replies.filter((r) => r.type === 'status').at(-1).connected, false);
  dom.window.close();
});

// QA 01/12/2026: after the extension was reloaded with the app open, the
// script left in the tab threw "Uncaught Error: Extension context
// invalidated" (connect-bridge.js) and the page waited for an answer that
// never came. Orphaned, it tells the page to reload and stays silent.
test('bridge: orphaned by an extension reload, it never throws and asks for a page reload', async () => {
  const {w, dom, sent, replies, tick, post} = bridge(APP + '/orgs/acme/members');
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.message));
  w.chrome.runtime.sendMessage = () => { throw new Error('Extension context invalidated.'); };
  post({source: 'environment-marker-app', type: 'connect', token: TOKEN, uid: 'u1', expiresAt: 5});
  await tick();
  assert.deepEqual(errors, []);
  const result = replies.find((r) => r.type === 'connect-result');
  assert.equal(result.ok, false);
  assert.equal(result.status, 'extension_reloaded');
  assert.match(result.message, /Reload this page/, 'older app versions show this text');
  assert.equal(w.document.documentElement.getAttribute('data-envmarker-extension'), null, 'the page no longer sees an extension');
  // Detached: later requests get no answer, like a missing extension.
  const before = replies.length;
  post({source: 'environment-marker-app', type: 'ping'});
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(replies.length, before);
  assert.equal(sent.length, 0);
  dom.window.close();
});

test('bridge: a context already gone answers disconnect and ignores ping and status', async () => {
  const {w, dom, sent, replies, tick, post} = bridge(APP + '/account/extension');
  delete w.chrome.runtime.id; // what Chrome shows an orphaned content script
  post({source: 'environment-marker-app', type: 'disconnect'});
  await tick();
  const result = replies.find((r) => r.type === 'disconnect-result');
  assert.equal(result.ok, false);
  assert.equal(result.status, 'extension_reloaded');
  const before = replies.length;
  post({source: 'environment-marker-app', type: 'ping'});
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(replies.length, before);
  assert.equal(sent.length, 0);
  dom.window.close();
});

test('bridge: ping on an orphaned page gets no answer', async () => {
  const {w, dom, replies, tick, post} = bridge(APP + '/account/extension');
  await tick();
  const before = replies.length;
  delete w.chrome.runtime.id;
  post({source: 'environment-marker-app', type: 'ping'});
  await tick();
  assert.equal(replies.length, before);
  assert.equal(w.document.documentElement.getAttribute('data-envmarker-extension'), null);
  dom.window.close();
});

// Profiles and private windows (26/11/2026). Private windows share the
// profile's connection ("spanning", the default in Chrome, Edge, Firefox and
// Safari), so connecting from one must not replace the profile's account.
test('bridge: in a private window it says so and never forwards a connect', async () => {
  const {w, dom, sent, replies, tick, post} = bridge(APP + '/account/extension', {privateWindow: true});
  await tick();
  assert.equal(replies.find((r) => r.type === 'ready').privateWindow, true);
  post({source: 'environment-marker-app', type: 'connect', token: TOKEN, uid: 'u2', expiresAt: 5});
  await tick();
  assert.equal(sent.length, 0, 'the token never reaches the worker');
  const result = replies.find((r) => r.type === 'connect-result');
  assert.equal(result.ok, false);
  assert.equal(result.status, 'private_window');
  assert.match(result.message, /normal window/);
  w.chrome.runtime.sendMessage = () => assert.fail('private status must not read the normal profile');
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  const status = replies.find((r) => r.type === 'status');
  assert.equal(status.privateWindow, true);
  assert.equal(status.connected, false);
  for (const field of ['uid', 'sessionId', 'email']) assert.equal(status[field], null);
  dom.window.close();
});

test('bridge: a normal window can still connect, and the worker can flag a private tab', async () => {
  const {dom, replies, tick, post, w} = bridge(APP + '/account/extension');
  await tick();
  assert.equal(replies.find((r) => r.type === 'ready').privateWindow, false);
  w.chrome.runtime.sendMessage = (msg, cb) => cb({ok: true, connected: false, uid: null, sessionId: null, privateWindow: true});
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(replies.find((r) => r.type === 'status').privateWindow, true);
  dom.window.close();
});

// Feedback 27/11/2026 (5.3): rules must arrive when connecting, not at the
// next 5-minute cycle, and the user's own rules must stay as they were.
test('worker: connecting syncs the team rules before answering and leaves local rules alone', async () => {
  const {w, dom} = worker();
  const order = [];
  const result = await w.connectExtension(
    {action: 'connectExtension', token: TOKEN, uid: 'u1', expiresAt: 10},
    {id: 'id', tab: {id: 1}, origin: APP},
    {isAppOrigin: (o) => o === APP, getSession: async () => null,
      saveSession: async () => { order.push('save'); },
      sync: async () => { order.push('sync'); return {status: 'ok'}; }});
  order.push('answer');
  assert.deepEqual(order, ['save', 'sync', 'answer']);
  assert.equal(result.ok, true);
  dom.window.close();
});

test('worker: connecting from a private window is refused and keeps the profile connection', async () => {
  const {w, dom} = worker();
  let saved = null;
  const revoked = [];
  const result = await w.connectExtension(
    {action: 'connectExtension', token: TOKEN, uid: 'u2', expiresAt: 10},
    {id: 'id', tab: {id: 1, incognito: true}, origin: APP},
    {isAppOrigin: (o) => o === APP, saveSession: async (s) => { saved = s; },
      getSession: async () => ({uid: 'u1', token: 'emx_' + 'o'.repeat(30) + '_' + 'C'.repeat(43)}),
      sync: async () => ({status: 'ok'}), fetch: async (url) => { revoked.push(url); return {ok: true}; }});
  assert.equal(result.ok, false);
  assert.equal(result.status, 'private_window');
  assert.equal(saved, null, 'the profile keeps its account');
  assert.equal(revoked.length, 0, 'the profile session is not revoked');
  dom.window.close();
});

test('worker: status names the connected e-mail only for the same account, and flags private tabs', async () => {
  const {w, dom} = worker();
  const sender = {id: 'id', tab: {id: 1}, origin: APP};
  const base = {isAppOrigin: (o) => o === APP, getSession: async () => ({uid: 'u1', token: TOKEN})};
  const managed = (uid, email) => async () => ({uid, status: 'ok', config: {account: {email}}});
  assert.equal((await w.connectionStatus(sender, {...base, loadManaged: managed('u1', 'ana@acme.test')})).email, 'ana@acme.test');
  assert.equal((await w.connectionStatus(sender, {...base, loadManaged: managed('u9', 'other@acme.test')})).email, null);
  assert.equal((await w.connectionStatus(sender, {...base, loadManaged: async () => null})).email, null);
  const incognito = {...sender, tab: {id: 1, incognito: true}};
  const privateStatus = await w.connectionStatus(incognito, {
    ...base, getSession: () => assert.fail('no session read for a private tab'),
  });
  assert.equal(privateStatus.connected, false);
  for (const field of ['uid', 'sessionId', 'email']) assert.equal(privateStatus[field], null);
  const none = await w.connectionStatus(incognito, {...base, getSession: async () => null});
  assert.equal(none.connected, false);
  assert.equal(none.privateWindow, true);
  dom.window.close();
});

test('worker: status asks the web app to reconnect only for healable refusals of this account', async () => {
  const {w, dom} = worker();
  const sender = {id: 'id', tab: {id: 1}, origin: APP};
  const deps = (session, managed) => ({isAppOrigin: (o) => o === APP, getSession: async () => session, loadManaged: async () => managed});
  const mine = {uid: 'u1', token: TOKEN};
  const st = (reason, uid = 'u1') => ({uid, status: 'error', reason, config: null});
  assert.equal((await w.connectionStatus(sender, deps(mine, st('account_changed')))).needsReconnect, true);
  assert.equal((await w.connectionStatus(sender, deps(mine, st('expired')))).needsReconnect, true);
  assert.equal((await w.connectionStatus(sender, deps(mine, st('not_connected')))).needsReconnect, false);
  assert.equal((await w.connectionStatus(sender, deps(mine, st('unreachable')))).needsReconnect, false);
  assert.equal((await w.connectionStatus(sender, deps(mine, st('account_changed', 'u9')))).needsReconnect, false);
  assert.equal((await w.connectionStatus(sender, deps({uid: 'u1', expired: true, token: TOKEN}, null))).needsReconnect, true);
  dom.window.close();
});

test('worker: the web app may disconnect this browser, never from a private window or another site', async () => {
  const {w, dom} = worker();
  w.chrome.runtime.getURL = (p) => 'chrome-extension://id/' + p;
  let calls = 0;
  const deps = {isAppOrigin: (o) => o === APP, disconnect: async () => { calls++; return {status: 'signed_out'}; }};
  const msg = {action: 'disconnectExtension'};
  assert.equal(JSON.stringify(await w.routeMessage(msg, {id: 'id', tab: {id: 1}, origin: APP}, deps)), JSON.stringify({ok: true}));
  assert.equal(calls, 1);
  const priv = await w.routeMessage(msg, {id: 'id', tab: {id: 1, incognito: true}, origin: APP}, deps);
  assert.equal(priv.status, 'private_window');
  assert.equal(calls, 1);
  assert.equal(w.routeMessage(msg, {id: 'id', tab: {id: 1}, origin: 'https://evil.test'}, deps), null);
  assert.equal(w.routeMessage(msg, {id: 'other', tab: {id: 1}, origin: APP}, deps), null);
  const fromPopup = await w.routeMessage(msg, {id: 'id', url: 'chrome-extension://id/html/popup.html'}, deps);
  assert.equal(fromPopup.state.status, 'signed_out');
  assert.equal(w.routeMessage({action: 'syncManaged'}, {id: 'id', tab: {id: 1}, origin: APP}, deps), null, 'sites cannot force syncs');
  dom.window.close();
});

test('bridge: forwards needsReconnect and the sign-out disconnect, refused in private windows', async () => {
  const {dom, sent, replies, tick, post, w} = bridge(APP + '/account/extension');
  w.chrome.runtime.sendMessage = (msg, cb) => { sent.push(msg); cb(msg.action === 'connectionStatus'
    ? {ok: true, connected: true, uid: 'u1', sessionId: 's1', needsReconnect: true} : {ok: true}); };
  post({source: 'environment-marker-app', type: 'status'});
  await tick();
  assert.equal(replies.find((r) => r.type === 'status').needsReconnect, true);
  post({source: 'environment-marker-app', type: 'disconnect'});
  await tick();
  assert.equal(sent.at(-1).action, 'disconnectExtension');
  assert.equal(replies.find((r) => r.type === 'disconnect-result').ok, true);
  dom.window.close();
  const priv = bridge(APP + '/account/extension', {privateWindow: true});
  priv.post({source: 'environment-marker-app', type: 'disconnect'});
  await priv.tick();
  assert.equal(priv.sent.length, 0);
  assert.equal(priv.replies.find((r) => r.type === 'disconnect-result').status, 'private_window');
  priv.dom.window.close();
});

test('worker: connect accepts only this extension, from a tab on the app origin', async () => {
  const {w, dom} = worker();
  let saved = null;
  const deps = {isAppOrigin: (o) => o === APP || o === APP2, saveSession: async (s) => { saved = s; },
    getSession: async () => null, sync: async () => ({status: 'ok'})};
  const req = {action: 'connectExtension', token: TOKEN, uid: 'u1', expiresAt: 10};
  const good = {id: 'id', tab: {id: 1}, origin: APP};
  for (const sender of [
    {...good, id: 'other-extension'},
    {...good, origin: 'https://evil.test'},
    {id: 'id', origin: APP},
  ]) {
    assert.equal((await w.connectExtension(req, sender, deps)).ok, false);
  }
  assert.equal((await w.connectExtension({...req, token: 'stolen-firebase-token'}, good, deps)).ok, false);
  assert.equal(saved, null);
  assert.equal((await w.connectExtension(req, {...good, origin: 'https://app.envmarker.test.evil.com'}, deps)).ok, false);
  assert.equal((await w.connectExtension(req, {...good, origin: APP2}, deps)).ok, true);
  assert.equal((await w.connectExtension(req, good, deps)).ok, true);
  assert.equal(JSON.stringify(saved), JSON.stringify({token: TOKEN, uid: 'u1', expiresAt: 10}));
  dom.window.close();
});

// Bug found in the e2e pass (25/11/2026): connecting the same browser again
// created a second server session and left the old token valid.
test('worker: connecting again revokes the previous session of this browser', async () => {
  const {w, dom} = worker();
  const OLD = 'emx_' + 'o'.repeat(30) + '_' + 'C'.repeat(43);
  const good = {id: 'id', tab: {id: 1}, origin: APP};
  const req = {action: 'connectExtension', token: TOKEN, uid: 'u1', expiresAt: 10};
  for (const [previous, fetchImpl, expected] of [
    [{uid: 'u1', token: OLD}, respond(200, {success: true}), [OLD]],
    [{uid: 'u1', token: OLD}, async () => { throw new Error('offline'); }, [OLD]],
    [{uid: 'u1', token: TOKEN}, respond(200, {}), []],
    [null, respond(200, {}), []],
  ]) {
    const revoked = [];
    const result = await w.connectExtension(req, good, {
      isAppOrigin: (o) => o === APP, apiBase: 'https://api.test',
      getSession: async () => previous, saveSession: async () => {}, sync: async () => ({status: 'ok'}),
      fetch: async (url, init) => {
        assert.equal(url, 'https://api.test/extensionApi/disconnect');
        revoked.push(init.headers.Authorization.replace('Bearer ', ''));
        return fetchImpl();
      },
    });
    assert.equal(result.ok, true, 'offline revocation never blocks the new connection');
    assert.equal(JSON.stringify(revoked), JSON.stringify(expected));
  }
  dom.window.close();
});

test('worker: connection status answers only the app tab and never exposes the token', async () => {
  const {w, dom} = worker();
  const deps = {isAppOrigin: (o) => o === APP, getSession: async () => ({uid: 'u1', token: TOKEN}), loadManaged: async () => null};
  const status = await w.connectionStatus({id: 'id', tab: {id: 1}, origin: APP}, deps);
  assert.equal(JSON.stringify(status), JSON.stringify({ok: true, connected: true, uid: 'u1', sessionId: 'a'.repeat(30), email: null, privateWindow: false, needsReconnect: false}));
  assert.ok(!JSON.stringify(status).includes('B'.repeat(43)), 'secret never leaves the extension');
  for (const sender of [{id: 'id', tab: {id: 1}, origin: 'https://evil.test'}, {id: 'other', tab: {id: 1}, origin: APP}, {id: 'id', origin: APP}]) {
    assert.equal((await w.connectionStatus(sender, deps)).ok, false);
  }
  const none = await w.connectionStatus({id: 'id', tab: {id: 1}, origin: APP}, {...deps, getSession: async () => null});
  assert.equal(none.connected, false);
  dom.window.close();
});

test('worker: disconnect revokes on the server and wipes even when offline', async () => {
  const {w, dom} = worker();
  for (const fetchImpl of [respond(200, {success: true}), async () => { throw new Error('offline'); }]) {
    const calls = [];
    let cleared = false;
    let managed;
    const state = await w.disconnectExtension({
      apiBase: 'https://api.test',
      getSession: async () => ({uid: 'u1', token: TOKEN}),
      fetch: async (url, init) => { calls.push({url, auth: init.headers.Authorization}); return fetchImpl(); },
      clearSession: async () => { cleared = true; },
      syncDeps: {getSession: async () => null, load: async () => null, save: async (s) => { managed = s; }},
    });
    assert.equal(calls[0].url, 'https://api.test/extensionApi/disconnect');
    assert.equal(calls[0].auth, 'Bearer ' + TOKEN);
    assert.equal(cleared, true);
    assert.equal(state.status, 'signed_out');
    assert.equal(managed.config, null);
  }
  dom.window.close();
});

test('worker: a server that never answers cannot keep the disconnect from finishing', async () => {
  const {w, dom} = worker();
  let cleared = false;
  const started = Date.now();
  const revoke = w.EnvManaged.revokeSession(TOKEN, {apiBase: 'https://api.test', timeoutMs: 50,
    fetch: (url, init) => new Promise((resolve, reject) => {
      init.signal && init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    })});
  await revoke;
  assert.ok(Date.now() - started < 1000, 'bounded by the timeout');
  const state = await w.disconnectExtension({
    apiBase: 'https://api.test',
    getSession: async () => ({uid: 'u1', token: TOKEN}),
    fetch: () => new Promise(() => {}),
    clearSession: async () => { cleared = true; },
    syncDeps: {getSession: async () => null, load: async () => null, save: async () => {}},
  }).catch((e) => e);
  assert.equal(cleared, true);
  assert.equal(state.status, 'signed_out');
  dom.window.close();
});

// --- popup: the account is optional -------------------------------------------

function popup() {
  const html = read('html/popup.html');
  const dom = new JSDOM(html, {url: 'chrome-extension://id/html/popup.html', runScripts: 'outside-only'});
  const w = dom.window;
  const noop = {addListener() {}};
  w.chrome = {
    runtime: {id: 'id', onMessage: noop, sendMessage() {}},
    tabs: {query() {}, create() {}},
    storage: {local: {get(key, cb) { cb({}); }}, sync: {get(key, cb) { cb({}); }}},
    i18n: {getMessage: (key) => key},
  };
  w.jscolor = {presets: {}, install() {}};
  ['scripts/defaults.js', 'scripts/util.js', 'scripts/env.js', 'scripts/managed.js', 'scripts/whatsnew.js', 'scripts/popup.js'].forEach((f) => w.eval(read(f)));
  return {w, dom};
}

test('popup before launch: no account means the community extension only (no team card, no help link)', () => {
  const {w, dom} = popup();
  w.render_team_status(null);
  const $ = (id) => w.document.getElementById(id);
  assert.equal($('team-section').hidden, true);
  assert.equal($('team-promo').hidden, true);
  assert.equal($('team-cta').hidden, true);
  assert.equal($('help-link').hidden, true);
  assert.equal($('quick-configuration').hidden, false);
  dom.window.close();
});

test('popup before launch: a connected browser still sees its team status and help', () => {
  const {w, dom} = popup();
  w.render_team_status({status: 'ok', uid: 'u1', config: null, syncedAt: Date.now()});
  const $ = (id) => w.document.getElementById(id);
  assert.equal($('team-section').hidden, false);
  assert.equal($('team-promo').hidden, true);
  assert.equal($('help-link').hidden, false);
  dom.window.close();
});

test('popup without an account: the community extension plus one dismissible team card', () => {
  const {w, dom} = popup();
  w.TEAM_LAUNCHED = true;
  w.render_team_status(null);
  assert.equal(w.document.getElementById('help-link').hidden, false);
  const $ = (id) => w.document.getElementById(id);
  assert.equal($('team-section').hidden, true);
  assert.equal($('team-promo').hidden, false);
  assert.equal($('team-cta').hidden, true);
  assert.equal($('quick-configuration').hidden, false);
  assert.match($('team-learn').href, /^https:\/\/environmentmarker\.io/);
  assert.equal($('team-learn').target, '_blank');
  assert.match($('team-learn').rel, /noopener/);
  dom.window.close();
});

test('dismissing the team card leaves a small footer link and is remembered', () => {
  const {w, dom} = popup();
  w.TEAM_LAUNCHED = true;
  const saved = {};
  w.chrome.storage.local.set = (item) => Object.assign(saved, item);
  w.render_team_status(null);
  w.document.getElementById('team-promo-dismiss').click();
  assert.equal(w.document.getElementById('team-promo').hidden, true);
  assert.equal(w.document.getElementById('team-cta').hidden, false);
  assert.equal(saved.team_promo_dismissed, true);
  w.render_team_status({status: 'signed_out', uid: null});
  assert.equal(w.document.getElementById('team-promo').hidden, true);
  dom.window.close();
});

test('popup with a connected account shows the team status, not the card', () => {
  const {w, dom} = popup();
  w.render_team_status({status: 'ok', uid: 'u1', config: null, syncedAt: Date.now()});
  const $ = (id) => w.document.getElementById(id);
  assert.equal($('team-section').hidden, false);
  assert.equal($('team-promo').hidden, true);
  assert.equal($('team-cta').hidden, true);
  assert.equal($('disconnect'), null, 'disconnecting is on the options page, with a confirmation');
  assert.equal($('see-team-rules').hidden, false);
  dom.window.close();
});

test('team status text is translated when a locale provides it', () => {
  const {w, dom} = page();
  const status = w.EnvManaged.describe(null, Date.now(), (key) => key === '__TeamStatusNotConnected__' ? 'Não conectado a um time.' : '');
  assert.equal(status.text, 'Não conectado a um time.');
  dom.window.close();
});

// 02/12/2026: the failure reason came from lastError, always English (for
// example "... Update the extension."), inside a translated sentence.
test('a sync failure names its reason in the browser language, not the English error', () => {
  const {w, dom} = page();
  const pt = JSON.parse(read('_locales/pt_BR/messages.json'));
  const translate = (key, subs) => {
    const m = pt[key] && pt[key].message;
    return m ? m.replace(/\$[A-Z]+\$/, subs && subs[0] !== undefined ? subs[0] : '') : '';
  };
  for (const reason of ['update_required', 'expired', 'account_changed', 'not_connected', 'unreachable']) {
    const state = {status: 'error', reason, uid: 'u1', config: null, lastError: 'English server text'};
    const text = w.EnvManaged.describe(state, Date.now(), translate).text;
    assert.ok(!text.includes('English server text'), `${reason}: ${text}`);
    assert.match(text, /^As regras do time estão indisponíveis: /, reason);
  }
  const update = w.EnvManaged.describe({status: 'error', reason: 'update_required', uid: 'u1', config: null}, Date.now(), translate).text;
  assert.match(update, /Atualize a extensão/);
  // Unknown reasons keep the raw error; English pages read English.
  const odd = {status: 'error', reason: 'something_new', uid: 'u1', config: null, lastError: 'Raw text'};
  assert.match(w.EnvManaged.describe(odd, Date.now(), translate).text, /Raw text/);
  assert.match(w.EnvManaged.describe({...odd, reason: 'update_required'}, Date.now()).text, /Update the extension/);
  dom.window.close();
});

test('every extension language has the sync failure reasons', () => {
  const keys = ['__TeamReasonUpdateRequired__', '__TeamReasonExpired__', '__TeamReasonAccountChanged__', '__TeamReasonNotConnected__', '__TeamReasonUnreachable__'];
  for (const locale of ['en', 'ja', 'pt_BR', 'fr', 'de', 'es', 'it', 'ko', 'ru', 'vi', 'zh_CN']) {
    const messages = JSON.parse(read(`_locales/${locale}/messages.json`));
    for (const key of keys) assert.ok(messages[key] && messages[key].message, `${locale} ${key}`);
  }
});

// --- options page: team section ----------------------------------------------

test('options page offers the optional team product with the marketing link', () => {
  const html = read('html/options.html');
  const dom = new JSDOM(html, {url: 'chrome-extension://id/html/options.html', runScripts: 'outside-only'});
  const w = dom.window;
  w.chrome = {i18n: {getMessage: () => ''}, storage: {sync: {get(d, cb) { cb({current_state: {env_settings: []}}); }},
    local: {get(k, cb) { cb({}); }}, onChanged: {addListener() {}}}};
  w.jscolor = {presets: {}, install() {}};
  ['scripts/defaults.js', 'scripts/util.js', 'scripts/env.js', 'scripts/managed.js', 'scripts/whatsnew.js', 'scripts/rulelist.js', 'scripts/options.js'].forEach((f) => w.eval(read(f)));
  w.load_team_section();
  const $ = (id) => w.document.getElementById(id);
  assert.match($('team-learn').href, /^https:\/\/environmentmarker\.io/);
  assert.equal($('team-connect').hidden, false);
  assert.match($('team-status').textContent, /not connected/i);
  w.render_team_section({status: 'ok', uid: 'u1', config: null, syncedAt: Date.now()});
  assert.equal($('team-section').hidden, true, 'connected: the account card replaces the offer');
  assert.equal($('account-card').hidden, false);
  assert.equal(w.document.querySelectorAll('thead th[scope="col"]').length, 8, 'select, name, URL, color, size, position, reminder, remove');
  assert.match($('more').textContent, /Add rule/, 'the add button says what it does');
  dom.window.close();
});

// --- Corner on my screen (01/12/2026) ------------------------------------------
// The team decides what a label means (name, color, addresses, size, ribbon
// or frame); each person may move a team ribbon to another corner. The
// choice belongs to the account: the server keeps it and sends it back as
// myPosition, so the web app and every browser of the person agree.

const withMine = (position, myPosition) => payload({organizations: [{orgId: 'acme', name: 'Acme', projects: [{projectId: 'web', name: 'Web', rules: [
  {ruleId: 'r1', name: 'TEAM PROD', address: 'app.example.com', color: '1f7a3d', position, myPosition},
]}]}]});

test('corners: the account’s corner moves a ribbon; frames and junk never move', () => {
  const {w, dom} = page();
  const M = w.EnvManaged;
  const rule = (position, mine) => M.rulesFrom({config: M.validatePayload(withMine(position, mine), 'u1'), syncedAt: Date.now()}, Date.now())[0];
  const moved = rule(2, 4);
  assert.equal(moved.position, 4);
  assert.equal(moved.teamPosition, 2);
  assert.equal(moved.cornerOverride, true);
  assert.equal(moved.name, 'TEAM PROD');
  assert.equal(moved.color, '1f7a3d');
  assert.deepEqual({...moved.managed}, {orgName: 'Acme', projectName: 'Web', orgId: 'acme', projectId: 'web', ruleId: 'r1'});
  assert.equal(rule(5, 1).position, 5, 'a frame stays a frame');
  assert.equal(rule(3, 3).cornerOverride, false, 'same corner as the team: nothing to show');
  for (const junk of [5, '3', 0, null, undefined]) {
    assert.equal(rule(1, junk).position, 1, `ignored: ${junk}`);
  }
  dom.window.close();
});

test('corners: saving asks the worker (account-wide), never stores a local copy', async () => {
  const {w, dom, local} = page();
  const M = w.EnvManaged;
  const rules = M.rulesFrom({config: M.validatePayload(withMine(2), 'u1'), syncedAt: Date.now()}, Date.now());
  const sent = [];
  const deps = {sendMessage: async (m) => { sent.push(m); return {ok: true, state: {status: 'ok'}}; }};
  await M.setCorner(rules[0], '4', deps);
  await M.setCorner(rules[0], 2, deps);
  await M.setCorner(rules[0], null, deps);
  assert.deepEqual(sent.map((m) => ({...m})), [
    {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'r1', corner: 4},
    {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'r1', corner: null},
    {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'r1', corner: null},
  ], 'the team’s own corner is sent as "no choice"');
  await assert.rejects(M.setCorner({...rules[0], position: 5, teamPosition: 5}, '1', deps), /ribbon/);
  await assert.rejects(M.setCorner(rules[0], '5', deps), /ribbon/);
  await assert.rejects(M.setCorner(rules[0], '3', {sendMessage: async () => ({ok: false, message: 'You do not receive this label.'})}), /do not receive/);
  assert.equal(Object.keys(local).length, 0, 'nothing kept in this browser');
  dom.window.close();
});

test('corners: the page draws the team ribbon in the account’s corner and redraws after a sync', () => {
  const {w, dom, local, load, listeners} = page();
  local.managed_state = {status: 'ok', uid: 'u1', config: w.EnvManaged.validatePayload(withMine(2, 3), 'u1'), syncedAt: Date.now()};
  load('scripts/modal.js');
  const host = () => w.document.getElementById('chrome-envmarker');
  assert.equal(host().style.bottom, '45px', 'bottom-right on this screen');
  assert.equal(host().style.right, '-72px');
  local.managed_state = {status: 'ok', uid: 'u1', config: w.EnvManaged.validatePayload(withMine(2), 'u1'), syncedAt: Date.now()};
  listeners.storage({managed_state: {newValue: local.managed_state}}, 'local');
  assert.equal(host().style.left, '-72px', 'back to the team’s top-left');
  assert.equal(host().style.top, '45px');
  dom.window.close();
});

test('worker: saving a corner posts to the server with the token, then syncs', async () => {
  const {w, dom} = worker();
  const TOKEN = 'emx_' + 'a'.repeat(24) + '_' + 'b'.repeat(43);
  const calls = [];
  let synced = 0;
  const deps = (status, body, session = {uid: 'u1', token: TOKEN}) => ({
    apiBase: 'https://api.test', getSession: async () => session, sync: async () => { synced++; return {status: 'ok'}; },
    fetch: async (url, init) => { calls.push({url, init}); return {status, ok: status === 200, json: async () => body}; },
  });
  const msg = {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'r1', corner: 3};
  const ok = await w.saveTeamCorner(msg, deps(200, {success: true}));
  assert.equal(ok.ok, true);
  assert.equal(synced, 1, 'the new corner reaches every open page');
  assert.equal(calls[0].url, 'https://api.test/extensionApi/corner');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ' + TOKEN);
  assert.deepEqual(JSON.parse(calls[0].init.body), {orgId: 'acme', projectId: 'web', ruleId: 'r1', corner: 3});
  const refused = await w.saveTeamCorner(msg, deps(403, {message: 'You do not receive this label.'}));
  assert.deepEqual({...refused}, {ok: false, message: 'You do not receive this label.'});
  assert.equal(synced, 1, 'no sync after a refusal');
  assert.equal((await w.saveTeamCorner({...msg, corner: 5}, deps(200, {}))).ok, false);
  assert.equal((await w.saveTeamCorner(msg, deps(200, {}, null))).ok, false, 'not connected');
  assert.equal((await w.saveTeamCorner(msg, {...deps(200, {}), fetch: async () => { throw new Error('offline'); }})).ok, false);
  // Only this extension's own pages may ask; never a website.
  w.chrome.runtime.getURL = (p) => 'chrome-extension://id/' + p;
  let asked = 0;
  const route = {saveCorner: async () => { asked++; return {ok: true}; }};
  assert.equal(w.routeMessage(msg, {id: 'id', tab: {id: 1}, origin: 'https://app.example.com'}, route), null);
  await w.routeMessage(msg, {id: 'id', url: 'chrome-extension://id/html/popup.html'}, route);
  assert.equal(asked, 1);
  dom.window.close();
});
