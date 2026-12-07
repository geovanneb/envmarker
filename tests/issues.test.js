// Regression tests for the issues reported on GitHub (geovanneb/envmarker),
// each reproducing what the reporter described. Reviewed 28/11/2026.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {unrefIntervals} = require('./jsdom-timers');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {JSDOM} = require('jsdom');

const APP = path.join(__dirname, '../app');
const source = (file) => {
  const full = path.join(APP, file);
  return fs.readFileSync(full, 'utf8') + '\n//# sourceURL=' + pathToFileURL(full).href;
};
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

// Chrome's limits for chrome.storage.sync (developer.chrome.com, storage API).
const QUOTA_BYTES_PER_ITEM = 8192;
const bytes = (key, value) => Buffer.byteLength(key + JSON.stringify(value), 'utf8');

/** chrome.* with storage that enforces the real per-item sync quota. */
function chromeWithQuota(initial = {}) {
  const sync = {...(initial.sync || {})};
  const local = {...(initial.local || {})};
  const listeners = [];
  const errors = [];
  const runtime = {lastError: undefined, onMessage: {addListener() {}}, id: 'ext'};
  const fire = (changes, area) => listeners.forEach((fn) => fn(changes, area));
  const area = (store, name, limit) => ({
    get(keys, cb) {
      if (typeof keys === 'string') return cb({[keys]: store[keys]});
      if (Array.isArray(keys)) { const out = {}; keys.forEach((k) => { out[k] = store[k]; }); return cb(out); }
      const out = {...(keys || {})};
      Object.keys(store).forEach((k) => { if (!keys || k in keys) out[k] = store[k]; });
      cb(out);
    },
    set(value, cb) {
      for (const [k, v] of Object.entries(value)) {
        if (limit && bytes(k, v) > limit) {
          runtime.lastError = {message: 'Resource::kQuotaBytesPerItem quota exceeded'};
          errors.push(runtime.lastError.message);
          cb && cb();
          runtime.lastError = undefined;
          return;
        }
      }
      const changes = {};
      Object.entries(value).forEach(([k, v]) => { changes[k] = {newValue: v}; store[k] = v; });
      cb && cb();
      fire(changes, name);
    },
    remove(keys, cb) { [].concat(keys).forEach((k) => { delete store[k]; }); cb && cb(); },
  });
  const chrome = {
    runtime,
    i18n: {getMessage: () => ''},
    storage: {
      sync: area(sync, 'sync', QUOTA_BYTES_PER_ITEM),
      local: area(local, 'local', 0),
      onChanged: {addListener(fn) { listeners.push(fn); }},
    },
  };
  return {chrome, sync, local, errors};
}

/** A page with the content script running on `url`. */
function contentScript(url, fake, {textFit} = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', {url, runScripts: 'outside-only'});
  const w = unrefIntervals(dom.window);
  w.chrome = fake.chrome;
  if (textFit) w.textFit = textFit;
  ['scripts/defaults.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/modal.js'].forEach((f) => w.eval(source(f)));
  return {w, dom, label: () => w.document.getElementById('chrome-envmarker')};
}

const rule = (i, over = {}) => ({
  uuid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  name: `ENV ${i}`,
  address: `service-${i}.internal.example.com`,
  color: 'rgba(214, 58, 57, 1)',
  position: 1,
  ...over,
});

// #32 and #15: importing a large list fails with "kQuotaBytesPerItem quota
// exceeded", because every rule lived in one chrome.storage.sync item (8 KB).
test('#32 #15: a list of 400+ rules is saved and keeps working', async () => {
  const rules = Array.from({length: 450}, (_, i) => rule(i));
  assert.ok(bytes('current_state', {env_settings: rules}) > QUOTA_BYTES_PER_ITEM, 'the list is larger than one sync item');
  const fake = chromeWithQuota();
  const w = new JSDOM('', {runScripts: 'outside-only'}).window;
  w.chrome = fake.chrome;
  w.eval(source('scripts/defaults.js'));
  w.eval(source('scripts/util.js'));

  const error = await new Promise((resolve) => w._mergeSettings(rules, [], '', 0, resolve));
  assert.equal(error, undefined, 'the import succeeds');
  assert.deepEqual(fake.errors, []);

  const state = await new Promise((resolve) => w.EnvState.read(w.envmarkerDefaultState(), resolve));
  assert.equal(state.env_settings.length, 450);

  // The label shows on a page matched by the last rule.
  const page = contentScript('https://service-449.internal.example.com/home', fake);
  await flush();
  assert.equal(page.label() && page.label().id, 'chrome-envmarker');
  assert.equal(page.w.CURRENT_CONFIG.name, 'ENV 449');
});

test('#32: a list that fits again goes back to chrome.storage.sync', async () => {
  const fake = chromeWithQuota();
  const w = new JSDOM('', {runScripts: 'outside-only'}).window;
  w.chrome = fake.chrome;
  w.eval(source('scripts/defaults.js'));
  const write = (state) => new Promise((resolve) => w.EnvState.write(state, resolve));
  await write({last_update: 1, env_settings: Array.from({length: 450}, (_, i) => rule(i)), hosted_file: '', auto_import: 0});
  assert.equal(fake.sync.current_state.stored_locally, true);
  assert.equal(fake.local.current_state.env_settings.length, 450);
  await write({last_update: 2, env_settings: [rule(1)], hosted_file: '', auto_import: 0});
  assert.equal(fake.sync.current_state.env_settings.length, 1);
  assert.equal(fake.local.current_state, undefined);
});

