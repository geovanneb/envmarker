const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

function setup(optionsPage = false) {
  const dom = new JSDOM(optionsPage ? fs.readFileSync(path.join(__dirname, '../app/html/options.html'), 'utf8') : '<body><table><tbody id="tbody"></tbody></table>' +
    ['hosted-file', 'auto-import', 'save', 'more', 'export', 'import', 'btn-import', 'import-status', 'local-import-status', 'notifications-container', 'team-connect', 'team-learn', 'team-status', 'team-optional', 'account-open-app', 'team-rules-edit', 'account-sync', 'account-disconnect', 'account-confirm-no', 'account-confirm-yes', 'tab-local', 'tab-team'].map(id => `<input id="${id}">`).join(''),
    {url: 'https://example.com/#production', runScripts: 'outside-only'});
  const w = dom.window;
  const writes = [];
  const state = {env_settings: [], last_update: 1};
  const local = {};
  w.chrome = {runtime: {onMessage: {addListener(fn) { w.message = fn; }}}, storage: {
    sync: {get(defaults, cb) {cb({current_state: state});}, set(value, cb) {writes.push(value); cb();}},
    local: {get(key, cb) {cb({[key]: local[key]});}, set(value, cb) {Object.assign(local, value); cb && cb();}},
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
  return {w, dom, load, writes, state, local};
}

test('URL validation works without alert in a service worker and rejects unsafe schemes', () => {
  const {w, dom} = setup();
  for (const url of ['https://example.com/rules.json', 'http://localhost:8080/file', 'http://127.0.0.1/a']) assert.equal(w._validateURL(url), true);
  for (const url of ['', 'example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@example.com']) assert.equal(w._validateURL(url), false);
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
  load('scripts/managed.js');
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
  load('scripts/managed.js');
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
  load('scripts/managed.js');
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
