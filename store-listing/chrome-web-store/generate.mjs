// Chrome Web Store listing images for every language of the extension:
// 5 screenshots (1280x800), the small promo tile (440x280) and the marquee
// (1400x560). The pictures are the real extension (built from this repo)
// on made-up sites ("Brightwave", served by Playwright's router), so no
// request leaves the machine: the build has no Firebase config and its API
// points to a closed local port.
//
//   node store-listing/chrome-web-store/generate.mjs            all languages
//   STORE_LANGS=en,ja node store-listing/chrome-web-store/generate.mjs
//
// Needs the e2e dependencies (cd ../e2e && npm ci) and macOS for the
// extension's language (Chromium reads AppleLanguages there).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, '..', '..');
const ROOT = path.resolve(EXT, '..');
const { chromium } = await import(pathToFileURL(path.join(ROOT, 'e2e/node_modules/@playwright/test/index.mjs')).href);
const { customerApp } = await import(pathToFileURL(path.join(ROOT, 'e2e/screenshots/fake-sites.mjs')).href);

const TEXTS = JSON.parse(fs.readFileSync(path.join(HERE, 'texts.json'), 'utf8'));
const LANGS = (process.env.STORE_LANGS || Object.keys(TEXTS).join(',')).split(',');
const CHROMIUM_LANG = { pt_BR: 'pt-BR', zh_CN: 'zh-CN' };
const BUILD = fs.mkdtempSync(path.join(os.tmpdir(), 'em-store-ext-'));

// ---- The extension, production code, no backend. --------------------------
execFileSync('node', ['node_modules/gulp/bin/gulp.js', 'build'], {
  cwd: EXT, stdio: 'ignore',
  env: {
    ...process.env, ENVMARKER_OUT_DIR: BUILD, ENVMARKER_DISABLE_REMOTE_CONFIG: '1',
    ENVMARKER_API_BASE: 'http://127.0.0.1:9', ENVMARKER_APP_ORIGIN: 'http://127.0.0.1:9',
    ENVMARKER_SITE_URL: 'https://environmentmarker.io',
  },
});

const HOSTS = {
  'app.brightwave.example': 'Production',
  'staging.brightwave.example': 'Staging',
  'qa.brightwave.example': 'QA',
  'dev-42.brightwave.example': 'Dev',
};
const RULES = [
  { uuid: 'store-0001', name: 'PRODUCTION', address: 'app.brightwave.example', color: 'rgba(214, 58, 57, 1)', fontSize: 'auto', position: 1 },
  { uuid: 'store-0002', name: 'STAGING', address: 'staging.brightwave.example', color: 'rgba(232, 89, 12, 1)', fontSize: 'auto', position: 2 },
  { uuid: 'store-0003', name: 'QA', address: 'regex:^qa\\.brightwave\\.example$', color: 'rgba(112, 72, 232, 0.9)', fontSize: '25px', position: 3 },
  { uuid: 'store-0004', name: 'DEV', address: 'regex:^dev-\\d+\\.brightwave\\.example$', color: 'rgba(47, 158, 68, 1)', fontSize: 'auto', position: 5 },
  { uuid: 'store-0005', name: 'LOCAL', address: 'localhost:3000', color: 'rgba(73, 80, 87, 0.8)', fontSize: '15px', position: 4 },
];
const TEAM = {
  schemaVersion: 1, configVersion: 'store', generatedAt: Date.now(), expiresAt: Date.now() + 365 * 86_400_000, uid: 'store-user',
  account: { email: 'maya@brightwave.example' },
  organizations: [{ orgId: 'brightwave', name: 'Brightwave Labs', projects: [
    { projectId: 'billing', name: 'Billing', rules: [
      { ruleId: 'b1', name: 'PRODUCTION', address: 'app.brightwave.example', color: 'd63a39', position: 5 },
      { ruleId: 'b2', name: 'STAGING', address: 'staging.brightwave.example', color: 'e8590c', position: 1 },
      { ruleId: 'b3', name: 'QA', address: 'regex:^qa\\.brightwave\\.example$', color: '7048e8', position: 2 },
    ] },
    { projectId: 'portal', name: 'Customer portal', rules: [
      { ruleId: 'p1', name: 'PRODUCTION', address: 'portal.brightwave.example', color: 'd63a39', position: 5 },
      { ruleId: 'p2', name: 'DEV', address: 'regex:^dev-\\d+\\.portal\\.brightwave\\.example$', color: '2f9e44', position: 3 },
    ] },
  ] }],
};

