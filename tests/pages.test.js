// Extension pages and service worker, driven through their real HTML and a
// complete chrome.* fake: popup, options, shared helpers, background routing,
// hosted-file import, alarms and remote alert messages.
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
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

const RULE = {uuid: 'r1', name: 'PRODUCTION', address: 'app.example.com', color: 'rgba(214, 58, 57, 1)', fontSize: 'auto', position: 1};

/** A chrome.* fake that records what the page asks for. */
function fakeChrome(over = {}) {
  const calls = {tabs: [], runtime: [], created: [], syncSet: [], localSet: []};
  const sync = {current_state: {env_settings: [RULE], hosted_file: '', auto_import: 0, last_update: 1}, ...(over.sync || {})};
  const local = {...(over.local || {})};
  const listeners = {};
  const tabReplies = over.tabReplies || {};
  const chrome = {
    i18n: {getMessage: (key, subs) => (over.messages && over.messages[key]) ? over.messages[key].replace('$1', subs ? subs[0] : '') : ''},
    runtime: {
      id: 'ext', lastError: undefined,
      sendMessage(message, cb) { calls.runtime.push(message); cb && cb(over.runtimeReply ? over.runtimeReply(message) : {state: null}); },
      onMessage: {addListener(fn) { listeners.message = fn; }},
      onInstalled: {addListener(fn) { listeners.installed = fn; }},
      onStartup: {addListener(fn) { listeners.startup = fn; }},
      openOptionsPage: over.noOptionsPage ? undefined : () => { calls.openedOptions = true; },
      getURL: (p) => 'chrome-extension://ext/' + p,
      getManifest: () => over.manifest || {manifest_version: 3},
    },
    tabs: {
      query(q, cb) { cb(over.noTab ? [] : [{id: 7, url: over.tabUrl || 'https://app.example.com/'}]); },
      sendMessage(id, message, cb) {
        calls.tabs.push(message);
        if (over.tabError) { chrome.runtime.lastError = {message: 'no receiver'}; cb && cb(undefined); chrome.runtime.lastError = undefined; return; }
        const reply = tabReplies[message.action];
        cb && cb(typeof reply === 'function' ? reply(message) : reply);
      },
      create(o) { calls.created.push(o.url); },
    },
    storage: {
      sync: {
        get(defaults, cb) {
          if (typeof defaults === 'string') return cb({[defaults]: sync[defaults]});
          cb({...defaults, ...sync});
        },
        set(value, cb) { calls.syncSet.push(value); Object.assign(sync, value); cb && cb(); },
      },
      local: {
        get(keys, cb) { const out = {}; [].concat(keys).forEach((k) => { out[k] = local[k]; }); cb(out); },
        set(value, cb) { calls.localSet.push(value); Object.assign(local, value); cb && cb(); },
      },
      onChanged: {addListener(fn) { listeners.storage = fn; }},
    },
    alarms: {created: [], create(name, o) { this.created.push([name, o.periodInMinutes]); }, onAlarm: {addListener(fn) { listeners.alarm = fn; }}},
  };
  return {chrome, calls, sync, local, listeners};
}

function openPage(htmlFile, scripts, fake, {beforeScripts} = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(APP, htmlFile), 'utf8'), {url: 'chrome-extension://ext/' + htmlFile, runScripts: 'outside-only'});
  const w = dom.window;
  w.chrome = fake.chrome;
  w.jscolor = {presets: {}, installed: 0, install() { this.installed++; }};
  w.close = () => { w.closed = true; };
  if (beforeScripts) beforeScripts(w);
  scripts.forEach((f) => w.eval(source(f)));
  return {w, dom, $: (id) => w.document.getElementById(id)};
}

const POPUP = ['scripts/defaults.js', 'scripts/util.js', 'scripts/env.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/whatsnew.js', 'scripts/popup.js'];
const OPTIONS = ['scripts/defaults.js', 'scripts/util.js', 'scripts/env.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/whatsnew.js', 'scripts/reminder.js', 'scripts/rulelist.js', 'scripts/options.js'];

// --- popup ---------------------------------------------------------------------

test('popup: closing the flag hides the offer and help in the open popup', async () => {
  const fake = fakeChrome({local: {team_launch_enabled: true}});
  const {dom, $} = openPage('html/popup.html', POPUP, fake);
  await flush();
  assert.equal($('team-promo').hidden, false);
  fake.local.team_launch_enabled = false;
  fake.listeners.storage({team_launch_enabled: {newValue: false}}, 'local');
  assert.equal($('team-promo').hidden, true);
  assert.equal($('help-link').hidden, true);
  dom.window.close();
});

