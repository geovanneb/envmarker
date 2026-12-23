const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {unrefIntervals} = require('./jsdom-timers');

function setup(optionsPage = false) {
  const dom = new JSDOM(optionsPage ? fs.readFileSync(path.join(__dirname, '../app/html/options.html'), 'utf8') : '<body><table><tbody id="tbody"></tbody></table>' +
    ['hosted-file', 'auto-import', 'save', 'more', 'export', 'import', 'btn-import', 'import-status', 'local-import-status', 'notifications-container', 'team-connect', 'team-learn', 'team-status', 'team-optional', 'account-open-app', 'team-rules-edit', 'account-sync', 'account-disconnect', 'account-confirm-no', 'account-confirm-yes', 'tab-local', 'tab-team'].map(id => `<input id="${id}">`).join(''),
    {url: 'https://example.com/#production', runScripts: 'outside-only'});
  const w = unrefIntervals(dom.window);
  const writes = [];
  const state = {env_settings: [], last_update: 1};
  const local = {};
  w.chrome = {runtime: {onMessage: {addListener(fn) { w.message = fn; }}}, storage: {
    sync: {get(defaults, cb) {cb({current_state: state});}, set(value, cb) {writes.push(value); cb();}},
    local: {get(key, cb) {const out = {}; [].concat(key).forEach((k) => { out[k] = local[k]; }); cb(out);}, set(value, cb) {Object.assign(local, value); cb && cb();}},
    onChanged: {addListener(fn) { w.storageChanged = fn; }}
  }};
  w.jscolor = {presets: {}, install() {}, installByClassName() {}};
  w.chrome.i18n = {getMessage: (key) => key};
  w.textFit = () => {};
  const load = file => {
    const full = path.join(__dirname, '../app', file);
    w.eval(fs.readFileSync(full, 'utf8') + '\n//# sourceURL=' + require('node:url').pathToFileURL(full).href);
  };
  load('scripts/defaults.js');
  load('scripts/util.js');
  load('scripts/env.js');
  load('scripts/matcher.js');
  load('scripts/managed.js');
  load('scripts/whatsnew.js');
  return {w, dom, load, writes, state, local};
}

test('URL validation works without alert in a service worker and rejects unsafe schemes', () => {
  const {w, dom} = setup();
  for (const url of ['https://example.com/rules.json', 'http://localhost:8080/file', 'http://127.0.0.1/a']) assert.equal(w._validateURL(url), true);
  for (const url of ['', 'example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@example.com', 'http://example.com/my-file.json', 'http://192.168.0.10/rules.json']) assert.equal(w._validateURL(url), false);
  dom.window.close();
});
const rule = {uuid: 'one', name: 'PROD', address: 'example.com', color: 'FF0000', position: 1};
test('merge preserves local position and unrelated rules without mutating input', () => {
  const {w, dom, writes} = setup();
  const imported = [{...rule}];
  w._mergeSettings(imported, [{...rule, position: 4}, {...rule, uuid: 'two'}], '', 0, () => {});
  assert.equal(writes[0].current_state.env_settings.length, 2);
  assert.equal(writes[0].current_state.env_settings[0].position, 4);
  assert.equal(imported[0].position, 1);
  dom.window.close();
});
for (const invalid of [null, {}, [null], [{...rule, color: 'red;display:none'}], [{...rule, position: 9}], [{...rule, address: 'regex:['}], [rule, rule]]) {
  test(`invalid import is rejected before storage: ${JSON.stringify(invalid)}`, () => {
    const {w, dom, writes} = setup();
    assert.throws(() => w._mergeSettings(invalid, [], '', 0, () => {}));
    assert.equal(writes.length, 0);
    dom.window.close();
  });
}
test('v1.2 rules (rgba color, font size, frame) are accepted on import', () => {
  const {w, dom, writes} = setup();
  w._mergeSettings([{uuid: 'v12', name: 'STAGE', address: 'stage.example.com', color: 'rgba(0, 85, 188, 0.5)', fontSize: '20px', position: '5'}], [], '', 0, () => {});
  const saved = writes[0].current_state.env_settings[0];
  assert.equal(saved.color, 'rgba(0, 85, 188, 0.5)');
  assert.equal(saved.fontSize, '20px');
  assert.equal(saved.position, 5);
  assert.throws(() => w._mergeSettings([{...rule, fontSize: '20px;color:red'}], [], '', 0, () => {}));
  dom.window.close();
});
test('options renders imported markup as literal input values', () => {
  const {w, dom, load} = setup(true);
  load('scripts/rulelist.js');
  load('scripts/options.js');
  const malicious = '"><img src=x onerror=alert(1)>';
  const row = w.createRuleRow({...rule, name: malicious, address: malicious, uuid: malicious});
  assert.equal(row.querySelector('img'), null);
  assert.equal(row.querySelector('.name').value, malicious);
  assert.equal(row.querySelector('.uuid').value, malicious);
  w.document.getElementById('tbody').appendChild(row);
  row.querySelector('.delete').click();
  assert.equal(row.isConnected, false);
  dom.window.close();
});
test('failed hosted import restores controls and reports an error', async () => {
  const {w, dom, load, writes} = setup(true);
  load('scripts/rulelist.js');
  load('scripts/options.js');
  w.document.getElementById('hosted-file').value = 'https://example.com/rules';
  w.fetch = async () => ({ok: true, json: async () => ({invalid: true})});
  w.importHostedFile();
  // v1.2 reports through a status class (translated alert), not text.
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  assert.ok(w.document.getElementById('import-status').classList.contains('error'));
  assert.equal(w.document.getElementById('btn-import').disabled, false);
  assert.equal(writes.length, 0);
  dom.window.close();
});
test('marker handles numeric positions, invalid legacy regex, and removed matches', () => {
  const {w, dom, load, state} = setup();
  state.env_settings = [{...rule, position: 2}, {...rule, address: 'regex:['}];
  load('scripts/matcher.js');
  load('scripts/modal.js');
  assert.equal(w.document.getElementById('chrome-envmarker').style.left, '-72px');
  state.env_settings = [];
  state.last_update = 2;
  w._addEnvironmentLabel();
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  assert.equal(w.CURRENT_CONFIG, undefined);
  let response;
  w.message({action: 'toggle'}, {}, value => { response = value; });
  assert.equal(response, false);
  dom.window.close();
});

