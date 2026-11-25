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