test('popup: a page with a local rule fills the quick configuration for editing', async () => {
  const fake = fakeChrome({messages: {__Save__: 'Save', __HideLabel__: 'Hide Label', __ToggleHint__: 'Show or hide.'},
    sync: {current_state: {env_settings: [{...RULE, fontSize: '20px', position: '5'}], hosted_file: '', auto_import: 0}},
    tabReplies: {isDisabled: {isDisabled: false}}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  // _i18n runs inside set_initial_config: the async tab reply lands after it.
  w.set_initial_config();
  assert.equal($('name').value, 'PRODUCTION');
  assert.equal($('fontSize').value, '20px');
  assert.equal($('position').value, '5');
  assert.equal($('add').value, 'Save');
  assert.equal($('popup-button').style.display, 'block');
  assert.equal($('popup-text').innerText, 'Show or hide.');
  assert.equal(w.document.querySelector('.preview-box').getAttribute('data-position'), '5');
  assert.equal(w.jscolor.installed, 1);
  // The page script is never asked for the rule any more.
  assert.equal(fake.calls.tabs.some((m) => m.action === 'getConfig'), false);
  dom.window.close();
});

test('popup: a page without a rule suggests one from the domain', () => {
  const fake = fakeChrome({tabUrl: 'https://qa.example.com/login', tabReplies: {isDisabled: {isDisabled: 'notSet'}},
    messages: {__ToggleNotPossible__: 'Not configured.'}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_button_label();
  w.set_default_values();
  assert.equal($('address').value, 'qa.example.com');
  assert.equal($('name').value, 'QAEXAMPLECOM');
  assert.match($('color').value, /^rgba\(/);
  assert.match($('uuid').value, /^[0-9a-f-]{36}$/);
  assert.equal($('popup-button').style.display, 'none');
  assert.equal($('popup-text').innerText, 'Not configured.');
  dom.window.close();
});

// Feedback 27/11/2026 (5.2): opening the popup while the page was still
// loading showed only the account block; reopening showed Quick Setup. The
// page script is injected when the page finishes loading, and the popup
// depended on it.
test('popup: Quick Setup is there on the first open even before the page script answers', () => {
  const fake = fakeChrome({tabUrl: 'https://new.example.net/', tabError: true,
    local: {managed_state: CONNECTED()}, messages: {__ToggleNotPossible__: 'Not configured.'}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_initial_config();
  assert.notEqual($('quick-configuration').style.display, 'none');
  assert.equal($('quick-configuration').hidden, false);
  assert.equal($('address').value, 'new.example.net');
  assert.equal($('error-message').innerText || '', '');
  // Only hiding the label needs the page script.
  assert.equal($('popup-button').style.display, 'none');
  assert.equal($('team-section').hidden, false);
  dom.window.close();
});

test('popup: saving writes the rule to storage and keeps the others; toggling flips the button label', async () => {
  let hidden = false;
  const fake = fakeChrome({messages: {__ShowLabel__: 'Show Label', __HideLabel__: 'Hide Label'},
    tabReplies: {isDisabled: () => ({isDisabled: hidden}), toggle: () => { hidden = !hidden; return true; }}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  $('uuid').value = 'u9'; $('name').value = 'QA'; $('address').value = 'qa.test'; $('color').value = 'rgba(1, 2, 3, 1)';
  $('fontSize').value = '30px'; $('position').value = '2';
  w.saveData();
  const saved = fake.calls.syncSet.at(-1).current_state.env_settings;
  assert.deepEqual(saved.map((r) => r.uuid), ['r1', 'u9']);
  assert.deepEqual(JSON.parse(JSON.stringify(saved[1])), {uuid: 'u9', name: 'QA', address: 'qa.test', color: 'rgba(1, 2, 3, 1)', fontSize: '30px', position: '2'});
  assert.equal(w.closed, true);
  w.toggle_label();
  assert.equal($('popup-button').innerText, 'Show Label');
  dom.window.close();
});

test('popup: a refused save keeps the popup open and says so; the next good one closes it', () => {
  const fake = fakeChrome({messages: {__ErrorUpdating__: 'Error updating!'}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  $('uuid').value = 'u9'; $('name').value = 'QA'; $('address').value = 'qa.test'; $('color').value = 'rgba(1, 2, 3, 1)';
  const set = fake.chrome.storage.sync.set;
  fake.chrome.storage.sync.set = (value, cb) => { fake.chrome.runtime.lastError = {message: 'quota exceeded'}; cb(); fake.chrome.runtime.lastError = undefined; };
  assert.equal($('save-error').hidden, true);
  w.saveData();
  assert.equal($('save-error').hidden, false);
  assert.equal($('save-error').getAttribute('role'), 'alert');
  assert.notEqual(w.closed, true);
  fake.chrome.storage.sync.set = set;
  w.saveData();
  assert.equal($('save-error').hidden, true);
  assert.equal(w.closed, true);
  dom.window.close();
});

test('popup: pages the extension cannot reach show one clear message', () => {
  for (const over of [{noTab: true}, {tabUrl: 'chrome://extensions/'}, {tabUrl: 'chrome-extension://abc/page.html'}]) {
    const fake = fakeChrome({...over, tabError: true, messages: {__EnvMarkerNotAvailableError__: 'Not available on this page.'}});
    const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
    w.set_button_label();
    w.set_default_values();
    w.toggle_label();
    assert.equal($('error-message').innerText, 'Not available on this page.');
    assert.equal($('quick-configuration').style.display, 'none');
    assert.equal($('hide-show').style.display, 'none');
    dom.window.close();
  }
});

test('popup: the configuration link opens the options page (or its URL as a fallback)', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/popup.html', POPUP, fake);
  w.open_configuration();
  assert.equal(fake.calls.openedOptions, true);
  dom.window.close();
  const bare = fakeChrome({noOptionsPage: true});
  const page = openPage('html/popup.html', POPUP, bare);
  let opened = null;
  page.w.open = (url) => { opened = url; };
  page.w.open_configuration();
  assert.equal(opened, 'chrome-extension://ext/options.html');
  page.dom.window.close();
});

test('popup: team actions open the web app and sync through the service worker', () => {
  const connected = {status: 'ok', uid: 'u1', config: null, syncedAt: Date.now()};
  const fake = fakeChrome({runtimeReply: () => ({state: connected}), local: {managed_state: connected}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.load_team_status();
  assert.equal($('team-section').hidden, false);
  w.connect_team({preventDefault() {}});
  assert.equal(fake.calls.created.at(-1), 'https://app.environmentmarker.io/extension/connect');
  assert.equal(w.closed, true);
  w.open_web_app({preventDefault() {}});
  assert.equal(fake.calls.created.at(-1), 'https://app.environmentmarker.io/dashboard');
  w.sync_now();
  assert.equal(fake.calls.runtime.at(-1).action, 'syncManaged');
  assert.equal($('sync-now').disabled, false);
  w.see_team_rules({preventDefault() {}});
  assert.equal(fake.calls.created.at(-1), 'chrome-extension://ext/html/options.html#team', 'disconnect lives there, with its confirmation');
  dom.window.close();
});

test('popup: a revoked session offers Reconnect instead of Sync now', () => {
  const fake = fakeChrome();
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.render_team_status({status: 'error', uid: 'u1', config: null, lastError: 'Access was revoked'});
  assert.equal($('connect').hidden, false);
  assert.equal($('account-email').hidden, true);
  assert.equal($('sync-now').hidden, true);
  assert.match($('team-status').textContent, /revoked/);
  dom.window.close();
});

test('popup: a dismissed team card stays dismissed on the next open', () => {
  const fake = fakeChrome({local: {team_promo_dismissed: true, team_launch_enabled: true}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.load_team_status();
  assert.equal($('team-promo').hidden, true);
  assert.equal($('team-cta').hidden, false);
  dom.window.close();
});

test('popup: the full start-up wires links, the dismiss label and alert messages', () => {
  const fake = fakeChrome({messages: {__TeamNotNow__: 'Agora não'}, sync: {alert_messages: [{type: 'warning', content: 'Heads up'}]},
    tabReplies: {isDisabled: {isDisabled: false}, getConfig: {}}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_initial_config();
  assert.equal($('team-promo-dismiss').getAttribute('aria-label'), 'Agora não');
  assert.equal($('team-learn').href, 'https://environmentmarker.io/?utm_source=extension&utm_medium=popup_card&utm_campaign=team_trial');
  assert.equal($('notifications-container').querySelector('.alert-warning').textContent, 'Heads up');
  dom.window.close();
});

// --- options ---------------------------------------------------------------------

test('options: stored rules render as rows and saving writes them back (with 1/0 auto import)', () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [RULE, {...RULE, uuid: 'r2', name: 'QA', color: '00ff00', position: 5}], hosted_file: 'https://example.com/rules.json', auto_import: 1}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  const rows = w.document.querySelectorAll('#tbody tr:not(.reminder-row)');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].querySelector('.color').value, 'rgba(0, 255, 0, 1.00)');
  assert.equal(rows[1].querySelector('.position').value, '5');
  assert.equal(rows[0].querySelector('.name').getAttribute('aria-label'), 'Name');
  assert.equal($('hosted-file').value, 'https://example.com/rules.json');
  assert.equal($('auto-import').checked, true);
  rows[0].querySelector('.name').value = 'PROD';
  w.save_options();
  const saved = fake.calls.syncSet.at(-1).current_state;
  assert.equal(saved.env_settings.length, 2);
  assert.equal(saved.env_settings[0].name, 'PROD');
  assert.equal(saved.auto_import, 1);
  assert.ok($('status').classList.contains('success'));
  dom.window.close();
});

test('options: adding a rule appends an editable row with a preview', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  w.add_more();
  const rows = w.document.querySelectorAll('#tbody tr:not(.reminder-row)');
  assert.equal(rows.length, 2);
  const row = rows[1];
  assert.match(row.querySelector('.color').value, /^rgba\(/);
  row.querySelector('.position').value = '3';
  row.querySelector('.position').dispatchEvent(new w.Event('change'));
  assert.equal(row.querySelector('.position-preview').getAttribute('data-position'), '3');
  row.querySelector('.color').value = 'ff0000';
  row.querySelector('.color').dispatchEvent(new w.Event('change'));
  assert.match(row.querySelector('.position-preview').style.getPropertyValue('--preview-color'), /rgba\(255, 0, 0/);
  dom.window.close();
});

test('options: export downloads the current rules as JSON', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  let clicked = null;
  w.HTMLAnchorElement.prototype.click = function() { clicked = this; };
  w.exportSettings();
  assert.equal(clicked.getAttribute('download'), 'envmarker.json');
  const json = decodeURIComponent(clicked.getAttribute('href').replace('data:text/plain;charset=utf-8,', ''));
  assert.equal(JSON.parse(json)[0].uuid, 'r1');
  dom.window.close();
});

function importFile(w, text) {
  const file = text === null ? undefined : new w.File([text], 'rules.json', {type: 'application/json'});
  w.importSettings({target: {files: file ? [file] : []}});
}

test('options: local import merges a valid file, refuses invalid ones without writing', async () => {
  const fake = fakeChrome();
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush(); // DOMContentLoaded restores the stored settings first
  importFile(w, null);
  assert.ok($('local-import-status').classList.contains('error'));
  importFile(w, 'not json');
  await flush(20);
  assert.ok($('local-import-status').classList.contains('error-parsing-json'));
  importFile(w, JSON.stringify([{uuid: 'x', name: '"><img src=x>', address: 'a', color: 'red;x', position: 1}]));
  await flush(20);
  assert.equal(fake.calls.syncSet.length, 0);
  $('auto-import').checked = true;
  importFile(w, JSON.stringify([{uuid: 'n1', name: 'NEW', address: 'new.test', color: 'rgba(1, 2, 3, 0.5)', fontSize: '20px', position: 5}]));
  await flush(20);
  const saved = fake.calls.syncSet.at(-1).current_state;
  assert.equal(JSON.stringify(saved.env_settings.map((r) => r.uuid).sort()), JSON.stringify(['n1', 'r1']));
  assert.equal(saved.auto_import, 1, 'stored as 1/0, never a boolean');
  assert.ok($('local-import-status').classList.contains('success'));
  dom.window.close();
});

test('options: hosted import validates the URL, merges on success and restores controls on failure', async () => {
  const fake = fakeChrome();
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush(); // DOMContentLoaded restores the stored settings first
  $('hosted-file').value = 'javascript:alert(1)';
  w.importHostedFile();
  assert.ok($('import-status').classList.contains('error-url'));
  assert.equal($('btn-import').disabled, false);

  $('hosted-file').value = 'https://example.com/rules.json';
  w.fetch = async () => ({ok: false, json: async () => []});
  w.importHostedFile();
  await flush();
  assert.ok($('import-status').classList.contains('error'));
  assert.equal($('hosted-file').disabled, false);

  w.fetch = async () => ({ok: true, json: async () => [{uuid: 'h1', name: 'HOSTED', address: 'h.test', color: '#00ff00', position: 2}]});
  w.importHostedFile();
  await flush();
  const saved = fake.calls.syncSet.at(-1).current_state;
  assert.ok(saved.env_settings.some((r) => r.uuid === 'h1'));
  assert.equal(saved.hosted_file, 'https://example.com/rules.json');
  assert.ok($('import-status').classList.contains('success'));
  dom.window.close();
});

const TEAM_CONFIG = (over = {}) => ({
  schemaVersion: 1, configVersion: 'v1', generatedAt: Date.now(), expiresAt: Date.now() + 600000, uid: 'u1',
  account: {email: 'dev@acme.test'},
  organizations: [{orgId: 'acme', name: 'Acme', projects: [
    {projectId: 'web', name: 'Web', rules: [
      {ruleId: 'p', name: 'PROD', address: 'app.acme.test', color: 'd63a39', position: 1},
      {ruleId: 'q', name: 'QA', address: 'regex:^qa\\.', color: '1f7a3d', position: 3},
    ]},
    {projectId: 'empty', name: 'Empty', rules: []},
  ]}],
  ...over,
});
const CONNECTED = (over = {}) => ({status: 'ok', uid: 'u1', config: TEAM_CONFIG(), syncedAt: Date.now(), lastError: null, ...over});

test('options before launch: no account means no team offer and no help link', async () => {
  const fake = fakeChrome();
  const {$, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  assert.equal($('team-section').hidden, true);
  assert.equal($('help-link').hidden, true);
  assert.equal($('account-card').hidden, true);
  assert.equal($('panel-local').hidden, false);
  dom.window.close();
});

test('options: the launch flag turning on shows the offer without reopening the page', async () => {
  const fake = fakeChrome();
  const {$, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  fake.listeners.storage({team_launch_enabled: {newValue: true}}, 'local');
  assert.equal($('team-section').hidden, false);
  assert.equal($('help-link').hidden, false);
  dom.window.close();
});

test('options without an account: one page as in the community version, no tabs, the optional offer', async () => {
  const fake = fakeChrome({local: {team_launch_enabled: true}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  assert.equal($('rule-tabs').hidden, true);
  assert.equal($('account-card').hidden, true);
  assert.equal($('team-section').hidden, false);
  assert.equal($('panel-local').hidden, false);
  assert.equal($('panel-local').getAttribute('role'), null);
  assert.equal($('panel-team').hidden, true);
  assert.equal($('local-hint').hidden, true);
  let opened = null;
  w.open = (url) => { opened = url; };
  $('team-connect').dispatchEvent(new w.MouseEvent('click', {cancelable: true}));
  assert.equal(opened, 'https://app.environmentmarker.io/extension/connect');
  dom.window.close();
});

test('options: a revoked browser can reconnect without a misleading connected status', async () => {
  const state = CONNECTED({status: 'error', config: null, reason: 'not_connected'});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fakeChrome({local: {managed_state: state}}));
  await flush();
  assert.equal($('account-email').hidden, true);
  assert.equal($('account-sync').hidden, true);
  assert.equal($('account-reconnect').hidden, false);
  let opened;
  w.open = (url) => { opened = url; };
  $('account-reconnect').click();
  assert.equal(opened, 'https://app.environmentmarker.io/extension/connect');
  w.render_team_section(CONNECTED());
  assert.equal($('account-email').hidden, false);
  assert.equal($('account-sync').hidden, false);
  assert.equal($('account-reconnect').hidden, true);
  dom.window.close();
});

test('options with an account: who is connected, and two tabs that say who owns each rule', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}, messages: {}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  assert.equal($('account-card').hidden, false);
  assert.match($('account-email').textContent, /dev@acme\.test/);
  assert.match($('account-status').textContent, /2 team rules active/);
  assert.equal($('team-section').hidden, true);
  assert.equal($('rule-tabs').hidden, false);
  assert.match($('count-local').textContent, /\(1\)/);
  assert.match($('count-team').textContent, /Acme.*\(2\)/);
  assert.equal($('tab-local').getAttribute('aria-selected'), 'true');
  assert.equal($('panel-local').getAttribute('role'), 'tabpanel');
  assert.equal($('panel-team').hidden, true);
  assert.equal($('local-hint').hidden, false);

  // Team tab: read-only, grouped by team and project, regex explained.
  $('tab-team').click();
  assert.equal($('panel-team').hidden, false);
  assert.equal($('panel-local').hidden, true);
  const groups = [...w.document.querySelectorAll('.team-rules-group h3')].map((h) => h.textContent);
  assert.deepEqual(JSON.parse(JSON.stringify(groups)), ['Acme · Web']);
  const rows = [...w.document.querySelectorAll('.team-rules-table tbody tr')].map((r) => r.textContent);
  assert.match(rows[0], /PROD.*URL contains app\.acme\.test/);
  assert.match(rows[1], /QA.*Hostname or URL matches \^qa/);
  assert.equal($('panel-team').querySelector('input, select:not(.team-corner-picker), button.delete'), null,
    'nothing editable but each person’s own corner');
  assert.equal($('team-rules-empty').hidden, true);

  // Keyboard: arrows move between tabs (ARIA tabs pattern).
  $('tab-team').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}));
  assert.equal($('tab-local').getAttribute('aria-selected'), 'true');
  assert.equal($('tab-team').tabIndex, -1);
  $('tab-local').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'End', bubbles: true}));
  assert.equal($('tab-team').getAttribute('aria-selected'), 'true');

  // Adding a local rule updates its count.
  $('tab-local').click();
  w.add_more();
  assert.match($('count-local').textContent, /\(2\)/);
  dom.window.close();
});

test('options: team rules look read-only and send people to the web app to edit them', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  $('tab-team').click();
  const panel = $('panel-team');
  assert.match($('tab-team').textContent, /read-only/, 'screen readers hear it on the tab');
  assert.ok($('tab-team').querySelector('.icon-lock'));
  assert.match(panel.querySelector('.badge-readonly').textContent, /Read-only/);
  assert.match(panel.querySelector('.readonly-banner').textContent, /can’t change these rules here/);
  // The only control is each person's own corner (01/12/2026), never the rule.
  assert.equal(panel.querySelector('input, select:not(.team-corner-picker), textarea, [contenteditable], button.delete'), null);
  const link = panel.querySelector('.team-rules-group-header a');
  assert.equal(link.href, 'https://app.environmentmarker.io/orgs/acme/projects/web');
  assert.equal(link.target, '_blank');
  assert.match(link.getAttribute('aria-label'), /Edit in the web app: Acme · Web/);
  // Saving local rules never picks up the team table's rows.
  $('tab-local').click();
  w.save_options();
  const saved = fake.calls.syncSet.at(-1).current_state.env_settings;
  assert.equal(JSON.stringify(saved.map((r) => r.name)), JSON.stringify(['PRODUCTION']));
  dom.window.close();
});

test('options: team rules show the frame and a fixed font size like local ones', async () => {
  const config = TEAM_CONFIG();
  config.organizations[0].projects[0].rules = [
    {ruleId: 'f', name: 'FRAME', address: 'a.test', color: 'd63a3980', position: 5, fontSize: null},
    {ruleId: 's', name: 'SIZED', address: 'b.test', color: '1f7a3d', position: 2, fontSize: 25},
  ];
  const fake = fakeChrome({local: {managed_state: CONNECTED({config})}, messages: {}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  $('tab-team').click();
  const cells = [...w.document.querySelectorAll('.team-rules-table tbody tr')].map((r) => r.lastElementChild);
  assert.equal(cells[0].textContent, 'Frame');
  assert.equal(cells[1].querySelector('select').options[0].textContent, 'Team’s corner (Top left)');
  assert.equal(cells[1].querySelector('span').textContent, ' · 25px');
  assert.equal(w.document.querySelector('.rule-chip').style.backgroundColor, 'rgba(214, 58, 57, 0.5)');
  dom.window.close();
});

test('options: #team on an already open page switches to the team tab', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  assert.equal($('tab-local').getAttribute('aria-selected'), 'true');
  w.location.hash = '#team';
  await flush();
  assert.equal($('tab-team').getAttribute('aria-selected'), 'true');
  dom.window.close();
});

test('options: #team opens the team tab directly (link from the popup)', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}});
  const dom = new JSDOM(fs.readFileSync(path.join(APP, 'html/options.html'), 'utf8'), {url: 'chrome-extension://ext/html/options.html#team', runScripts: 'outside-only'});
  const w = dom.window;
  w.chrome = fake.chrome;
  w.jscolor = {presets: {}, install() {}};
  OPTIONS.forEach((f) => w.eval(source(f)));
  await flush();
  assert.equal(w.document.getElementById('tab-team').getAttribute('aria-selected'), 'true');
  dom.window.close();
});

test('options: an empty team and expired team rules are explained, not silent', async () => {
  const empty = CONNECTED({config: TEAM_CONFIG({organizations: []})});
  let page = openPage('html/options.html', OPTIONS, fakeChrome({local: {managed_state: empty}}));
  await flush();
  assert.equal(page.$('team-rules-empty').hidden, false);
  assert.match(page.$('count-team').textContent, /\(0\)/);
  page.dom.window.close();

  // Past the server's expiry AND the 7-day offline grace since the last sync.
  const expired = CONNECTED({config: TEAM_CONFIG({expiresAt: Date.now() - 1}), syncedAt: Date.now() - 8 * 24 * 60 * 60 * 1000});
  page = openPage('html/options.html', OPTIONS, fakeChrome({local: {managed_state: expired}}));
  await flush();
  assert.match(page.$('team-rules-status').textContent, /expired/i);
  assert.equal(page.$('team-rules-status').className, 'status-warning');
  page.dom.window.close();
});

test('options: disconnecting asks first, can be cancelled, then goes through the service worker', async () => {
  const fake = fakeChrome({local: {team_launch_enabled: true, managed_state: CONNECTED()}, runtimeReply: (m) => ({state: m.action === 'disconnectExtension' ? {status: 'signed_out', uid: null} : CONNECTED()})});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  $('account-disconnect').click();
  assert.equal($('account-confirm').hidden, false);
  assert.equal(w.document.activeElement, $('account-confirm-no'), 'focus lands on the safe choice');
  assert.equal(fake.calls.runtime.length, 0);
  $('account-confirm-no').click();
  assert.equal($('account-confirm').hidden, true);
  assert.equal(w.document.activeElement, $('account-disconnect'));
  $('account-disconnect').click();
  $('account-confirm-yes').click();
  assert.equal(fake.calls.runtime.at(-1).action, 'disconnectExtension');
  assert.equal($('account-card').hidden, true);
  assert.equal($('rule-tabs').hidden, true);
  assert.equal($('team-section').hidden, false);
  dom.window.close();
});

test('options: sync now, open the app, and a silent service worker is reported', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}, runtimeReply: () => ({state: CONNECTED()})});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  $('account-sync').click();
  assert.equal(fake.calls.runtime.at(-1).action, 'syncManaged');
  assert.equal($('account-sync').disabled, false);
  let opened = null;
  w.open = (url) => { opened = url; };
  $('account-open-app').dispatchEvent(new w.MouseEvent('click', {cancelable: true}));
  assert.equal(opened, 'https://app.environmentmarker.io/dashboard');
  $('team-rules-edit').dispatchEvent(new w.MouseEvent('click', {cancelable: true}));
  assert.equal(opened, 'https://app.environmentmarker.io/dashboard');
  // The reason is shown, so a failure can be diagnosed.
  fake.chrome.runtime.sendMessage = (m, cb) => {
    fake.chrome.runtime.lastError = {message: 'Could not establish connection. Receiving end does not exist.'};
    cb(undefined);
    fake.chrome.runtime.lastError = undefined;
  };
  $('account-sync').click();
  assert.match($('account-status').textContent, /did not respond.*Receiving end does not exist/);
  dom.window.close();
});