const TEST_BROWSER = 'com.google.chrome.for.testing';
function previousLanguages() {
  if (process.platform !== 'darwin') return [];
  try {
    const data = execFileSync('defaults', ['read', TEST_BROWSER, 'AppleLanguages'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return data.split('\n').slice(1, -2).map(s => s.trim().replace(/[",]/g, '')).filter(Boolean);
  } catch { return []; }
}
const initialLanguages = previousLanguages();
function browserLanguage(lang) {
  if (process.platform !== 'darwin') return;
  if (lang) execFileSync('defaults', ['write', TEST_BROWSER, 'AppleLanguages', '-array', lang]);
  else if (initialLanguages.length) execFileSync('defaults', ['write', TEST_BROWSER, 'AppleLanguages', '-array', ...initialLanguages]);
  else try { execFileSync('defaults', ['delete', TEST_BROWSER, 'AppleLanguages'], { stdio: 'ignore' }); } catch { /* not set */ }
}

const png = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;
const asset = (file) => `data:${file.endsWith('.svg') ? 'image/svg+xml' : 'image/png'};base64,${fs.readFileSync(file).toString('base64')}`;
const LOGO = asset(path.join(EXT, 'app/images/logo.svg'));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

async function captures(lang) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'em-store-profile-'));
  const chromiumLang = CHROMIUM_LANG[lang] || lang;
  browserLanguage(chromiumLang);
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !process.env.HEADED,
    args: ['--proxy-server=http://localhost:1', `--lang=${chromiumLang}`, `--disable-extensions-except=${BUILD}`, `--load-extension=${BUILD}`],
    locale: chromiumLang, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce',
  });
  await context.route(/^https:\/\/[a-z0-9-]+\.brightwave\.example\//, (route) => {
    const host = new URL(route.request().url()).host;
    route.fulfill({ status: 200, contentType: 'text/html', body: customerApp({ environment: HOSTS[host] || 'Production' }) });
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) {
    const waiting = context.waitForEvent('serviceworker', { timeout: 30_000 });
    const blank = await context.newPage();
    await blank.goto('about:blank');
    worker = context.serviceWorkers()[0] ?? await waiting;
    await blank.close();
  }
  const id = new URL(worker.url()).host;
  await worker.evaluate((env_settings) => new Promise((r) => chrome.storage.sync.set({
    current_state: { last_update: Date.now(), env_settings, hosted_file: '', auto_import: 0 }, alert_messages: [],
  }, r)), RULES);

  const page = context.pages()[0] ?? await context.newPage();
  const shot = async (url) => {
    await page.goto(url);
    await page.waitForFunction(() => document.querySelectorAll('#chrome-envmarker').length > 0, null, { timeout: 15_000 });
    await page.waitForTimeout(700);
    return page.screenshot();
  };
  const out = {};
  out.production = await shot('https://app.brightwave.example/invoices');
  out.staging = await shot('https://staging.brightwave.example/invoices');

  // The popup over the staging page, as in the docs pipeline.
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes('staging.'))?.id);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 440, height: 900 });
  await popup.addInitScript((tabId) => {
    const tab = { id: tabId, url: 'https://staging.brightwave.example/invoices', active: true };
    chrome.tabs.query = (info, cb) => { if (cb) cb([tab]); return Promise.resolve([tab]); };
    window.close = () => {};
  }, tabId);
  await popup.goto(`chrome-extension://${id}/html/popup.html`);
  await popup.waitForTimeout(1000);
  const popupHeight = await popup.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height) + 16);
  out.popup = await popup.screenshot({ clip: { x: 0, y: 0, width: 440, height: Math.min(popupHeight, 700) } });
  await popup.close();

  await worker.evaluate(async () => {
    const { current_state } = await chrome.storage.sync.get('current_state');
    current_state.env_settings[0].reminder = { enabled: true, message: '' };
    current_state.last_update = Date.now();
    await chrome.storage.sync.set({ current_state });
  });
  await page.bringToFront();
  await page.goto('https://app.brightwave.example/invoices');
  await page.waitForSelector('#chrome-envmarker-reminder', { state: 'attached', timeout: 5000 });
  await page.waitForTimeout(450);
  out.reminder = await page.screenshot();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/html/options.html`);
  await options.waitForTimeout(1200);
  out.options = await options.screenshot();

  // A connected browser: the team rules tab (no server: sync cannot reach it
  // and keeps these rules, as offline).
  await options.evaluate((payload) => new Promise((resolve) => {
    const config = EnvManaged.validatePayload(payload, payload.uid);
    chrome.storage.local.set({
      [EnvManaged.SESSION_KEY]: { uid: payload.uid, token: 'emx_' + 'S'.repeat(30) + '_' + 'T'.repeat(43), expiresAt: payload.expiresAt },
      [EnvManaged.MANAGED_KEY]: { status: 'ok', uid: payload.uid, config, syncedAt: Date.now(), lastError: null, reason: null },
    }, resolve);
  }), TEAM);
  await options.goto(`chrome-extension://${id}/html/options.html#team`);
  await options.waitForTimeout(1500);
  await options.evaluate(() => {
    document.activeElement?.blur();
    const tabs = document.getElementById('rule-tabs');
    window.scrollTo(0, tabs.getBoundingClientRect().top + window.scrollY - 24);
  });
  await options.waitForTimeout(300);
  await options.addStyleTag({ content: '#team-status { visibility:hidden }' });
  out.team = await options.screenshot();
  await options.close();
  await context.close();
  fs.rmSync(profile, { recursive: true, force: true });
  return out;
}