// --- Chrome Web Store support reports (triaged 01/12/2026) --------------------

const flushMutations = () => new Promise((resolve) => setTimeout(resolve, 0));

function labeled(html) {
  const ctx = setup();
  if (html !== undefined) ctx.w.document.documentElement.innerHTML = html;
  ctx.state.env_settings = [{...rule}];
  ctx.load('scripts/matcher.js');
  ctx.load('scripts/managed.js');
  ctx.load('scripts/modal.js');
  return ctx;
}

// 10/09/2026, "The marker disappears once I am logged in": the app rebuilt
// the page after sign-in and the label was gone until a reload.
test('support: the label comes back when the page rebuilds its body (sign-in)', async () => {
  const {w, dom} = labeled();
  assert.ok(w.document.getElementById('chrome-envmarker'));
  w.document.body.innerHTML = '<div id="root">Dashboard</div>';
  await flushMutations();
  assert.ok(w.document.getElementById('chrome-envmarker'), 'body content replaced');
  const fresh = w.document.createElement('body');
  fresh.innerHTML = '<main>Signed in</main>';
  w.document.body.replaceWith(fresh);
  await flushMutations();
  assert.equal(w.document.getElementById('chrome-envmarker').parentElement, fresh, 'new <body>');
  dom.window.close();
});

test('support: a page that keeps removing the label is left alone after the limit', async () => {
  const {w, dom} = labeled();
  let removed = 0;
  for (let i = 0; i < 40; i++) {
    const marker = w.document.getElementById('chrome-envmarker');
    if (!marker) break;
    marker.remove();
    removed++;
    await flushMutations();
  }
  assert.equal(removed, 1 + w.REATTACH_LIMIT, 'first draw plus the allowed re-adds, then no tug of war');
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  dom.window.close();
});

test('support: the label is removed for good when no rule matches any more (no re-add)', async () => {
  const {w, dom, state} = labeled();
  state.env_settings = [];
  w._addEnvironmentLabel();
  await flushMutations();
  assert.equal(w.document.getElementById('chrome-envmarker'), null);
  dom.window.close();
});

// 27/03/2018, "Issue with Frameset without Body Tag": the label went inside
// <frameset>, which never draws it.
test('support: on a frameset page the label goes on <html>, not inside <frameset>', () => {
  const {w, dom} = labeled();
  assert.equal(w._container(), w.document.body, 'normal page: <body>');
  const doc = new w.DOMParser().parseFromString('<html><head></head><frameset cols="50%,50%"><frame src="about:blank"></frameset></html>', 'text/html');
  w.document.replaceChild(w.document.importNode(doc.documentElement, true), w.document.documentElement);
  assert.equal(w.document.body.tagName, 'FRAMESET');
  assert.equal(w._container(), w.document.documentElement);
  w._render(null);
  w._render({...rule, origin: 'local'});
  assert.equal(w.document.getElementById('chrome-envmarker').parentElement.tagName, 'HTML');
  dom.window.close();
});

