// Runs a packaged background.js far enough to see which Firebase config it
// starts with. Every global the worker reads while it starts must exist
// here: a missing one fails the release check, not the extension.
// tests/release.test.js runs it on every pull request, because
// verify-store.mjs itself only runs on a release tag.
import vm from 'node:vm';

export function readWorkerFirebaseConfig(source) {
  let firebaseConfig;
  const event = {addListener() {}};
  const worker = {
    self: {}, EnvManaged: {}, EnvWhatsNew: {}, importScripts() {},
    chrome: {runtime: {onInstalled: event, onStartup: event, onMessage: event}, alarms: {onAlarm: event}},
    firebase: {initializeApp(config) { firebaseConfig = config; },
      remoteConfig: () => ({settings: {}, fetchAndActivate: () => new Promise(() => {})})},
  };
  vm.runInNewContext(source, worker, {timeout: 1000});
  return firebaseConfig;
}
