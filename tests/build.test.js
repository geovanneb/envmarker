// Build-time environment (gulp "env" task): what a build may point at.
const {test} = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../build/envConfig.mjs');

test('build env: production defaults are kept when nothing is set', async () => {
  const {resolveEnv} = await load();
  assert.equal(resolveEnv(undefined, undefined), null);
  assert.throws(() => resolveEnv('https://api.test', undefined), /both/);
});

test('build env: https anywhere, http only on loopback (local emulators)', async () => {
  const {resolveEnv} = await load();
  const env = resolveEnv('http://127.0.0.1:5001/demo-environment-marker/us-central1/', 'http://localhost:5173, https://app.example.com');
  assert.deepEqual(env, {
    apiBase: 'http://127.0.0.1:5001/demo-environment-marker/us-central1',
    appOrigin: 'http://localhost:5173',
    appOrigins: ['http://localhost:5173', 'https://app.example.com'],
  });
  for (const bad of ['http://app.example.com', 'http://192.168.0.10', 'https://user:pw@api.test', 'https://api.test/?x=1', 'https://api.test/#a', 'ftp://localhost']) {
    assert.throws(() => resolveEnv(bad, 'https://app.example.com'), /plain https/, bad);
    assert.throws(() => resolveEnv('https://api.test', bad), /plain https/, bad);
  }
});

// 01/12/2026: a build reported success without jscolor.min.js (the popup and
// the options page then failed to load). A real build must contain every
// runtime library, and the build itself refuses an incomplete output.
test('build: a real build has every runtime library and verifies itself', { timeout: 120000 }, async () => {
  const {execFileSync} = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = path.join(__dirname, '..');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'envmarker-build-'));
  try {
    execFileSync('npx', ['gulp', 'build'], {cwd: root, env: {...process.env, ENVMARKER_OUT_DIR: out}, stdio: 'pipe'});
    for (const lib of ['scripts/libs/@eastdesire/jscolor/jscolor.min.js', 'scripts/libs/firebase/firebase-app-compat.js',
      'scripts/libs/firebase/firebase-remote-config-compat.js', 'scripts/libs/textfit/textFit.min.js']) {
      assert.ok(fs.statSync(path.join(out, lib)).size > 0, lib);
    }
    fs.rmSync(path.join(out, 'scripts/libs/@eastdesire/jscolor/jscolor.min.js'));
    assert.throws(() => execFileSync('npx', ['gulp', 'verify-build'], {cwd: root, env: {...process.env, ENVMARKER_OUT_DIR: out}, stdio: 'pipe'}),
      /jscolor\.min\.js/);
  } finally {
    fs.rmSync(out, {recursive: true, force: true});
  }
});