// #31: "regex:" never matched a path, because it was tested against the
// hostname only. SaaS environments differ by an id in the path.
test('#31: a regex rule can match the path of the URL', async () => {
  const id = '01974612-ba31-727c-b266-b26051191234';
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'ENV 1', address: 'regex:^http(s)?.*www\\.rootdomain\\.com\\/.*\\/' + id + '\\/.*'}),
  ]}}});
  const match = contentScript(`https://www.rootdomain.com/css/xys/${id}/welcome`, fake);
  await flush();
  assert.equal(match.w.CURRENT_CONFIG && match.w.CURRENT_CONFIG.name, 'ENV 1');
  const other = contentScript('https://www.rootdomain.com/css/xys/identification-code-5678/welcome', fake);
  await flush();
  assert.equal(other.w.CURRENT_CONFIG, undefined);
});

test('#31: regex rules written for the hostname keep working', async () => {
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'DEV', address: 'regex:^dev\\.example\\.com$'}),
  ]}}});
  const page = contentScript('https://dev.example.com/some/path?x=1', fake);
  await flush();
  assert.equal(page.w.CURRENT_CONFIG && page.w.CURRENT_CONFIG.name, 'DEV');
});

// #1: with "host.com" (PROD) listed before "dev.host.com" (DEV), the DEV
// site showed the PROD label: the first matching rule won.
test('#1: the most specific of your own rules wins, whatever the order', async () => {
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'PROD', address: 'host.com'}),
    rule(2, {name: 'DEV', address: 'dev.host.com'}),
  ]}}});
  const dev = contentScript('https://dev.host.com/', fake);
  await flush();
  assert.equal(dev.w.CURRENT_CONFIG.name, 'DEV');
  const prod = contentScript('https://host.com/', fake);
  await flush();
  assert.equal(prod.w.CURRENT_CONFIG.name, 'PROD');
});

// #2: switching projects in single-page apps (Firebase console, Power Apps)
// changes the URL without a page load, and the old label stayed.
test('#2: the label follows pushState navigation in single-page apps', async () => {
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'PROD', address: 'console.example.com/project/prod-example'}),
    rule(2, {name: 'DEV', address: 'console.example.com/project/dev-example'}),
  ]}}});
  const page = contentScript('https://console.example.com/project/dev-example/overview', fake);
  page.w.eval(source('scripts/history-hook.js'));
  await flush();
  assert.equal(page.w.CURRENT_CONFIG.name, 'DEV');
  page.w.history.pushState({}, '', '/project/prod-example/overview');
  await flush();
  assert.equal(page.w.CURRENT_CONFIG.name, 'PROD');
  assert.equal(page.w.document.querySelectorAll('#chrome-envmarker').length, 1);
});

// #26: "Set a static height and width on the target element before using
// textFit!" was thrown into the page console when the label had no size.
test('#26: a textFit failure never reaches the page and the label still shows', async () => {
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'local', address: 'localhost'}),
  ]}}});
  const errors = [];
  const page = contentScript('http://localhost:3000/', fake, {
    textFit: () => { throw new Error('Set a static height and width on the target element before using textFit!'); },
  });
  page.w.addEventListener('error', (e) => errors.push(e.message));
  await flush();
  assert.ok(page.label(), 'the label is drawn');
  assert.deepEqual(errors, []);
});

// #22: the label can hide part of the page. It never takes clicks
// (pointer-events: none on the host); while the pointer is over it, it turns
// almost transparent so what is underneath can be read.
test('#22: the ribbon turns almost transparent while the pointer is over it', async () => {
  const fake = chromeWithQuota({sync: {current_state: {last_update: 1, hosted_file: '', auto_import: 0, env_settings: [
    rule(1, {name: 'PROD', address: 'app.example.com'}),
  ]}}});
  const page = contentScript('https://app.example.com/', fake);
  await flush();
  const {host, ribbon} = page.w.HOVER_TARGET;
  assert.equal(host.style.getPropertyValue('pointer-events'), 'none', 'clicks still go to the page');
  host.getBoundingClientRect = () => ({left: 1000, right: 1290, top: 0, bottom: 100});
  const move = (x, y) => page.w.document.dispatchEvent(new page.w.MouseEvent('mousemove', {clientX: x, clientY: y}));
  move(1100, 40);
  await flush();
  assert.equal(ribbon.style.opacity, '0.15');
  move(200, 400);
  await flush();
  assert.equal(ribbon.style.opacity, '');
});

// Chrome Web Store support, 11/01/2025: the popup header read "Enrivonment
// Marker Extension". The header is the logo now; no text may bring it back.
test('support: no misspelling of "Environment" in any language or page', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const app = path.join(__dirname, '../app');
  const files = [
    ...fs.readdirSync(path.join(app, '_locales')).map((l) => path.join(app, '_locales', l, 'messages.json')),
    ...fs.readdirSync(path.join(app, 'html')).map((f) => path.join(app, 'html', f)),
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const typo of [/Enrivonment/i, /Envrionment/i, /Enviroment/i, /Enviornment/i, /Environmnet/i]) {
      assert.doesNotMatch(text, typo, `${path.relative(app, file)}: ${typo}`);
    }
  }
});