// 13/12/2026, launch day: the first-run example pointed at
// environmentmarker.io and, as plain text, labeled our own site, web app,
// help and status page in every new install.
test('first run: the example rule never labels our own sites', () => {
  const {w, dom, load} = setup();
  load('scripts/matcher.js');
  const local = w.EnvMatcher.compile(w.envmarkerDefaultState().env_settings, 'local');
  assert.equal(local.length, 1);
  for (const href of [
    'https://environmentmarker.io/',
    'https://environmentmarker.io/pt-BR/pricing',
    'https://app.environmentmarker.io/auth/login',
    'https://status.environmentmarker.io/',
    'https://www.google.com/search?q=environmentmarker.io',
  ]) {
    assert.equal(w.EnvMatcher.findMatch([], local, href, new URL(href).hostname), null, href);
  }
  // It still shows what a rule does, on a domain nobody works on.
  assert.ok(w.EnvMatcher.findMatch([], local, 'https://example.com/', 'example.com'));
  dom.window.close();
});

// 04/09/2026, "Bug in import function / first row / example": the file's
// first rule had the example's id (edited from the example in another
// browser), and the untouched example's ribbon replaced the imported frame.
test('support: an import replaces the untouched example, position included', () => {
  const {w, dom, writes} = setup();
  const example = w.envmarkerDefaultState().env_settings[0];
  const file = [
    {address: 'https://xyz.com/', color: 'rgba(0,215,23,1)', fontSize: 'auto', name: 'ECHTSYSTEM', position: '5', uuid: example.uuid},
    {address: 'https://zyx.com/', color: 'rgba(255,0,255,1)', fontSize: 'auto', name: 'TESTSYSTEM', position: '5', uuid: '53559c14-10d5-41f8-a636-7217137fb22f'},
  ];
  w._mergeSettings(file, [{...example}], '', 0, () => {});
  const saved = writes[0].current_state.env_settings;
  assert.deepEqual(saved.map((r) => [r.name, String(r.position)]), [['ECHTSYSTEM', '5'], ['TESTSYSTEM', '5']]);
  // A position the person chose is still kept (hosted file refreshes).
  w._mergeSettings(file, [{...example, position: 3}], '', 0, () => {});
  assert.equal(String(writes[1].current_state.env_settings[0].position), '3');
  dom.window.close();
});

test('extension pages use the web app navy primary, not the old red', () => {
  const styles = path.join(__dirname, '../app/styles');
  const design = fs.readFileSync(path.join(styles, 'design.css'), 'utf8');
  // Same values as $em-primary / $em-primary-hover in the web app.
  assert.match(design, /--em-primary:\s*#24358f;/);
  assert.match(design, /--em-primary-hover:\s*#1b2873;/);
  assert.match(design, /\.btn-save\.btn-design:active:not\(:disabled\)\s*\{[^}]*var\(--em-primary-active\)/);
  const oldReds = ['#d63a39', '#b92f2e', '#d32f2f', '#b71c1c'];
  for (const file of fs.readdirSync(styles).filter((f) => f.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(styles, file), 'utf8').toLowerCase();
    for (const hex of oldReds) assert.ok(!css.includes(hex), `${file} still uses ${hex}`);
  }
});

test('Firefox desktop minimum supports native consent', () => {
  const manifest = require('../app/manifest_firefox.json');
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, '140.0');
  assert.ok(manifest.background.scripts.includes('scripts/matcher.js'));
});

test('unsafe regex rejects the entire import without overwriting legacy rules', () => {
  const {w, dom, writes} = setup();
  const legacy = {...rule, address: 'regex:(a+)+'};
  const valid = {...rule, uuid: 'new', address: 'regex:^qa[0-9]+[.]example'};
  assert.throws(() => w._mergeSettings([valid, legacy], [legacy], '', 0, () => {}));
  assert.equal(writes.length, 0);
  w._mergeSettings([valid], [legacy], '', 0, () => {});
  assert.deepEqual(writes[0].current_state.env_settings.map(r => r.address).sort().join(), [legacy.address, valid.address].sort().join());
  dom.window.close();
});

test('translation preserves the existing options link and treats labels as text', () => {
  const {w, dom} = setup();
  w.document.body.innerHTML = '<span data-i18n="__GoToConfiguration__"><a id="go-to-options" href="#"></a></span><span data-i18n="label"></span>';
  const link = w.document.querySelector('a');
  w.chrome.i18n.getMessage = key => key === 'label' ? '<b>text</b>' : 'ou <a id="go-to-options" href="#">opções</a>';
  w._i18n();
  assert.equal(w.document.querySelector('a'), link);
  assert.equal(link.textContent, 'opções');
  assert.equal(w.document.querySelector('b'), null);
  dom.window.close();
});