// Found 25/11/2026: "Disconnect this browser" failed with "The extension
// did not respond" when the service worker did not answer.
test('options: when the service worker does not answer, disconnecting still works from the page', async () => {
  const fake = fakeChrome({local: {team_launch_enabled: true, managed_state: CONNECTED(), connection: {uid: 'u1', token: 'emx_tok'}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  const revoked = [];
  w.fetch = async (url, init) => { revoked.push(init.headers.Authorization); return {ok: true}; };
  fake.chrome.runtime.sendMessage = (m, cb) => {
    fake.chrome.runtime.lastError = {message: 'Receiving end does not exist.'};
    cb(undefined);
    fake.chrome.runtime.lastError = undefined;
  };
  $('account-disconnect').click();
  $('account-confirm-yes').click();
  await flush();
  assert.deepEqual(revoked, ['Bearer emx_tok']);
  assert.equal(fake.local.connection, null);
  assert.equal(fake.local.managed_state.status, 'signed_out');
  assert.equal($('account-card').hidden, true);
  assert.equal($('team-section').hidden, false);
  assert.equal($('account-confirm-yes').disabled, false);
  dom.window.close();
});

test('options: offline and no service worker: the session is still wiped', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED(), connection: {uid: 'u1', token: 'emx_tok'}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  w.fetch = async () => { throw new TypeError('Failed to fetch'); };
  fake.chrome.runtime.sendMessage = (m, cb) => cb(undefined);
  $('account-disconnect').click();
  $('account-confirm-yes').click();
  await flush();
  assert.equal(fake.local.connection, null);
  assert.equal($('account-card').hidden, true);
  dom.window.close();
});

test('options: if even the page cannot disconnect, the reason is shown and nothing changes', async () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED(), connection: {uid: 'u1', token: 'emx_tok'}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  w.fetch = async () => ({ok: true});
  fake.chrome.runtime.sendMessage = (m, cb) => cb(undefined);
  fake.chrome.storage.local.set = (value, cb) => {
    fake.chrome.runtime.lastError = {message: 'QUOTA_BYTES quota exceeded'};
    cb();
    fake.chrome.runtime.lastError = undefined;
  };
  $('account-disconnect').click();
  $('account-confirm-yes').click();
  await flush();
  assert.match($('account-status').textContent, /did not respond.*QUOTA_BYTES/);
  assert.equal($('account-card').hidden, false);
  assert.equal($('account-confirm-yes').disabled, false);
  dom.window.close();
});

test('options: storage changes refresh the rules and the account', async () => {
  const fake = fakeChrome();
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  fake.sync.current_state = {env_settings: [RULE, {...RULE, uuid: 'r3'}]};
  fake.listeners.storage({current_state: {}}, 'sync');
  assert.equal(w.document.querySelectorAll('#tbody tr:not(.reminder-row)').length, 2);
  fake.listeners.storage({managed_state: {newValue: CONNECTED()}}, 'local');
  assert.equal($('account-card').hidden, false);
  assert.match($('count-local').textContent, /\(2\)/);
  dom.window.close();
});

test('popup: shows the connected account and links to the team tab', () => {
  const fake = fakeChrome({local: {managed_state: CONNECTED()}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.load_team_status();
  assert.equal($('account-email').hidden, false);
  assert.match($('account-email').textContent, /dev@acme\.test/);
  $('see-team-rules').click();
  assert.equal(fake.calls.created.at(-1), 'chrome-extension://ext/html/options.html#team');
  w.render_team_status({status: 'ok', uid: 'u1', config: TEAM_CONFIG({account: undefined}), syncedAt: Date.now()});
  assert.match($('account-email').textContent, /Connected to your team account/);
  dom.window.close();
});

// --- shared helpers ---------------------------------------------------------------

test('util: translation fallback, uuid, color conversion and rule lookup', () => {
  const fake = fakeChrome({messages: {__Known__: 'Translated'}});
  const {w, dom} = openPage('html/popup.html', ['scripts/util.js'], fake);
  assert.equal(w._t('__Known__', 'fallback'), 'Translated');
  assert.equal(w._t('__Missing__', 'fallback'), 'fallback');
  assert.match(w.uuidv4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(w.hexToRgba('#f00'), 'rgba(255, 0, 0, 1.00)');
  assert.equal(w.hexToRgba('00ff0080'), 'rgba(0, 255, 0, 0.50)');
  assert.equal(w.hexToRgba('0000ff'), 'rgba(0, 0, 255, 1.00)');
  assert.throws(() => w.hexToRgba('12345'));
  assert.equal(w._get_index('b', [{uuid: 'a'}, {uuid: 'b'}]), 1);
  dom.window.close();
});

test('util: _i18n translates text and submit buttons, leaves untranslated keys alone', () => {
  const fake = fakeChrome({messages: {__Add__: 'Adicionar', __Name__: 'Nome'}});
  const {w, $, dom} = openPage('html/popup.html', ['scripts/util.js'], fake);
  w._i18n();
  assert.equal($('add').value, 'Adicionar');
  assert.equal(w.document.querySelector('label[for="name"]').textContent, 'Nome');
  assert.equal(w.document.querySelector('label[for="address"]').textContent.includes('regex'), true);
  dom.window.close();
});

test('util: remote alert messages keep only text, emphasis and https links', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/popup.html', ['scripts/util.js'], fake);
  const box = w._updateAlertMessages([
    {type: 'danger', content: 'Hi <b>there</b> <img src=x onerror="alert(1)"><script>alert(1)</script>' +
      '<a href="javascript:alert(1)">bad</a> <a href="https://environmentmarker.io/news">news</a><iframe src="https://x"></iframe><form>f</form>'},
    {type: 'evil" onclick="x', content: 'typed'},
    {type: 'info', content: 42},
    null,
  ]);
  const alerts = box.querySelectorAll('[role="alert"]');
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].className, 'alert alert-danger');
  assert.equal(alerts[0].querySelector('b').textContent, 'there');
  assert.equal(alerts[0].querySelector('img, script, iframe, form'), null);
  const links = alerts[0].querySelectorAll('a');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://environmentmarker.io/news');
  assert.equal(links[0].target, '_blank');
  assert.match(links[0].rel, /noopener/);
  assert.match(alerts[0].textContent, /bad/);
  assert.equal(alerts[1].className, 'alert alert-info');
  assert.equal(w._updateAlertMessages(undefined).children.length, 0);
  dom.window.close();
});

test('util: color picker helpers delegate to jscolor', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/popup.html', ['scripts/util.js'], fake);
  w.initialize_colorpicker();
  assert.equal(w.jscolor.presets.default.format, 'rgba');
  w.add_colorpicker(w.document.body);
  assert.equal(w.jscolor.installed, 1);
  dom.window.close();
});

// --- service worker ----------------------------------------------------------------

function worker(fake, {firebaseConfig = 'null', firebase} = {}) {
  const dom = new JSDOM('', {url: 'chrome-extension://ext/', runScripts: 'outside-only'});
  const w = dom.window;
  w.chrome = fake.chrome;
  if (firebase) w.firebase = firebase;
  w.importScripts = (...files) => files.filter((f) => !f.includes('/libs/')).forEach((f) => w.eval(source(f)));
  w.eval(source('background.js').replaceAll('%%FIREBASE_CONFIG%%', firebaseConfig));
  return {w, dom};
}

test('worker: install and start-up schedule both alarms and sync team rules', async () => {
  const fake = fakeChrome();
  const {dom} = worker(fake);
  fake.listeners.installed();
  assert.deepEqual(fake.chrome.alarms.created, [['auto_import', 1], ['remote_config', 60], ['managed_sync', 5]]);
  await flush();
  assert.equal(fake.local.managed_state.status, 'signed_out', 'no account: nothing is fetched');
  fake.listeners.startup();
  await flush();
  dom.window.close();
});

test('worker: the hosted file is imported only when auto import is on and the download works', async () => {
  const fake = fakeChrome();
  const {w, dom} = worker(fake);
  let fetched = 0;
  w.fetch = async () => { fetched++; return {ok: true, json: async () => [{uuid: 'h1', name: 'H', address: 'h.test', color: '00ff00', position: 1}]}; };
  fake.listeners.alarm({name: 'auto_import'});
  await flush();
  assert.equal(fetched, 0, 'auto import off by default');

  fake.sync.current_state = {env_settings: [RULE], hosted_file: 'https://example.com/r.json', auto_import: 1};
  fake.listeners.alarm({name: 'auto_import'});
  await flush();
  assert.equal(fetched, 1);
  assert.ok(fake.calls.syncSet.at(-1).current_state.env_settings.some((r) => r.uuid === 'h1'));

  const writes = fake.calls.syncSet.length;
  w.fetch = async () => ({ok: false, json: async () => []});
  fake.listeners.alarm({name: 'auto_import'});
  await flush();
  assert.equal(fake.calls.syncSet.length, writes, 'a failed download changes nothing');
  fake.listeners.alarm({name: 'managed_sync'});
  await flush();
  dom.window.close();
});

test('worker: messages are routed only from this extension, and popup-only actions refuse tabs', async () => {
  const fake = fakeChrome();
  const {dom} = worker(fake);
  const send = (request, sender) => new Promise((resolve) => {
    const async = fake.listeners.message(request, sender, resolve);
    if (!async) resolve('ignored');
  });
  assert.equal(await send({action: 'syncManaged'}, {id: 'other'}), 'ignored');
  assert.equal(await send(null, {id: 'ext'}), 'ignored');
  const site = {id: 'ext', tab: {id: 1}, url: 'https://evil.test/'};
  const popup = {id: 'ext', url: 'chrome-extension://ext/html/popup.html'};
  // Bug found in the e2e suite (25/11/2026): the popup opened in a tab was
  // refused silently because the check was "no tab", not "extension page".
  const popupInTab = {id: 'ext', tab: {id: 2}, url: 'chrome-extension://ext/html/popup.html'};
  assert.equal(await send({action: 'syncManaged'}, site), 'ignored');
  assert.equal(await send({action: 'disconnectExtension'}, site), 'ignored');
  assert.equal(await send({action: 'syncManaged'}, {id: 'ext'}), 'ignored', 'no URL: not provably an extension page');
  assert.equal(await send({action: 'unknown'}, popup), 'ignored');
  assert.equal((await send({action: 'syncManaged'}, popup)).state.status, 'signed_out');
  assert.equal((await send({action: 'disconnectExtension'}, popup)).state.status, 'signed_out');
  assert.equal((await send({action: 'disconnectExtension'}, popupInTab)).state.status, 'signed_out');
  const refused = await send({action: 'connectExtension', token: 'x'}, {id: 'ext', tab: {id: 1}, url: 'https://evil.test/'});
  assert.equal(refused.ok, false);
  dom.window.close();
});

