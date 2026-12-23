// Safari refuses a write when the old value has a non-ASCII character and the
// new one is shorter (found in the 1.4.0 tests, 24/12/2026).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const read = (file) => fs.readFileSync(path.join(__dirname, '../app', file), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const REFUSED = 'Invalid call to browser.storage.sync.set(). Exceeded storage quota.';

/**
 * Storage area with WebKit's own arithmetic (WebExtensionStorageSQLiteStore,
 * getStorageSizeForAllKeys): the total is SUM(LENGTH()) in characters, while
 * the old values, read back from SQLite, count two bytes per character once
 * one of them is non-ASCII. Below zero the unsigned size wraps around.
 */
function webkitArea(runtime, name, over = {}) {
  const store = new Map();
  const calls = [];
  const bytes = (text, wide) => text.length * (wide.test(text) ? 2 : 1);
  // Like a browser, each callback sees only the error of its own call.
  const answer = (cb, message, value) => {
    const outer = runtime.lastError;
    runtime.lastError = message ? {message} : undefined;
    if (cb) cb(value);
    runtime.lastError = outer;
  };
  return {
    store, calls,
    value: (key) => (store.has(key) ? JSON.parse(store.get(key)) : undefined),
    get(keys, cb) {
      const defaults = typeof keys === 'object' && !Array.isArray(keys) ? keys : null;
      const out = {...(defaults || {})};
      (defaults ? Object.keys(defaults) : [].concat(keys)).forEach((k) => { if (store.has(k)) out[k] = JSON.parse(store.get(k)); });
      answer(cb, null, out);
    },
    set(item, cb) {
      calls.push(Object.keys(item));
      if (over.refuse && over.refuse(item)) return answer(cb, over.message || REFUSED);
      let size = 0;
      store.forEach((v, k) => { size += [...k].length + [...v].length; });
      for (const [k, v] of Object.entries(item)) {
        const old = store.get(k);
        if (old !== undefined) size -= k.length + bytes(old, /[^\u0000-\u007f]/);
        size += k.length + bytes(JSON.stringify(v), /[^\u0000-\u00ff]/);
      }
      if (size < 0) return answer(cb, REFUSED);
      Object.entries(item).forEach(([k, v]) => store.set(k, JSON.stringify(v)));
      answer(cb);
    },
    remove(keys, cb) { [].concat(keys).forEach((k) => store.delete(k)); answer(cb); },
  };
}

function safari({origin = 'safari-web-extension://id/', sync, local, scripts = []} = {}) {
  const w = new JSDOM('', {runScripts: 'outside-only'}).window;
  const runtime = {lastError: undefined, getURL: (p) => origin + p};
  w.chrome = {runtime, storage: {sync: webkitArea(runtime, 'sync', sync), local: webkitArea(runtime, 'local', local)}};
  ['scripts/defaults.js', ...scripts].forEach((f) => w.eval(read(f)));
  return {w, sync: w.chrome.storage.sync, local: w.chrome.storage.local,
    write: (state) => new Promise((resolve) => w.EnvState.write(state, resolve)),
    set: (area, item) => new Promise((resolve) => w.EnvStorage.set(area, item, resolve))};
}

const rule = (uuid, name, reminder) => ({uuid, name, address: 'app.example.com', color: 'rgba(0, 0, 0, 1)', position: 1, ...(reminder && {reminder})});
const state = (...rules) => ({last_update: 1, env_settings: rules, hosted_file: '', auto_import: 0});

test('the fake storage refuses what Safari refuses: 13 characters shorter pass, 14 fail', () => {
  const t = safari();
  const raw = (value) => { let error; t.sync.set({current_state: value}, () => { error = t.w.chrome.runtime.lastError; }); return error && error.message; };
  assert.equal(raw('ç'.repeat(100)), undefined);
  assert.equal(raw('x'.repeat(87)), undefined);
  raw('ç'.repeat(100));
  assert.equal(raw('x'.repeat(86)), REFUSED);
  assert.equal(raw('ç' + 'x'.repeat(85)), REFUSED);
});

