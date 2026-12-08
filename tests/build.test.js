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

// 08/12/2026: the go-live smoke build (runbook) uses the prelaunch app and
// site with the production API. Naming the production API on purpose is
// allowed; a production app or site link left in that build still fails.
test('build: prelaunch app and site with the production API pass; other production links fail', { timeout: 180000 }, async () => {
  const {execFileSync} = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = path.join(__dirname, '..');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'envmarker-build-prelaunch-'));
  const PRELAUNCH = {
    ENVMARKER_API_BASE: 'https://us-central1-environment-marker-app.cloudfunctions.net/',
    ENVMARKER_APP_ORIGIN: 'https://app-prelaunch.example.test',
    ENVMARKER_SITE_URL: 'https://site-prelaunch.example.test',
  };
  const run = (task, env) => execFileSync('npx', ['gulp', task], {cwd: root, env: {...process.env, ENVMARKER_OUT_DIR: out, ...env}, stdio: 'pipe'});
  try {
    run('build', PRELAUNCH);
    const envJs = fs.readFileSync(path.join(out, 'scripts/env.js'), 'utf8');
    assert.match(envJs, /"apiBase":"https:\/\/us-central1-environment-marker-app\.cloudfunctions\.net"/);
    assert.match(envJs, /"appOrigin":"https:\/\/app-prelaunch\.example\.test"/);
    fs.appendFileSync(path.join(out, 'scripts/popup.js'), '\n// https://app.environmentmarker.io\n');
    assert.throws(() => run('verify-build', PRELAUNCH), /Production links in a non-production build: scripts\/popup\.js: https:\/\/app\.environmentmarker\.io/);
  } finally {
    fs.rmSync(out, {recursive: true, force: true});
  }
});

// QA 01/12/2026: a DEV build sent "Help and docs" and "for Teams" links to
// production. A DEV build points every link at DEV, a half-configured build
// is refused, and a production link left in a DEV build fails the build.
test('build: DEV points every link at DEV; partial or leaky environments fail', { timeout: 180000 }, async () => {
  const {execFileSync} = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = path.join(__dirname, '..');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'envmarker-build-dev-'));
  const DEV = {
    ENVMARKER_API_BASE: 'https://functions.dev.example.test',
    ENVMARKER_APP_ORIGIN: 'https://app.dev.example.test',
    ENVMARKER_SITE_URL: 'https://site.dev.example.test',
  };
  const run = (task, env) => execFileSync('npx', ['gulp', task], {cwd: root, env: {...process.env, ENVMARKER_OUT_DIR: out, ...env}, stdio: 'pipe'});
  try {
    run('build', DEV);
    const read = (rel) => fs.readFileSync(path.join(out, rel), 'utf8');
    const pages = read('html/popup.html') + read('html/options.html') + read('scripts/util.js') + read('scripts/env.js');
    assert.doesNotMatch(pages, /https:\/\/(app\.)?environmentmarker\.io/);
    assert.match(read('html/popup.html'), /href="https:\/\/site\.dev\.example\.test\/help\?from=extension"/);
    assert.match(read('scripts/util.js'), /site\.dev\.example\.test/);
    // A production link sneaking into a DEV build fails verification.
    fs.appendFileSync(path.join(out, 'scripts/popup.js'), '\n// https://environmentmarker.io\n');
    assert.throws(() => run('verify-build', DEV), /Production links in a non-production build/);
    // Backend on DEV without naming the site is refused up front.
    assert.throws(() => run('build', {...DEV, ENVMARKER_SITE_URL: ''}), /ENVMARKER_SITE_URL is required/);
  } finally {
    fs.rmSync(out, {recursive: true, force: true});
  }
});