test('worker: remote alert messages are fetched only when the build has a Firebase config', async () => {
  const fake = fakeChrome();
  const {dom} = worker(fake);
  assert.equal(fake.calls.syncSet.length, 0, 'no config: Firebase stays off');
  dom.window.close();

  let initialized = null;
  const firebase = {
    initializeApp(config) { initialized = config; },
    remoteConfig() {
      return {settings: {}, fetchAndActivate: async () => true, getString: () => JSON.stringify({messages: [{type: 'info', content: 'New version'}]})};
    },
  };
  const withConfig = worker(fake, {firebaseConfig: JSON.stringify({apiKey: 'test-key', projectId: 'p'}), firebase});
  await flush();
  assert.equal(initialized.projectId, 'p');
  assert.equal(fake.sync.alert_messages[0].content, 'New version');
  withConfig.dom.window.close();
});

test('worker: the launch flag follows Remote Config and stays off when it is missing or malformed', async () => {
  for (const [value, expected] of [['true', true], ['false', false], ['', false], ['TRUE', false]]) {
    const fake = fakeChrome();
    const firebase = {
      initializeApp() {},
      remoteConfig() {
        return {settings: {}, fetchAndActivate: async () => true,
          getString: (key) => key === 'team_launch_enabled' ? value : JSON.stringify({messages: []})};
      },
    };
    const page = worker(fake, {firebaseConfig: JSON.stringify({apiKey: 'test-key', projectId: 'p'}), firebase});
    await flush();
    assert.equal(fake.local.team_launch_enabled, expected, 'value ' + JSON.stringify(value));
    page.dom.window.close();
  }
});

test('worker: an outage closes a previously open offer; an hourly refresh can reopen it', async () => {
  let available = false;
  const fake = fakeChrome({local: {team_launch_enabled: true}});
  const rc = {settings: {}, fetchAndActivate: async () => {
    if (!available) throw new Error('offline');
  }, getString: key => key === 'team_launch_enabled' ? 'true' : '{"messages":[]}'};
  const {dom} = worker(fake, {firebaseConfig: '{"apiKey":"test"}',
    firebase: {initializeApp() {}, remoteConfig: () => rc}});
  await flush();
  assert.equal(fake.local.team_launch_enabled, false);
  available = true;
  fake.listeners.alarm({name: 'remote_config'});
  await flush();
  assert.equal(fake.local.team_launch_enabled, true);
  dom.window.close();
});

test('worker: a build without Remote Config closes a previously open offer', async () => {
  const fake = fakeChrome({local: {team_launch_enabled: true}});
  const {dom} = worker(fake);
  await flush();
  assert.equal(fake.local.team_launch_enabled, false);
  dom.window.close();
});

test('options: an old HTTP auto-import explains how to resume, and preserves local rules', async () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [RULE], hosted_file: 'http://intranet/rules', auto_import: 1}}});
  const {dom, $} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  assert.equal($('hosted-migration').hidden, false);
  assert.match($('hosted-migration').textContent, /HTTPS/);
  assert.equal($('tbody').querySelector('.name').value, RULE.name);
  assert.equal(fake.sync.current_state.hosted_file, 'http://intranet/rules');
  dom.window.close();
});

// --- content script commands ----------------------------------------------------------

test('content script: toggle without a marker, domain and local rule updates', () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [{uuid: 'a', name: 'A', address: 'nomatch.test', color: 'ff0000', position: 1}], last_update: 1}}});
  const dom = new JSDOM('<body></body>', {url: 'https://shop.example.com/x', runScripts: 'outside-only'});
  const w = unrefIntervals(dom.window);
  w.chrome = fake.chrome;
  w.textFit = () => {};
  ['scripts/defaults.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/modal.js'].forEach((f) => w.eval(source(f)));
  const ask = (action, parameter) => { let out; fake.listeners.message({action, parameter}, {}, (v) => { out = v; }); return out; };
  assert.equal(ask('isDisabled').isDisabled, 'notSet');
  assert.equal(ask('toggle'), false);
  assert.equal(ask('getDomain').domain, 'shop.example.com');
  // Legacy rule without uuid is matched by address and replaced.
  assert.equal(ask('setConfig', {uuid: 'new', name: 'A2', address: 'nomatch.test', color: '00ff00', position: 1}).success, true);
  assert.equal(fake.sync.current_state.env_settings.length, 1);
  assert.equal(ask('setConfig', {uuid: 'b', name: 'SHOP', address: 'shop.example.com', color: '0000ff', position: 1}).success, true);
  assert.equal(fake.sync.current_state.env_settings.length, 2);
  assert.equal(w.document.querySelectorAll('#chrome-envmarker').length, 1);
  assert.equal(ask('isDisabled').isDisabled, false);
  assert.equal(ask('toggle'), true);
  assert.equal(ask('isDisabled').isDisabled, true);
  assert.equal(ask('setConfig', null).success, false);
  dom.window.close();
});