for (const [name, before, after] of [
  ['a reminder message with accents', state(rule('a', 'PROD', {enabled: false, message: 'Atenção, produção!'})), state(rule('a', 'PROD'))],
  ['a reminder message with emoji', state(rule('a', 'PROD', {enabled: true, message: '😀 本番'})), state(rule('a', 'PROD'))],
  ['a rule with an accent in its name', state(rule('a', 'DEV'), rule('b', 'PRODUÇÃO')), state(rule('a', 'DEV'))],
  ['one accented rule while another stays', state(rule('a', 'PRÉ'), rule('b', 'PRODUÇÃO')), state(rule('a', 'PRÉ'))],
]) {
  test(`Safari: deleting ${name} is saved and leaves nothing behind`, async () => {
    const t = safari();
    assert.equal(await t.write(before), undefined);
    assert.equal(await t.write(after), undefined);
    assert.deepEqual(t.sync.value('current_state'), after);
    assert.deepEqual([...t.sync.store.keys()], ['current_state']);
    assert.ok(t.sync.calls.length > 2, 'the first try was refused');
  });
}

test('Safari: a long accented list goes from local back to sync, in ballast pieces under the item limit', async () => {
  const t = safari();
  const many = state(...Array.from({length: 200}, (_, i) => rule('u' + i, 'PRODUÇÃO ' + i)));
  assert.equal(await t.write(many), undefined);
  assert.equal(t.sync.value('current_state').stored_locally, true);
  const fewer = state(...many.env_settings.slice(0, 100));
  assert.equal(await t.write(fewer), undefined);
  assert.equal(t.local.value('current_state').env_settings.length, 100);
  assert.ok(t.local.calls.some((keys) => keys.length > 1), 'several ballast keys');
  assert.deepEqual([...t.local.store.keys()], ['current_state']);
  assert.equal(await t.write(state(rule('a', 'DEV'))), undefined);
  assert.equal(t.local.store.size, 0);
});

test('Safari: leaving the team clears labels with accents', async () => {
  const t = safari({scripts: ['scripts/env.js', 'scripts/matcher.js', 'scripts/managed.js']});
  const {MANAGED_KEY, SESSION_KEY} = t.w.EnvManaged;
  await t.set(t.local, {[SESSION_KEY]: {}, [MANAGED_KEY]: {status: 'ok', rules: Array.from({length: 5}, (_, i) => rule('t' + i, 'PRODUÇÃO ' + i))}});
  const signedOut = await t.w.EnvManaged.disconnectHere({storage: t.local, apiBase: ''});
  assert.deepEqual(t.local.value(MANAGED_KEY), plain(signedOut));
  assert.equal(t.local.calls.some((keys) => /ballast/.test(keys[0])), true);
});

test('a refusal that is not this bug is reported once, without ballast', async () => {
  const before = {k: 'ç'.repeat(50)};
  for (const over of [
    {origin: 'chrome-extension://id/'},
    {sync: {refuse: (item) => item.k === 'new', message: 'Disk is full.'}},
    {sync: {refuse: (item) => item.k === 'new'}, first: {k: 'x'.repeat(50)}},
  ]) {
    const t = safari(over);
    await t.set(t.sync, over.first || before);
    const error = await t.set(t.sync, {k: 'new'});
    assert.ok(error instanceof t.w.Error);
    assert.equal(t.sync.calls.length, 2);
    assert.deepEqual(t.sync.value('k'), (over.first || before).k, 'the old value stays');
  }
});

test('Safari: a real quota error is still reported, keeps the old value and cleans the ballast', async () => {
  for (const refuse of [(item) => item.k === 'new', (item) => item.k === 'new' || /ballast/.test(Object.keys(item)[0])]) {
    const t = safari({sync: {refuse}});
    await t.set(t.sync, {k: 'ç'.repeat(50)});
    assert.match((await t.set(t.sync, {k: 'new'})).message, /quota/);
    assert.equal(t.sync.value('k'), 'ç'.repeat(50));
    assert.deepEqual([...t.sync.store.keys()], ['k']);
  }
});
