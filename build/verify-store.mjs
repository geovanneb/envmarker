// Inspect the resources actually archived for a store, including the copy
// inside the Safari Xcode project. Run from the extension repository.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
import {parseReleaseConfig} from './write-firebase-config.mjs';

const version = JSON.parse(fs.readFileSync('app/manifest.json')).version;
const site = 'https://environmentmarker.io';
const app = 'https://app.environmentmarker.io';
const api = 'https://us-central1-environment-marker-app.cloudfunctions.net';
const stores = process.argv.slice(2);
assert.ok(stores.length, 'Pass the store names to check.');
for (const store of stores) {
  const zip = `package/Environment Marker-${version}-${store}.zip`;
  const prefix = store === 'safari-xcode' ? 'Environment Marker/Environment Marker Extension/Resources/' : '';
  const read = path => execFileSync('unzip', ['-p', zip, prefix + path], {encoding: 'utf8'});
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.permissions.toSorted(), ['alarms', 'storage']);
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  const env = vm.runInNewContext(read('scripts/env.js') + '\nJSON.stringify(ENVMARKER_ENV)');
  assert.deepEqual(JSON.parse(env), {apiBase: api, appOrigin: app, appOrigins: [app]});
  assert.equal(vm.runInNewContext(read('scripts/util.js') + '\nENVMARKER_MARKETING_URL'), site);
  for (const page of ['popup', 'options']) {
    const html = read(`html/${page}.html`);
    assert.ok(html.includes(`href="${site}/help?from=extension"`));
    assert.ok(html.includes(`href="${site}"`));
  }
  let firebaseConfig;
  const event = {addListener() {}};
  const worker = {
    self: {}, EnvManaged: {}, importScripts() {},
    chrome: {runtime: {onInstalled: event, onStartup: event, onMessage: event}, alarms: {onAlarm: event}},
    firebase: {initializeApp(config) { firebaseConfig = config; },
      remoteConfig: () => ({settings: {}, fetchAndActivate: () => new Promise(() => {})})},
  };
  vm.runInNewContext(read('background.js'), worker, {timeout: 1000});
  parseReleaseConfig(JSON.stringify(firebaseConfig));
  console.log(`${store} ${version}: production site, app, API, Firebase config and permissions verified.`);
}