test('popup: a page labeled by a team rule explains where it comes from and hides local editing', () => {
  // A local rule for the same page exists: the team rule still wins.
  const fake = fakeChrome({messages: {__TeamManagedNote__: 'From $1.'}, tabUrl: 'https://app.acme.test/',
    sync: {current_state: {env_settings: [{...RULE, address: 'app.acme.test'}], hosted_file: '', auto_import: 0}},
    local: {managed_state: CONNECTED()}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  assert.equal($('managed-note').hidden, false);
  assert.equal($('managed-note').textContent, 'From PROD.');
  assert.equal($('quick-configuration').hidden, true);
  dom.window.close();
});

const FIREFOX_MANIFEST = {manifest_version: 3, browser_specific_settings: {gecko: {id: 'environmentmarker@example.com'}}};

/**
 * Firefox's permissions API. `dataCollection` undefined is Firefox before
 * 140 (no data_collection key); an array is Firefox 140+, granted or not.
 */
function firefoxPermissions({dataCollection, grant = true} = {}) {
  const listeners = {added: [], removed: []};
  const calls = {requested: 0, removed: 0};
  const state = dataCollection === undefined ? {permissions: [], origins: []} : {permissions: [], origins: [], data_collection: [...dataCollection]};
  return {
    calls, state,
    api: {
      getAll(cb) { cb(JSON.parse(JSON.stringify(state))); },
      request(req, cb) {
        calls.requested++;
        if (grant) state.data_collection = [...new Set([...(state.data_collection || []), ...req.data_collection])];
        cb(grant);
        if (grant) listeners.added.forEach((fn) => fn(req));
      },
      remove(req, cb) {
        calls.removed++;
        state.data_collection = (state.data_collection || []).filter((x) => !req.data_collection.includes(x));
        cb(true);
        listeners.removed.forEach((fn) => fn(req));
      },
      onAdded: {addListener(fn) { listeners.added.push(fn); }},
      onRemoved: {addListener(fn) { listeners.removed.push(fn); }},
    },
  };
}

/** The Firefox background page: manifest scripts in order, no importScripts. */
function firefoxWorker(fake, {firebaseConfig = 'null', loadScript = 'fail', firebase, permissions} = {}) {
  if (permissions) fake.chrome.permissions = permissions.api;
  const dom = new JSDOM('<head></head>', {url: 'moz-extension://ext/', runScripts: 'outside-only'});
  const w = dom.window;
  w.Date.now = () => Date.UTC(2026, 11, 7); // before launch unless the test advances the clock
  w.chrome = fake.chrome;
  const errors = [];
  const loaded = [];
  const deleted = [];
  w.console.error = (...args) => errors.push(args.map(String).join(' '));
  w.indexedDB = {deleteDatabase: (name) => deleted.push(name)};
  w.document.head.appendChild = (el) => {
    loaded.push(el.src);
    setTimeout(() => {
      if (loadScript === 'fail') return el.onerror(new Error('missing optional library'));
      if (firebase) w.firebase = firebase;
      el.onload();
    }, 0);
    return el;
  };
  const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest_firefox.json'), 'utf8'));
  for (const file of manifest.background.scripts) {
    w.eval(source(file).replaceAll('%%FIREBASE_CONFIG%%', firebaseConfig));
  }
  const setChoice = (value) => {
    fake.local.remote_config_consent = value;
    fake.listeners.storage({remote_config_consent: {newValue: value}}, 'local');
  };
  return {w, dom, errors, loaded, deleted, setChoice};
}

function fakeFirebase(counters) {
  const firebase = {
    apps: [],
    initializeApp(config) { counters.initialized++; this.apps = [config]; },
    app() { return {delete: async () => { counters.appDeleted++; firebase.apps = []; }}; },
    remoteConfig() {
      return {settings: {}, fetchAndActivate: async () => { counters.fetches++; return true; },
        getString: (key) => key === 'team_launch_enabled' ? 'true' : JSON.stringify({messages: [{type: 'info', content: 'Hello'}]})};
    },
  };
  return firebase;
}
const CONFIG = JSON.stringify({apiKey: 'test-key', projectId: 'p'});

test('Firefox installs its listeners with their dependencies ready before the first event', async () => {
  const fake = fakeChrome();
  const {dom, errors} = firefoxWorker(fake);
  fake.listeners.installed();
  await flush();
  assert.equal(fake.local.managed_state.status, 'signed_out');
  assert.ok(errors.some((message) => /Firebase/.test(message)), 'optional Firebase scripts may fail independently');
  assert.equal(fake.local.team_launch_enabled, false);
  dom.window.close();
});

test('Firefox: Remote Config is on by default, before 140 and with the browser switch granted (opt-out, 07/12/2026)', async () => {
  for (const permissions of [undefined, firefoxPermissions(), firefoxPermissions({dataCollection: ['technicalAndInteraction']})]) {
    const counters = {initialized: 0, appDeleted: 0, fetches: 0};
    const fake = fakeChrome();
    const ff = firefoxWorker(fake, {firebaseConfig: CONFIG, loadScript: 'ok', firebase: fakeFirebase(counters), permissions});
    await flush(12);
    assert.equal(counters.initialized, 1);
    assert.equal(fake.local.team_launch_enabled, true);
    assert.equal(fake.sync.alert_messages[0].content, 'Hello');
    ff.dom.window.close();
  }
});

test('Firefox: off in the options or in the browser dialog means nothing reaches Firebase', async () => {
  const cases = [
    {stored: false, permissions: undefined},
    {stored: false, permissions: firefoxPermissions({dataCollection: ['technicalAndInteraction']})},
    {stored: undefined, permissions: firefoxPermissions({dataCollection: []})},
  ];
  for (const {stored, permissions} of cases) {
    const fake = fakeChrome({local: {remote_config_consent: stored, team_launch_enabled: true},
      sync: {alert_messages: [{type: 'success', content: 'Old banner'}]}});
    const {dom, loaded, errors} = firefoxWorker(fake, {loadScript: 'ok', permissions});
    await flush(12);
    assert.deepEqual(loaded, [], 'no Firebase script is loaded');
    assert.equal(fake.local.team_launch_enabled, false, 'a stale open offer closes');
    assert.equal(JSON.stringify(fake.sync.alert_messages), '[]', 'notices received before are cleared');
    assert.deepEqual(errors, []);
    fake.listeners.alarm({name: 'remote_config'});
    await flush();
    assert.deepEqual(loaded, [], 'the hourly alarm does not fetch either');
    dom.window.close();
  }
});

test('Firefox: turning it off stops Remote Config and deletes its local data; on again restarts it', async () => {
  const counters = {initialized: 0, appDeleted: 0, fetches: 0};
  const fake = fakeChrome();
  const permissions = firefoxPermissions({dataCollection: ['technicalAndInteraction']});
  const ff = firefoxWorker(fake, {firebaseConfig: CONFIG, loadScript: 'ok', firebase: fakeFirebase(counters), permissions});
  await flush(12);
  assert.equal(counters.initialized, 1);
  fake.listeners.alarm({name: 'remote_config'});
  await flush();
  assert.equal(counters.fetches, 2, 'the hourly refresh runs while on');

  ff.deleted.length = 0;
  ff.setChoice(false);
  await flush(12);
  assert.equal(counters.appDeleted, 1);
  assert.deepEqual(ff.deleted.sort(), ['firebase-heartbeat-database', 'firebase-installations-database', 'firebase_remote_config']);
  assert.equal(fake.local.team_launch_enabled, false);
  assert.equal(JSON.stringify(fake.sync.alert_messages), '[]');
  fake.listeners.alarm({name: 'remote_config'});
  await flush();
  assert.equal(counters.fetches, 2, 'no fetch while off');

  ff.setChoice(true);
  await flush(12);
  assert.equal(counters.initialized, 2, 'on again starts a new app');
  assert.equal(ff.loaded.length, 2, 'scripts are not loaded twice');

  // The browser's own switch (about:addons) also turns it off.
  permissions.api.remove({data_collection: ['technicalAndInteraction']}, () => {});
  await flush(12);
  assert.equal(counters.appDeleted, 2);
  assert.equal(fake.local.team_launch_enabled, false);
  ff.dom.window.close();
});

test('Firefox pauses Firebase when reading either privacy switch fails and recovers on the next alarm', async () => {
  for (const source of ['permissions', 'storage']) {
    const fake = fakeChrome();
    const permissions = firefoxPermissions({dataCollection: ['technicalAndInteraction']});
    const counters = {initialized: 0, appDeleted: 0, fetches: 0};
    const target = source === 'permissions' ? permissions.api : fake.chrome.storage.local;
    const key = source === 'permissions' ? 'getAll' : 'get';
    const read = target[key];
    let fail = true;
    target[key] = (...args) => {
      if (!fail) return read.apply(target, args);
      fake.chrome.runtime.lastError = {message: 'unavailable'};
      try { args.at(-1)({}); } finally { fake.chrome.runtime.lastError = undefined; }
    };
    const ff = firefoxWorker(fake, {permissions, firebaseConfig: CONFIG, loadScript: 'ok', firebase: fakeFirebase(counters)});
    ff.w.Date.now = () => Date.UTC(2026, 11, 14);
    await flush(12);
    assert.equal(counters.fetches, 0, source);
    assert.equal(fake.local.team_launch_enabled, false, 'an unreadable choice is not a deliberate opt-out');
    fail = false;
    fake.listeners.alarm({name: 'remote_config'});
    await flush(12);
    assert.equal(counters.fetches, 1);
    fail = true;
    fake.listeners.alarm({name: 'remote_config'});
    await flush(12);
    assert.equal(counters.fetches, 1, 'hourly refresh also respects a failed read');
    assert.equal(counters.appDeleted, 1);
    ff.dom.window.close();
  }
});

test('Firefox applies opt-out before an in-flight fetch settles and ignores its result', async () => {
  for (const result of ['resolve', 'reject']) {
    const fake = fakeChrome();
    const counters = {initialized: 0, appDeleted: 0, fetches: 0};
    const firebase = fakeFirebase(counters);
    let finish;
    const config = firebase.remoteConfig();
    config.fetchAndActivate = () => new Promise((resolve, reject) => {
      finish = result === 'resolve' ? resolve : () => reject(new Error('offline'));
    });
    firebase.remoteConfig = () => config;
    const ff = firefoxWorker(fake, {firebaseConfig: CONFIG, loadScript: 'ok', firebase});
    ff.w.Date.now = () => Date.UTC(2026, 11, 14);
    await flush(12);
    assert.equal(typeof finish, 'function');
    ff.setChoice(false);
    await flush(12);
    assert.equal(counters.appDeleted, 1, 'revoking does not wait for the network');
    finish();
    await flush();
    assert.equal(fake.local.team_launch_enabled, true, 'keep the scheduled fallback');
    assert.deepEqual(JSON.parse(JSON.stringify(fake.sync.alert_messages)), []);
    ff.dom.window.close();
  }
});

test('options: a failed consent read disables the switch until a successful read', async () => {
  const permissions = firefoxPermissions({dataCollection: ['technicalAndInteraction']});
  const read = permissions.api.getAll;
  const fake = fakeChrome({manifest: FIREFOX_MANIFEST});
  fake.chrome.permissions = permissions.api;
  permissions.api.getAll = () => { throw new Error('unavailable'); };
  const page = openPage('html/options.html', OPTIONS, fake);
  await page.w.load_remote_consent();
  assert.equal(page.$('remote-consent').disabled, true);
  assert.equal(page.$('remote-consent').checked, false);
  permissions.api.getAll = read;
  await page.w.load_remote_consent();
  assert.equal(page.$('remote-consent').disabled, false);
  assert.equal(page.$('remote-consent').checked, true);
  page.dom.window.close();
});

test('Firefox: start-up and a change arriving together start Firebase once', async () => {
  const counters = {initialized: 0, appDeleted: 0, fetches: 0};
  const fake = fakeChrome();
  const ff = firefoxWorker(fake, {firebaseConfig: CONFIG, loadScript: 'ok', firebase: fakeFirebase(counters)});
  ff.setChoice(true);
  await flush(16);
  assert.equal(counters.initialized, 1);
  ff.dom.window.close();
});

test('popup: no consent card; Firefox asks nothing up front (opt-out)', () => {
  const fake = fakeChrome({manifest: FIREFOX_MANIFEST});
  const {w, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_initial_config();
  assert.equal(w.document.getElementById('remote-consent'), null);
  dom.window.close();
});

test('options: Firefox shows the Firebase switch, on by default; other browsers do not', async () => {
  const chromeOptions = openPage('html/options.html', OPTIONS, fakeChrome());
  await chromeOptions.w.load_remote_consent();
  assert.equal(chromeOptions.$('remote-consent-section').hidden, true);
  chromeOptions.dom.window.close();

  // Firefox before 140: only the stored choice.
  const fake = fakeChrome({manifest: FIREFOX_MANIFEST});
  const {w, dom, $} = openPage('html/options.html', OPTIONS, fake);
  await w.load_remote_consent();
  assert.equal($('remote-consent-section').hidden, false);
  assert.equal($('remote-consent').checked, true, 'on by default');
  $('remote-consent').click();
  assert.equal(fake.local.remote_config_consent, false);
  fake.local.remote_config_consent = true;
  fake.listeners.storage({remote_config_consent: {newValue: true}}, 'local');
  await flush();
  assert.equal($('remote-consent').checked, true, 'follows a change made elsewhere');
  dom.window.close();
});

test('options: on Firefox 140+ the switch keeps the browser permission in step', async () => {
  const permissions = firefoxPermissions({dataCollection: []});
  const fake = fakeChrome({manifest: FIREFOX_MANIFEST});
  fake.chrome.permissions = permissions.api;
  const {w, dom, $} = openPage('html/options.html', OPTIONS, fake);
  await w.load_remote_consent();
  assert.equal($('remote-consent').checked, false, 'unchecked in the install dialog');

  $('remote-consent').click();
  assert.equal(permissions.calls.requested, 1);
  assert.deepEqual(permissions.state.data_collection, ['technicalAndInteraction']);
  assert.equal(fake.local.remote_config_consent, true);

  $('remote-consent').click();
  assert.equal(permissions.calls.removed, 1);
  assert.deepEqual(permissions.state.data_collection, []);
  assert.equal(fake.local.remote_config_consent, false);
  dom.window.close();

  const refused = firefoxPermissions({dataCollection: [], grant: false});
  const fake2 = fakeChrome({manifest: FIREFOX_MANIFEST});
  fake2.chrome.permissions = refused.api;
  const page = openPage('html/options.html', OPTIONS, fake2);
  await page.w.load_remote_consent();
  page.$('remote-consent').click();
  assert.equal(page.$('remote-consent').checked, false, 'a refused request leaves it off');
  assert.equal(fake2.local.remote_config_consent, undefined);
  page.dom.window.close();
});

test('options: on Firefox 140+ a failed request leaves the switch off and says why', async () => {
  for (const mode of ['lastError', 'throws']) {
    const permissions = firefoxPermissions({dataCollection: []});
    const fake = fakeChrome({manifest: FIREFOX_MANIFEST});
    permissions.api.request = (req, cb) => {
      permissions.calls.requested++;
      if (mode === 'throws') throw new Error('permissions.request may only be called from a user input handler');
      fake.chrome.runtime.lastError = {message: 'permissions.request may only be called from a user input handler'};
      cb(undefined);
      fake.chrome.runtime.lastError = undefined;
    };
    fake.chrome.permissions = permissions.api;
    const {w, dom, $} = openPage('html/options.html', OPTIONS, fake);
    const warnings = [];
    w.console.warn = (...args) => warnings.push(args.join(' '));
    await w.load_remote_consent();
    $('remote-consent').click();
    assert.equal(permissions.calls.requested, 1, mode);
    assert.equal($('remote-consent').checked, false, mode);
    assert.equal(fake.local.remote_config_consent, undefined, mode);
    assert.match(warnings.join('\n'), /user input handler/, mode);
    dom.window.close();
  }
});

test('util: a random rule color is always valid, even when the draw is tiny (v1.2.1 crash)', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/popup.html', ['scripts/util.js'], fake);
  for (const draw of [0, 0.00001, 0.05, 0.999999]) {
    w.Math.random = () => draw;
    assert.match(w.randomRuleColor(), /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, 1\.00\)$/);
  }
  dom.window.close();
});

test('headings: each page has one h1 and never skips a level (same rule as the web app)', () => {
  for (const file of ['html/popup.html', 'html/options.html']) {
    const dom = new JSDOM(fs.readFileSync(path.join(APP, file), 'utf8'));
    const levels = [...dom.window.document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1]));
    assert.equal(levels.filter((l) => l === 1).length, 1, file + ': exactly one h1');
    assert.equal(levels[0], 1, file + ': h1 comes first');
    levels.forEach((level, i) => { if (i) assert.ok(level <= levels[i - 1] + 1, file + ': no skipped level'); });
    assert.equal(dom.window.document.querySelector('amr, [style*="font-family"]'), null, file + ': no ad-hoc markup or inline fonts');
    assert.equal(dom.window.document.querySelector('link[href*="fonts.googleapis"]'), null, file + ': fonts are bundled');
    assert.ok(dom.window.document.querySelector('link[href="/styles/design.css"]'), file + ': uses the shared design tokens');
    dom.window.close();
  }
});

