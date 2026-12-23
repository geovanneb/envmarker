// Release packaging: the Firebase config an official release may use, and
// one package per store.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../build/write-firebase-config.mjs');
const valid = {apiKey: 'key', projectId: 'environment-marker-app', appId: '1:2:web:3'};

test('release config: production web config is accepted', async () => {
  const {parseReleaseConfig} = await load();
  assert.deepEqual(parseReleaseConfig(JSON.stringify(valid)), valid);
});

test('release config: a release never ships without remote messages', async () => {
  const {parseReleaseConfig} = await load();
  assert.throws(() => parseReleaseConfig(undefined), /Set the FIREBASE_CONFIG_JSON/);
  assert.throws(() => parseReleaseConfig('  '), /Set the FIREBASE_CONFIG_JSON/);
  assert.throws(() => parseReleaseConfig('{nope'), /not valid JSON/);
});

test('release config: template placeholders and missing keys are refused', async () => {
  const {parseReleaseConfig} = await load();
  const template = fs.readFileSync(path.join(__dirname, '../app/config/firebase-config.template.json'), 'utf8');
  assert.throws(() => parseReleaseConfig(template), /missing: apiKey, projectId, appId/);
  assert.throws(() => parseReleaseConfig(JSON.stringify({...valid, appId: ''})), /missing: appId/);
});

test('release config: only the production project', async () => {
  const {parseReleaseConfig} = await load();
  assert.throws(() => parseReleaseConfig(JSON.stringify({...valid, projectId: 'someone-elses-project'})),
    /must point at production/);
});

// The v1.4.0 tag failed here (23/12/2026): the worker started reading a new
// module that the release check did not provide.
test('release check: the worker starts and shows its Firebase config', async () => {
  const {readWorkerFirebaseConfig} = await import('../build/read-worker-config.mjs');
  const source = fs.readFileSync(path.join(__dirname, '../app/background.js'), 'utf8')
    .replace('%%FIREBASE_CONFIG%%', JSON.stringify(valid));
  assert.equal(JSON.stringify(readWorkerFirebaseConfig(source)), JSON.stringify(valid));
  // A start that fails is caught inside the worker and rejects right after.
  await new Promise((resolve) => setImmediate(resolve));
});

test('release packages: one script per store', () => {
  const {scripts} = require('../package.json');
  for (const name of ['package', 'package:edge', 'package:opera', 'package:firefox', 'package:safari', 'package:all']) {
    assert.ok(scripts[name], `missing npm script ${name}`);
  }
});