// ---- Composition ------------------------------------------------------------
function frame(img, width, { url = 'app.brightwave.example/invoices' } = {}) {
  return `<div class="win" style="width:${width}px"><div class="bar"><i></i><i></i><i></i><span>${url}</span></div><img src="${img}" style="width:${width}px;display:block"></div>`;
}
function base(t, w, h, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box} html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:#f6f7fb}
  body{font-family:${t.font} -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#26324f;position:relative}
  .win{border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 24px 60px rgba(15,23,42,.22),0 0 0 1px rgba(15,23,42,.08)}
  .bar{height:30px;background:#e9ecf2;display:flex;align-items:center;gap:7px;padding:0 12px}
  .bar i{width:11px;height:11px;border-radius:50%;background:#cfd5df;display:block}
  .bar span{margin-left:14px;flex:1;max-width:60%;height:20px;border-radius:10px;background:#fff;font-size:11.5px;color:#5f6b85;display:flex;align-items:center;padding:0 12px}
  .fit{white-space:nowrap;width:max-content;margin-inline:auto}
  </style></head><body>${body}<script>
  for (const el of document.querySelectorAll('.fit')) {
    const max = Number(el.dataset.max); let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > max && size > 12) { size -= 1; el.style.fontSize = size + 'px'; }
  }
  </script></body></html>`;
}

function slide(t, index, c) {
  const [title, sub] = t.slides[index];
  const head = `<div style="position:absolute;left:0;right:0;top:34px;text-align:center">
    <div class="fit" data-max="1180" style="font-size:42px;font-weight:800;letter-spacing:-.3px;display:inline-block">${esc(title)}</div>
    <div class="fit" data-max="1180" style="font-size:24px;color:#5f6b85;margin-top:10px">${esc(sub)}</div></div>
    <div style="position:absolute;left:50%;top:150px;width:90px;height:5px;margin-left:-45px;background:#e03131;border-radius:3px"></div>`;
  const center = (html, top = 176) => `<div style="position:absolute;left:0;right:0;top:${top}px;display:flex;justify-content:center">${html}</div>`;
  let art;
  if (index === 0) art = center(frame(c.production, 940));
  else if (index === 1) art = center(`<div style="position:relative">${frame(c.staging, 940, { url: 'staging.brightwave.example/invoices' })}
      <img src="${c.popup}" style="position:absolute;top:40px;right:28px;width:330px;border-radius:10px;box-shadow:0 18px 50px rgba(15,23,42,.30),0 0 0 1px rgba(15,23,42,.10)"></div>`);
  else if (index === 2) art = center(frame(c.options, 940, { url: 'Environment Marker' }));
  else if (index === 3) art = center(frame(c.reminder, 940));
  else art = center(frame(c.team, 940, { url: 'Environment Marker' }));
  return base(t, 1280, 800, head + art);
}

function tile(t) {
  return base(t, 440, 280, `
    <div style="position:absolute;top:22px;right:-58px;width:220px;transform:rotate(45deg);background:#d63a39;color:#fff;font:700 13px/1 -apple-system,sans-serif;letter-spacing:.8px;text-align:center;padding:8px 0">PRODUCTION</div>
    <img src="${LOGO}" style="position:absolute;left:30px;top:40px;height:64px">
    <div class="fit" data-max="380" style="position:absolute;left:30px;top:142px;font-size:27px;font-weight:800;line-height:1.2">${esc(t.tile)}</div>
    <div style="position:absolute;left:32px;top:200px;width:70px;height:5px;background:#e03131;border-radius:3px"></div>`);
}

function marquee(t, c) {
  return base(t, 1400, 560, `
    <img src="${LOGO}" style="position:absolute;left:80px;top:78px;height:74px">
    <div style="position:absolute;left:80px;top:196px;width:560px;font-size:46px;font-weight:800;line-height:1.15;letter-spacing:-.3px">${esc(t.tagline)}</div>
    <div style="position:absolute;left:80px;top:360px;width:540px;font-size:21px;line-height:1.45;color:#5f6b85">${esc(t.taglineSub)}</div>
    <div style="position:absolute;left:82px;top:470px;width:90px;height:5px;background:#e03131;border-radius:3px"></div>
    <div style="position:absolute;left:690px;top:70px">${frame(c.production, 640)}</div>`);
}

async function render(browser, html, w, h, file) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({ path: file, type: 'png' });
  await page.close();
}

try {
  const renderer = await chromium.launch({ channel: 'chromium' });
  for (const lang of LANGS) {
    const t = TEXTS[lang];
    console.log('[store]', lang, 'capturing');
    const raw = await captures(lang);
    const c = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, png(v)]));
    const dir = path.join(HERE, '..', '1.4.0', lang);
    fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
    const NAMES = ['01.png', '02.png', '03.png', '04.png', '05.png'];
    for (let i = 0; i < 5; i++) await render(renderer, slide(t, i, c), 1280, 800, path.join(dir, 'screenshots', NAMES[i]));
    await render(renderer, tile(t), 440, 280, path.join(dir, 'promo-small-440x280.png'));
    await render(renderer, marquee(t, c), 1400, 560, path.join(dir, 'promo-marquee-1400x560.png'));
    console.log('[store]', lang, 'done');
  }
  await renderer.close();
} finally {
  browserLanguage(null);
  fs.rmSync(BUILD, { recursive: true, force: true });
}