// Found 25/11/2026: actions failed silently when the service worker did not
// answer. Sync has nothing to fall back to, so it says so. (Disconnect and
// its own fallback moved to the options page on 01/12/2026, see below.)
test('popup: when the service worker does not answer, sync says so', () => {
  const connected = {status: 'ok', uid: 'u1', config: null, syncedAt: Date.now()};
  const fake = fakeChrome({runtimeReply: () => undefined, local: {managed_state: connected}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.load_team_status();
  w.sync_now();
  assert.match($('team-status').textContent, /did not respond/);
  assert.equal($('sync-now').disabled, false);
  dom.window.close();
});

// UX review 01/12/2026: most people use the extension without an account and
// open the popup to label the page they are on. The popup is ordered by that:
// this page first (hide/show, Quick configuration or the team rule note),
// then the account. Disconnecting (rare, destructive, revokes the session)
// is on the options page with a confirmation, not one click in the popup.
test('popup: this page comes first, the account after it, and no one-click disconnect', () => {
  const doc = new JSDOM(fs.readFileSync(path.join(APP, 'html/popup.html'), 'utf8')).window.document;
  const order = ['hide-show', 'managed-note', 'quick-configuration', 'team-section', 'team-promo']
    .map((id) => doc.getElementById(id));
  order.forEach((el, i) => {
    if (i) assert.ok(order[i - 1].compareDocumentPosition(el) & 4, `${order[i - 1].id} comes before ${el.id}`);
  });
  assert.equal(doc.getElementById('disconnect'), null);
  assert.equal(doc.getElementById('team-section').querySelector('.btn-link-danger'), null);
  assert.ok(doc.getElementById('see-team-rules'), 'the way to manage the connection stays');
  assert.equal(doc.getElementById('managed-note').closest('#team-section'), null, 'the team rule note is about this page');
});

test('popup: the hide/show row shows only when the page has a label', () => {
  for (const [reply, shown] of [[{isDisabled: false}, true], [{isDisabled: true}, true], [{isDisabled: 'notSet'}, false]]) {
    const fake = fakeChrome({tabReplies: {isDisabled: reply}});
    const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
    w.set_button_label();
    assert.equal($('hide-show').hidden, !shown, JSON.stringify(reply));
    dom.window.close();
  }
  const loading = fakeChrome({tabError: true});
  const page = openPage('html/popup.html', POPUP, loading);
  page.w.set_button_label();
  assert.equal(page.$('hide-show').hidden, true, 'page script not there yet: nothing to hide');
  page.dom.window.close();
});

// Chrome and Firefox clamp popups to 800x600 and scroll past that. The width
// is fixed so the measured layout (every state under 600px high) holds.
test('popup: fixed width well inside the browser popup limit', () => {
  const css = fs.readFileSync(path.join(APP, 'styles/popup.css'), 'utf8');
  const width = Number((css.match(/body\s*{[^}]*\bwidth:\s*(\d+)px/) || [])[1]);
  assert.ok(width >= 360 && width <= 480, `popup width ${width}px`);
  assert.doesNotMatch(css, /min-width:\s*4[7-9]\dpx/);
});

// Corner on my screen (01/12/2026): a team ribbon that covers something can
// move to another corner from the popup or the options page. Saved to the
// account (the worker calls the server), so the web app agrees.
const MOVED_CONFIG = (myPosition) => {
  const config = TEAM_CONFIG();
  if (myPosition) config.organizations[0].projects[0].rules[0].myPosition = myPosition;
  return config;
};

test('popup: a team ribbon on this page can move to another corner, and back', async () => {
  const fake = fakeChrome({messages: {__TeamManagedNote__: 'From $1.'}, tabUrl: 'https://app.acme.test/',
    local: {managed_state: CONNECTED()}, runtimeReply: () => ({ok: true, state: {status: 'ok'}})});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  await flush(); // the page's own first render
  w.set_default_values();
  assert.equal($('managed-card').hidden, false);
  assert.equal($('team-corner').hidden, false);
  assert.equal($('team-corner-select').value, '1', 'starts at the team’s corner');
  assert.equal($('team-corner-reset').hidden, true);
  $('team-corner-select').value = '3';
  $('team-corner-select').dispatchEvent(new w.Event('change'));
  await flush();
  assert.deepEqual({...fake.calls.runtime.at(-1)}, {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'p', corner: 3});
  assert.equal($('team-corner-reset').hidden, false);
  assert.match($('team-corner-hint').textContent, /all your browsers/);
  assert.equal(fake.local.team_corners, undefined, 'nothing kept only in this browser');
  // Reopened after the sync: the popup shows the account's corner.
  fake.local.managed_state = CONNECTED({config: MOVED_CONFIG(3)});
  const again = openPage('html/popup.html', POPUP, fake);
  await flush();
  again.w.set_default_values();
  assert.equal(again.$('team-corner-select').value, '3');
  again.$('team-corner-reset').click();
  await flush();
  assert.equal(fake.calls.runtime.at(-1).corner, null);
  assert.equal(again.$('team-corner-reset').hidden, true);
  assert.equal(again.$('team-corner-select').value, '1');
  assert.equal(fake.sync.current_state.env_settings.length, 1, 'never copied into local rules');
  again.dom.window.close();
  dom.window.close();
});

test('popup: a refused or failed save puts the picker back and says why', async () => {
  const fake = fakeChrome({messages: {__TeamManagedNote__: 'From $1.'}, tabUrl: 'https://app.acme.test/',
    local: {managed_state: CONNECTED()}, runtimeReply: () => ({ok: false, message: 'No connection to the server.'})});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  $('team-corner-select').value = '4';
  $('team-corner-select').dispatchEvent(new w.Event('change'));
  await flush();
  assert.equal($('team-corner-select').value, '1');
  assert.equal($('team-corner-select').disabled, false);
  assert.match($('team-corner-hint').textContent, /not saved.*No connection/);
  dom.window.close();
});

test('popup: a team frame cannot move (the team chose the strongest signal)', () => {
  const config = TEAM_CONFIG();
  config.organizations[0].projects[0].rules[0].position = 5;
  const fake = fakeChrome({messages: {__TeamManagedNote__: 'From $1.'}, tabUrl: 'https://app.acme.test/',
    local: {managed_state: CONNECTED({config})}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  assert.equal($('managed-card').hidden, false);
  assert.equal($('team-corner').hidden, true);
  dom.window.close();
});

test('options: the Team tab lets each person move a team ribbon; frames and the rest stay the team’s', async () => {
  const config = MOVED_CONFIG(4);
  config.organizations[0].projects[0].rules.push({ruleId: 'f', name: 'FRAME', address: 'frame.acme.test', color: '0055bb', position: 5});
  const fake = fakeChrome({local: {managed_state: CONNECTED({config})}, messages: {},
    runtimeReply: () => ({ok: true, state: {status: 'ok'}})});
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  await flush();
  const rows = [...w.document.querySelectorAll('#team-rules-list tbody tr')];
  const pickers = rows.map((tr) => tr.lastElementChild.querySelector('select'));
  assert.equal(pickers[0].value, '4', 'the account’s corner');
  assert.deepEqual([...pickers[0].options].map((o) => o.textContent), ['Team’s corner (Top right)', 'Top left', 'Bottom left', 'Bottom right']);
  assert.equal(pickers[1].value, '', 'QA: at the team’s corner');
  assert.equal(pickers[2], null, 'a frame has no picker');
  assert.match(rows[2].lastElementChild.textContent, /Frame/);
  // No way to change the name, color or address from here.
  assert.equal(rows[0].querySelectorAll('input').length, 0);
  pickers[1].value = '2';
  pickers[1].dispatchEvent(new w.Event('change'));
  await flush();
  assert.deepEqual({...fake.calls.runtime.at(-1)}, {action: 'setTeamCorner', orgId: 'acme', projectId: 'web', ruleId: 'q', corner: 2});
  assert.match(rows[1].querySelector('[role="status"]').textContent, /all your browsers/);
  // The sync that follows redraws the table: the message stays with the rule.
  w.render_team_section(CONNECTED({config}));
  const redrawn = [...w.document.querySelectorAll('#team-rules-list tbody tr')];
  assert.match(redrawn[1].querySelector('[role="status"]').textContent, /all your browsers/);
  assert.equal(redrawn[0].querySelector('[role="status"]').textContent, '');
  dom.window.close();
});

// Help (27/11/2026): popup and options lead to the site's help center, which
// suggests answers from the docs before offering the contact form.
test('help: popup and options link to the help center in a new tab, in every language', () => {
  for (const page of ['html/popup.html', 'html/options.html']) {
    const doc = new JSDOM(fs.readFileSync(path.join(APP, page), 'utf8')).window.document;
    const link = doc.getElementById('help-link');
    assert.ok(link, `${page} has a help link`);
    assert.equal(link.getAttribute('href'), 'https://environmentmarker.io/help?from=extension');
    assert.equal(link.getAttribute('target'), '_blank');
    assert.match(link.getAttribute('rel'), /noopener/);
    assert.ok(link.querySelector('.visually-hidden'), `${page}: says it opens a new tab`);
  }
  for (const locale of fs.readdirSync(path.join(APP, '_locales'))) {
    const messages = JSON.parse(fs.readFileSync(path.join(APP, '_locales', locale, 'messages.json'), 'utf8'));
    assert.ok(messages.__HelpLink__ && messages.__HelpLink__.message, `${locale} translates __HelpLink__`);
  }
});

test('Firefox manifest declares technical data as optional (opt-out) and nothing required', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest_firefox.json'), 'utf8'));
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions,
    {required: ['none'], optional: ['technicalAndInteraction']});
  const chromium = JSON.parse(fs.readFileSync(path.join(APP, 'manifest.json'), 'utf8'));
  assert.equal(chromium.browser_specific_settings, undefined, 'Chromium and Safari builds carry no gecko settings');
});

test('Firefox with Firebase off still connects to a team account and shows its team UI', async () => {
  const fake = fakeChrome({local: {remote_config_consent: false}});
  const ff = firefoxWorker(fake, {loadScript: 'ok'});
  await flush(12);
  assert.deepEqual(ff.loaded, [], 'Firebase stays off');
  const calls = [];
  ff.w.fetch = async (url, init) => {
    calls.push([url, init.headers.Authorization]);
    return {ok: true, status: 200, json: async () => ({result: TEAM_CONFIG()})};
  };
  const token = 'emx_' + 'a'.repeat(30) + '_' + 'B'.repeat(43);
  const app = {id: 'ext', tab: {id: 3}, url: 'https://app.environmentmarker.io/extension/connect', origin: 'https://app.environmentmarker.io'};
  const reply = await new Promise((resolve) => fake.listeners.message({action: 'connectExtension', token, uid: 'u1'}, app, resolve));
  assert.deepEqual({ok: reply.ok, status: reply.status}, {ok: true, status: 'ok'});
  assert.equal(calls[0][0], 'https://us-central1-environment-marker-app.cloudfunctions.net/extensionApi/config');
  assert.equal(calls[0][1], 'Bearer ' + token);
  assert.equal(fake.local.managed_state.status, 'ok');
  assert.deepEqual(ff.loaded, [], 'connecting never starts Firebase');
  ff.dom.window.close();

  // The popup of that browser shows the team section, launch flag or not.
  const popup = openPage('html/popup.html', POPUP, fake);
  popup.w.set_initial_config();
  assert.equal(fake.local.team_launch_enabled, false);
  assert.equal(popup.$('team-section').hidden, false);
  popup.dom.window.close();
});

test('Firefox with Firebase off opens the team offer at go-live (13/12/2026 09:00 JST), not before', async () => {
  const fake = fakeChrome({local: {remote_config_consent: false}});
  const ff = firefoxWorker(fake, {loadScript: 'ok'});
  await flush(12);
  assert.equal(fake.local.team_launch_enabled, false, 'before go-live: closed');
  const realNow = ff.w.Date.now;
  ff.w.Date.now = () => Date.UTC(2026, 11, 12, 23, 59, 59);
  fake.listeners.alarm({name: 'remote_config'});
  await flush(12);
  assert.equal(fake.local.team_launch_enabled, false, 'one second before: closed');
  ff.w.Date.now = () => Date.UTC(2026, 11, 13, 0, 0, 0);
  fake.listeners.alarm({name: 'remote_config'});
  await flush(12);
  assert.equal(fake.local.team_launch_enabled, true, 'the hourly check opens it at go-live');
  assert.deepEqual(ff.loaded, [], 'still without Firebase');
  ff.w.Date.now = realNow;
  ff.dom.window.close();

  // An outage or a build without Firebase keeps it closed after go-live too.
  const outage = fakeChrome();
  const page = firefoxWorker(outage);
  page.w.Date.now = () => Date.UTC(2026, 11, 20);
  await flush(12);
  assert.equal(outage.local.team_launch_enabled, false);
  page.dom.window.close();
});

// --- team trial announcement (19/12/2026) -------------------------------------
// "What's new" tab once after the update and a "NEW" badge, both behind
// Remote Config switches (off by default), never for a connected browser.
// Nothing is measured in the extension: links carry utm_* values.

function remoteConfig(values) {
  return {
    initializeApp() {},
    remoteConfig() {
      return {settings: {}, fetchAndActivate: async () => true,
        getString: (key) => key in values ? values[key] : (key === 'alert_messages' ? JSON.stringify({messages: []}) : 'false')};
    },
  };
}

function withBadge(fake) {
  fake.badge = [];
  fake.chrome.action = {setBadgeText(o) { fake.badge.push(o.text); }, setBadgeBackgroundColor() {}};
  return fake;
}

const FIREBASE = JSON.stringify({apiKey: 'test-key', projectId: 'p'});
const ON = {team_launch_enabled: 'true', whats_new_tab: 'true', new_badge: 'true'};

test('announcement: after an update, the tab opens once and the badge says NEW', async () => {
  const fake = withBadge(fakeChrome());
  const page = worker(fake, {firebaseConfig: FIREBASE, firebase: remoteConfig(ON)});
  fake.listeners.installed({reason: 'update', previousVersion: '1.3.3'});
  await flush(12);
  assert.deepEqual(fake.calls.created, ['chrome-extension://ext/html/whats-new.html']);
  assert.equal(fake.local.whats_new_seen, 'team-trial-2026-12');
  assert.equal(fake.badge[fake.badge.length - 1], 'NEW');
  // Another update, a restart or an hourly refresh never opens it again.
  fake.listeners.installed({reason: 'update', previousVersion: '1.4.0'});
  fake.listeners.startup();
  await flush(12);
  assert.equal(fake.calls.created.length, 1);
  page.dom.window.close();
});

test('announcement: a first install, switches off or a connected browser see nothing', async () => {
  const cases = [
    [{reason: 'install'}, ON, {}],
    [{reason: 'update'}, {team_launch_enabled: 'true'}, {}],
    [{reason: 'update'}, {...ON, team_launch_enabled: 'false'}, {}],
  ];
  for (const [details, values, local] of cases) {
    const fake = withBadge(fakeChrome({local}));
    const page = worker(fake, {firebaseConfig: FIREBASE, firebase: remoteConfig(values)});
    fake.listeners.installed(details);
    await flush(12);
    assert.deepEqual(fake.calls.created, [], JSON.stringify([details, values, local]));
    assert.notEqual(fake.badge[fake.badge.length - 1], 'NEW');
    page.dom.window.close();
  }
});

test('announcement: a browser connected to a team never gets the tab or the badge', () => {
  const fake = fakeChrome();
  const page = worker(fake);
  const W = page.w.EnvWhatsNew;
  const state = W.readState({team_launch_enabled: true, whats_new_tab: true, new_badge: true,
    whats_new_pending: W.ANNOUNCEMENT_ID, managed_state: {uid: 'u1'}});
  assert.equal(state.connected, true);
  assert.equal(W.shouldOpenTab(state), false);
  assert.equal(W.badgeText(state), '');
  assert.equal(W.shouldOpenTab({...state, connected: false}), true);
  assert.equal(W.badgeText({...state, connected: false}), 'NEW');
  page.dom.window.close();
});

test('announcement: Firefox opt-out turns both switches off', async () => {
  const fake = withBadge(fakeChrome({local: {whats_new_tab: true, new_badge: true, team_launch_enabled: true}}));
  const page = worker(fake);
  await page.w.stopRemoteConfig(true);
  assert.equal(fake.local.whats_new_tab, false);
  assert.equal(fake.local.new_badge, false);
  assert.notEqual(fake.badge[fake.badge.length - 1], 'NEW');
  page.dom.window.close();
});

test('announcement: opening the popup clears the badge for good', async () => {
  const fake = withBadge(fakeChrome({local: {team_launch_enabled: true, new_badge: true, whats_new_pending: 'team-trial-2026-12'}}));
  const {dom, $} = openPage('html/popup.html', POPUP, fake);
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await flush();
  assert.equal(fake.local.new_badge_seen, 'team-trial-2026-12');
  assert.equal(fake.badge[fake.badge.length - 1], '');
  // The popup links are tagged so the site counts the clicks.
  assert.match($('team-learn').getAttribute('href'), /utm_source=extension&utm_medium=popup_card&utm_campaign=team_trial$/);
  assert.match($('team-cta-learn').getAttribute('href'), /utm_medium=popup_footer/);
  dom.window.close();
});

test('options: Import/Export offers the team trial after the launch, never when connected', async () => {
  for (const [local, visible] of [[{team_launch_enabled: true}, true], [{}, false],
    [{team_launch_enabled: true, managed_state: {uid: 'u1', status: 'ok', config: {organizations: []}}}, false]]) {
    const fake = fakeChrome({local, runtimeReply: () => ({state: local.managed_state || null})});
    const {dom, $} = openPage('html/options.html', OPTIONS, fake);
    dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
    await flush();
    assert.equal($('team-share-offer').hidden, !visible, JSON.stringify(local));
    if (visible) {
      assert.equal($('team-share-trial').href,
        'https://app.environmentmarker.io/auth/signup?plan=team&utm_source=extension&utm_medium=export&utm_campaign=team_trial');
      assert.equal($('team-share-trial').target, '_blank');
    }
    dom.window.close();
  }
});

test('whats-new page: localized, links to the trial and closes', () => {
  const fake = fakeChrome({messages: {__WhatsNewHeading__: 'Heading in your language'}});
  fake.chrome.i18n.getUILanguage = () => 'ja';
  const {w, $} = openPage('html/whats-new.html',
    ['scripts/defaults.js', 'scripts/util.js', 'scripts/env.js', 'scripts/matcher.js', 'scripts/managed.js', 'scripts/whatsnew.js', 'scripts/whats-new-page.js'], fake);
  assert.equal(w.document.querySelector('h1').textContent, 'Heading in your language');
  assert.equal(w.document.documentElement.lang, 'ja');
  assert.match($('whats-new-trial').href, /\/auth\/signup\?plan=team&utm_source=extension&utm_medium=whats_new&utm_campaign=team_trial$/);
  $('whats-new-close').click();
  assert.equal(w.closed, true);
});

test('announcement: every extension language has the new words', () => {
  const keys = ['__TeamShareOffer__', '__TeamShareTrial__', '__WhatsNewTitle__', '__WhatsNewEyebrow__', '__WhatsNewHeading__',
    '__WhatsNewLead__', '__WhatsNewPoint1__', '__WhatsNewPoint2__', '__WhatsNewPoint3__', '__WhatsNewTrial__',
    '__WhatsNewClose__', '__WhatsNewFootnote__'];
  for (const locale of fs.readdirSync(path.join(APP, '_locales'))) {
    const messages = JSON.parse(fs.readFileSync(path.join(APP, '_locales', locale, 'messages.json'), 'utf8'));
    for (const key of keys) assert.ok(messages[key] && messages[key].message, `${locale} ${key}`);
  }
});

// --- environment reminder (REM-01, 1.4.0) -------------------------------------

test('popup: the reminder box reflects the rule and saving keeps the message written in options', () => {
  const stored = {...RULE, reminder: {enabled: true, message: 'Customers see this.'}};
  const fake = fakeChrome({sync: {current_state: {env_settings: [stored], hosted_file: '', auto_import: 0}}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  assert.equal($('reminder').checked, true);
  $('reminder').checked = false;
  w.saveData();
  const saved = fake.calls.syncSet.at(-1).current_state.env_settings[0];
  assert.deepEqual(JSON.parse(JSON.stringify(saved.reminder)), {enabled: false, message: 'Customers see this.'},
    'off in the popup, the message is kept for later');
  dom.window.close();
});

test('popup: a new rule has the reminder off and stays without the field unless it is ticked', () => {
  const fake = fakeChrome({tabUrl: 'https://qa.example.com/login', sync: {current_state: {env_settings: [], hosted_file: '', auto_import: 0}}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  assert.equal($('reminder').checked, false);
  w.saveData();
  assert.equal('reminder' in fake.calls.syncSet.at(-1).current_state.env_settings[0], false);
  $('reminder').checked = true;
  w.saveData();
  assert.deepEqual(JSON.parse(JSON.stringify(fake.calls.syncSet.at(-1).current_state.env_settings[0].reminder)), {enabled: true, message: ''});
  dom.window.close();
});

// Compact rows since 20/12/2026: the switch and a speech bubble in the rule's
// own row; no second row per rule, however long the list.
const LONG = () => ['BILLING', 'CRM', 'ADMIN'].flatMap((app, i) => [
  {...RULE, uuid: 'p' + i, name: 'PRODUCTION ' + app, address: app.toLowerCase() + '.acme.example', reminder: {enabled: true, message: i === 0 ? 'Live data.' : ''}},
  {...RULE, uuid: 'u' + i, name: 'UAT ' + app, address: 'uat.' + app.toLowerCase() + '.acme.example'},
]);
const longPage = () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: LONG(), hosted_file: '', auto_import: 0}}});
  const page = openPage('html/options.html', OPTIONS, fake);
  page.w.restore_options();
  return {...page, fake, rows: () => [...page.w.document.querySelectorAll('#tbody tr')], visible: () => [...page.w.document.querySelectorAll('#tbody tr:not([hidden])')].map((r) => r.querySelector('.name').value)};
};
const type = (w, el, value) => { el.value = value; el.dispatchEvent(new w.Event('input', {bubbles: true})); };
const change = (w, el, checked) => { el.checked = checked; el.dispatchEvent(new w.Event('change', {bubbles: true})); };

test('options: one row per rule; the bubble edits the message, saves it and previews the real dialog', () => {
  const fake = fakeChrome();
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  assert.equal(w.document.querySelectorAll('#tbody tr').length, 1, 'no extra row for the reminder');
  const row = w.document.querySelector('#tbody tr');
  const toggle = row.querySelector('.reminder-enabled');
  const bubble = row.querySelector('.reminder-bubble-button');
  assert.equal(toggle.checked, false);
  assert.equal(toggle.getAttribute('role'), 'switch');
  assert.ok(bubble.classList.contains('is-off'));
  assert.equal(bubble.classList.contains('has-message'), false);
  change(w, toggle, true);
  bubble.click();
  assert.equal($('reminder-bubble').hidden, false);
  assert.equal(bubble.getAttribute('aria-expanded'), 'true');
  assert.equal($('reminder-bubble-text').maxLength, 140);
  assert.equal(w.document.activeElement, $('reminder-bubble-text'));
  type(w, $('reminder-bubble-text'), '  Deploys only on Thursdays.  ');
  assert.ok(bubble.classList.contains('has-message'), 'a filled bubble means there is a message');
  assert.equal($('reminder-bubble-count').textContent, '30/140');
  $('reminder-bubble-preview').click();
  assert.ok(w.document.getElementById('chrome-envmarker-reminder'), 'the preview is the dialog people will see');
  w.document.getElementById('chrome-envmarker-reminder').remove();
  $('reminder-bubble-text').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
  assert.equal($('reminder-bubble').hidden, true);
  assert.equal(w.document.activeElement, bubble, 'focus goes back to the bubble');
  w.save_options();
  const saved = fake.calls.syncSet.at(-1).current_state.env_settings[0];
  assert.deepEqual(JSON.parse(JSON.stringify(saved.reminder)), {enabled: true, message: 'Deploys only on Thursdays.'});
  dom.window.close();
});

test('options: the bubble of a rule that is off says the message is kept, and turning off keeps it', () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [{...RULE, reminder: {enabled: true, message: 'Keep me'}}], hosted_file: '', auto_import: 0}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  const row = w.document.querySelector('#tbody tr');
  change(w, row.querySelector('.reminder-enabled'), false);
  row.querySelector('.reminder-bubble-button').click();
  assert.equal($('reminder-bubble-off').hidden, false);
  assert.equal($('reminder-bubble-text').value, 'Keep me');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal($('reminder-bubble').hidden, true);
  w.save_options();
  assert.deepEqual(JSON.parse(JSON.stringify(fake.calls.syncSet.at(-1).current_state.env_settings[0].reminder)), {enabled: false, message: 'Keep me'});
  dom.window.close();
});

test('options: search and the reminder filter show matching rows; hidden rows are still saved', async () => {
  const {w, $, dom, fake, visible} = longPage();
  assert.equal($('count-on').textContent, '(3)');
  assert.equal($('count-off').textContent, '(3)');
  w.document.querySelector('[data-filter="on"]').click();
  assert.deepEqual(visible(), ['PRODUCTION BILLING', 'PRODUCTION CRM', 'PRODUCTION ADMIN']);
  assert.equal(w.document.querySelector('[data-filter="on"]').getAttribute('aria-pressed'), 'true');
  assert.equal($('rule-meta').textContent, 'Showing 3 of 6');
  type(w, $('rule-search'), 'crm');
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(visible(), ['PRODUCTION CRM']);
  assert.equal($('count-all').textContent, '(2)', 'counts follow the search');
  type(w, $('rule-search'), 'nothing like this');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal($('rule-empty').hidden, false);
  $('rule-empty-clear').click();
  assert.equal(visible().length, 6);
  assert.equal($('rule-search').value, '');
  w.document.querySelector('[data-filter="off"]').click();
  w.save_options();
  assert.equal(fake.calls.syncSet.at(-1).current_state.env_settings.length, 6, 'rows outside the filter are saved too');
  dom.window.close();
});

test('options: a row switched while filtered stays in view until the filter changes', () => {
  const {w, dom, rows, visible} = longPage();
  w.document.querySelector('[data-filter="off"]').click();
  const uat = rows().find((r) => r.querySelector('.name').value === 'UAT CRM');
  change(w, uat.querySelector('.reminder-enabled'), true);
  assert.ok(visible().includes('UAT CRM'), 'the row does not jump out under the cursor');
  w.document.querySelector('[data-filter="off"]').click();
  assert.equal(visible().includes('UAT CRM'), false);
  dom.window.close();
});

test('options: select the filtered rows, turn the reminder on with one message, then undo', () => {
  const {w, $, dom, rows} = longPage();
  type(w, $('rule-search'), 'uat');
  w.LIST.query = 'uat'; w.apply_filter();
  change(w, $('select-all'), true);
  assert.equal($('bulk-bar').hidden, false);
  assert.equal($('bulk-count').textContent, 'Selected: 3');
  $('bulk-message').click();
  assert.equal($('bulk-message-row').hidden, false);
  type(w, $('bulk-message-text'), 'Customer test data.');
  assert.equal($('bulk-also-on').checked, true);
  $('bulk-apply').click();
  const uat = rows().filter((r) => r.querySelector('.name').value.startsWith('UAT'));
  assert.ok(uat.every((r) => r.querySelector('.reminder-enabled').checked && r.querySelector('.reminder-message').value === 'Customer test data.'));
  assert.equal($('toast-text').textContent, 'Message applied. Rules changed: 3.');
  assert.equal($('save-bar').hidden, false, 'nothing is saved until Save');
  $('toast-undo').click();
  const back = rows().filter((r) => r.querySelector('.name').value.startsWith('UAT'));
  assert.ok(back.every((r) => !r.querySelector('.reminder-enabled').checked && r.querySelector('.reminder-message').value === ''));
  assert.equal($('save-bar').hidden, true, 'undone: nothing left to save');
  assert.equal($('bulk-count').textContent, 'Selected: 3', 'the selection comes back too');
  dom.window.close();
});

test('options: bulk off keeps messages; the bar warns about replaced messages and rules outside the filter', () => {
  const {w, $, dom, rows} = longPage();
  rows().forEach((r) => { if (r.querySelector('.name').value.startsWith('PRODUCTION')) change(w, r.querySelector('.rule-select'), true); });
  $('bulk-off').click();
  assert.equal($('toast-text').textContent, 'Reminder turned off. Rules changed: 3. Messages are kept.');
  const billing = rows().find((r) => r.querySelector('.name').value === 'PRODUCTION BILLING');
  assert.equal(billing.querySelector('.reminder-message').value, 'Live data.');
  $('bulk-message').click();
  assert.equal($('bulk-message-text').value, 'Live data.', 'starts from the message they share');
  type(w, $('bulk-message-text'), 'Other');
  assert.match($('bulk-warn').textContent, /replaced: 1/);
  w.document.querySelector('[data-filter="on"]').click();
  assert.match($('bulk-out').textContent, /3/, 'selected rules hidden by the filter are counted');
  $('bulk-clear').click();
  assert.equal($('bulk-bar').hidden, true);
  dom.window.close();
});

test('options: Shift+click selects a range of visible rows', () => {
  const {w, $, dom, rows} = longPage();
  const boxes = rows().map((r) => r.querySelector('.rule-select'));
  // A click toggles the box, then the change event follows, as in a browser.
  boxes[1].click();
  boxes[4].dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true, shiftKey: true}));
  assert.equal($('bulk-count').textContent, 'Selected: 4');
  dom.window.close();
});

test('options: editing shows the unsaved bar; it saves, discards with undo, and leaving asks first', async () => {
  const {w, $, dom, fake, rows} = longPage();
  assert.equal($('save-bar').hidden, true);
  type(w, rows()[0].querySelector('.name'), 'PROD BILLING');
  assert.equal($('save-bar').hidden, false);
  assert.ok(w.document.body.classList.contains('has-unsaved'));
  const leave = new w.Event('beforeunload', {cancelable: true});
  w.dispatchEvent(leave);
  assert.equal(leave.defaultPrevented, true, 'unsaved: the browser asks before leaving');
  $('save-bar-save').click();
  assert.equal(fake.calls.syncSet.at(-1).current_state.env_settings[0].name, 'PROD BILLING');
  assert.equal($('save-bar').hidden, true);
  type(w, rows()[0].querySelector('.name'), 'OOPS');
  $('save-bar-discard').click();
  assert.equal(rows()[0].querySelector('.name').value, 'PROD BILLING');
  assert.equal($('toast-text').textContent, 'Changes discarded.');
  $('toast-undo').click();
  assert.equal(rows()[0].querySelector('.name').value, 'OOPS', 'a discard can be undone');
  const stay = new w.Event('beforeunload', {cancelable: true});
  type(w, rows()[0].querySelector('.name'), 'PROD BILLING');
  w.dispatchEvent(stay);
  assert.equal(stay.defaultPrevented, false, 'nothing unsaved: leaving is free');
  dom.window.close();
});

test('options: Ctrl/Cmd+S saves, "/" goes to the search, Escape clears the selection', () => {
  const {w, $, dom, fake, rows} = longPage();
  const before = fake.calls.syncSet.length;
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', {key: 's', metaKey: true, bubbles: true, cancelable: true}));
  assert.equal(fake.calls.syncSet.length, before + 1);
  w.document.body.focus();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', {key: '/', bubbles: true, cancelable: true}));
  assert.equal(w.document.activeElement, $('rule-search'));
  $('rule-search').blur();
  change(w, rows()[0].querySelector('.rule-select'), true);
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal($('bulk-bar').hidden, true);
  dom.window.close();
});

test('options: removing a rule asks nothing, says so, and can be undone; the count follows', () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [{...RULE, reminder: {enabled: true, message: 'x'}}, {...RULE, uuid: 'r2', address: 'qa.example.com'}], hosted_file: '', auto_import: 0}}});
  const {w, $, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  assert.equal(w.document.querySelectorAll('#tbody tr').length, 2);
  const remove = w.document.querySelector('#tbody .delete');
  assert.equal(remove.getAttribute('aria-label'), 'Remove PRODUCTION');
  remove.click();
  assert.equal(w.document.querySelectorAll('#tbody tr').length, 1);
  if ($('count-local')) assert.equal($('count-local').textContent, '(1)');
  assert.equal($('toast-text').textContent, 'PRODUCTION removed.');
  $('toast-undo').click();
  const rows = w.document.querySelectorAll('#tbody tr');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector('.reminder-message').value, 'x', 'the reminder comes back with the rule');
  dom.window.close();
});

test('options: adding a rule clears the search so the new row is visible and focused', async () => {
  const {w, $, dom, rows} = longPage();
  w.document.querySelector('[data-filter="on"]').click();
  w.add_more();
  const added = rows().at(-1);
  assert.equal(added.hidden, false);
  assert.equal(w.document.querySelector('[data-filter="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(w.document.activeElement, added.querySelector('.name'));
  assert.equal($('save-bar').hidden, false, 'a new row is an unsaved change');
  dom.window.close();
});

test('options: saving from another place redraws the list but keeps search, filter and selection', () => {
  const {w, $, dom, fake, rows, visible} = longPage();
  w.document.querySelector('[data-filter="on"]').click();
  change(w, rows()[0].querySelector('.rule-select'), true);
  fake.listeners.storage({current_state: {newValue: fake.sync.current_state}}, 'sync');
  assert.deepEqual(visible(), ['PRODUCTION BILLING', 'PRODUCTION CRM', 'PRODUCTION ADMIN']);
  assert.equal($('bulk-count').textContent, 'Selected: 1');
  dom.window.close();
});

test('popup: the message can be written in the popup too, behind the same speech bubble', () => {
  const fake = fakeChrome({sync: {current_state: {env_settings: [RULE], hosted_file: '', auto_import: 0}}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake);
  w.set_default_values();
  assert.equal($('reminder').getAttribute('role'), 'switch');
  assert.equal($('reminder-message-row').hidden, true, 'closed until someone opens it: the popup stays short');
  $('reminder-message-button').click();
  assert.equal($('reminder-message-row').hidden, false);
  assert.equal($('reminder-message-button').getAttribute('aria-expanded'), 'true');
  $('reminder').checked = true;
  $('reminder').dispatchEvent(new w.Event('change'));
  type(w, $('reminder-message'), ' Real customers.\n ');
  assert.ok($('reminder-message-button').classList.contains('has-message'));
  w.saveData();
  assert.deepEqual(JSON.parse(JSON.stringify(fake.calls.syncSet.at(-1).current_state.env_settings[0].reminder)), {enabled: true, message: 'Real customers.'});
  dom.window.close();
});

test('options: a team rule with the reminder on says so in the read-only table', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  const config = TEAM_CONFIG();
  config.organizations[0].projects[0].rules[0].reminder = {enabled: true, message: 'Careful'};
  w.render_team_rules({...CONNECTED(), config});
  assert.ok(w.document.querySelector('.team-rules-table .rule-reminder'));
  dom.window.close();
});

test('import and export keep a rule reminder; a malformed one is dropped, never the rule', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  const out = w._normalizeSettings([
    {...RULE, reminder: {enabled: true, message: 'Line\none' + 'x'.repeat(200)}},
    {...RULE, uuid: 'r2', reminder: 'yes'},
    {...RULE, uuid: 'r3', reminder: {enabled: 'true'}},
  ]);
  assert.equal(out[0].reminder.enabled, true);
  assert.equal(out[0].reminder.message.length, 140);
  assert.equal(out[0].reminder.message.includes('\n'), false);
  assert.equal('reminder' in out[1], false);
  assert.equal('reminder' in out[2], false, 'only the boolean true turns it on');
  dom.window.close();
});

test('worker: the reminder shows once per environment and tab; links inside it do not repeat it', async () => {
  const fake = fakeChrome();
  const session = {};
  const removed = [];
  fake.chrome.storage.session = {
    get(key, cb) { cb({[key]: session[key]}); },
    set(value, cb) { Object.assign(session, value); cb && cb(); },
  };
  fake.chrome.tabs.onRemoved = {addListener(fn) { removed.push(fn); }};
  const {w, dom} = worker(fake);
  const tab = (id) => ({id: 'ext', tab: {id}});
  const ask = (id, rule, force) => w.routeMessage({action: 'reminderCheck', rule, force}, tab(id));
  await flush();
  const writesBefore = fake.calls.syncSet.length + fake.calls.localSet.length;
  assert.deepEqual({...await ask(1, 'p1', false)}, {show: true}, 'first page of the environment');
  assert.deepEqual({...await ask(1, 'p1', false)}, {show: false}, 'a link inside it');
  assert.deepEqual({...await ask(1, 'p1', true)}, {show: true}, 'a reload always reminds');
  assert.deepEqual({...await ask(2, 'p1', false)}, {show: true}, 'another tab is reminded on its own');
  assert.deepEqual({...await ask(1, 'q1', false)}, {show: true}, 'another environment');
  await ask(1, null, false);
  assert.deepEqual({...await ask(1, 'q1', false)}, {show: true}, 'leaving and coming back reminds again');
  await Promise.all([ask(3, 'p1'), ask(4, 'p2')]);
  assert.equal((await ask(3, 'p1')).show, false, 'parallel tabs keep both entries');
  assert.equal((await ask(4, 'p2')).show, false);
  removed.forEach((fn) => fn(2));
  await flush();
  assert.equal('2' in session.reminded_tabs, false, 'a closed tab is forgotten');
  assert.deepEqual(Object.keys(session), ['reminded_tabs'], 'only rule ids per tab, in session memory');
  assert.equal(fake.calls.syncSet.length + fake.calls.localSet.length, writesBefore, 'nothing written to synced or local storage');
  // Only this extension's content scripts, and only a rule id.
  assert.equal(w.routeMessage({action: 'reminderCheck', rule: 'p1'}, {id: 'other', tab: {id: 1}}), null);
  assert.equal(w.routeMessage({action: 'reminderCheck', rule: 'p1'}, {id: 'ext'}), null, 'not from an extension page');
  assert.equal(w.routeMessage({action: 'reminderCheck', rule: {}}, tab(1)), null);
  assert.equal(w.routeMessage({action: 'reminderCheck', rule: 'x'.repeat(301)}, tab(1)), null);
  dom.window.close();
});

test('popup: the reminder explanation sits behind an "i" that opens on click and closes with Escape', () => {
  const fake = fakeChrome({messages: {__ReminderInfo__: 'Sobre o lembrete'}});
  const {w, $, dom} = openPage('html/popup.html', POPUP, fake); // wires the "i" on load
  const info = $('reminder-info');
  assert.equal(info.getAttribute('aria-label'), 'Sobre o lembrete');
  assert.equal($('reminder').getAttribute('aria-describedby'), 'reminder-hint', 'screen readers still hear it with the box');
  assert.equal($('reminder-hint').classList.contains('is-open'), false);
  info.click();
  assert.equal($('reminder-hint').classList.contains('is-open'), true);
  assert.equal(info.getAttribute('aria-expanded'), 'true');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape'}));
  assert.equal($('reminder-hint').classList.contains('is-open'), false);
  info.click();
  w.document.body.click();
  assert.equal($('reminder-hint').classList.contains('is-open'), false, 'a click elsewhere closes it');
  dom.window.close();
});

test('options: a refused save never claims the reminder was saved', () => {
  const fake = fakeChrome();
  const {w, dom} = openPage('html/options.html', OPTIONS, fake);
  w.restore_options();
  w.document.querySelector('.reminder-enabled').checked = true;
  fake.chrome.storage.sync.set = (_, cb) => {
    fake.chrome.runtime.lastError = {message: 'quota exceeded'};
    cb();
    fake.chrome.runtime.lastError = undefined;
  };
  w.save_options();
  const status = w.document.getElementById('status');
  assert.equal(status.classList.contains('success'), false);
  assert.equal(status.classList.contains('error'), true);
  dom.window.close();
});

test('options: a save notification preserves focus and newer edits, another writer still refreshes', () => {
  const {w, dom, fake, rows} = longPage();
  const name = rows()[0].querySelector('.name');
  w.save_options();
  name.focus();
  type(w, name, 'EDIT AFTER SAVE');
  const current = fake.calls.syncSet.at(-1).current_state;
  fake.sync.current_state = current;
  fake.listeners.storage({current_state: {newValue: current}}, 'sync');
  assert.equal(w.document.activeElement, name);
  assert.equal(rows()[0].querySelector('.name').value, 'EDIT AFTER SAVE');
  assert.equal(w._isDirty(), true);
  w.save_options();
  const external = JSON.parse(JSON.stringify(fake.calls.syncSet.at(-1).current_state));
  external.env_settings[0].name = 'FROM POPUP';
  fake.sync.current_state = external;
  fake.listeners.storage({current_state: {newValue: external}}, 'sync');
  assert.equal(rows()[0].querySelector('.name').value, 'FROM POPUP');
  dom.window.close();
});

test('options: long lists install a picker only on first focus and preserve the initial color', () => {
  const {w, dom, rows} = longPage();
  w._renderRows(Array.from({length: 60}, (_, i) => ({...RULE, uuid: 'id-' + i})));
  const field = rows()[0].querySelector('.color');
  const before = field.value;
  assert.equal(field.hasAttribute('data-jscolor'), false);
  field.focus();
  assert.equal(field.hasAttribute('data-jscolor'), true);
  assert.equal(field.value, before);
  assert.equal(rows()[1].querySelector('.color').hasAttribute('data-jscolor'), false);
  dom.window.close();
});

test('options: a background tab coalesces sync events and reads the latest list on return', () => {
  const {w, dom, fake, rows} = longPage();
  const original = rows()[0];
  let visibility = 'hidden';
  Object.defineProperty(w.document, 'visibilityState', {get: () => visibility});
  for (const name of ['FIRST', 'LATEST']) {
    fake.sync.current_state.env_settings[0].name = name;
    fake.listeners.storage({current_state: {newValue: fake.sync.current_state}}, 'sync');
    assert.equal(rows()[0], original);
  }
  visibility = 'visible';
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  assert.equal(rows()[0].querySelector('.name').value, 'LATEST');
  dom.window.close();
});
