// gulpfile.mjs

import gulp from 'gulp';
import plumber from 'gulp-plumber';
import log from 'fancy-log';
import terser from 'gulp-terser';
import uglifycss from 'gulp-uglifycss';
import { deleteAsync } from 'del';
import fs from 'fs/promises';  // Promise-based fs module
import fsSync from 'fs';         // For stream methods
import { ZipArchive } from 'archiver'; // archiver 8: one class per format
import replace from 'gulp-replace';
import rename from 'gulp-rename'; // For renaming files
import { resolveEnv } from './build/envConfig.mjs';

// Store the package is for: chrome, edge, opera (same Chromium MV3 build)
// or firefox (manifest_firefox.json). Safari is converted from the Chromium
// build on macOS by build/package-safari.sh.
let packageTarget = 'chrome';

// Output folder. The e2e suite builds into its own folder so it never
// overwrites the dist/ loaded in a developer's browser.
const DIST = process.env.ENVMARKER_OUT_DIR || 'dist';

// Error handling function
function onError(err) {
  log.error(err);
}

// Clean up dist folder
gulp.task('clean-dist', gulp.series(async () => {
  await deleteAsync([DIST], { force: true });
}));

// For compiling from ES6 and other JS latest code
gulp.task('js', gulp.series(() => {
  log('Gulp js task executing');
  return gulp
    .src('app/scripts/**/*.js', { sourcemaps: true }) // gulp 5 native sourcemaps
    .pipe(plumber({ errorHandler: onError }))
    .pipe(terser())
    .pipe(gulp.dest(`${DIST}/scripts`, { sourcemaps: '.' }));
}));

// Points a build at another environment, e.g. your own Firebase project:
// ENVMARKER_API_BASE=https://us-central1-<your-firebase-project>.cloudfunctions.net \
// ENVMARKER_APP_ORIGIN=https://<your-firebase-project>.web.app npm run build
// ENVMARKER_APP_ORIGIN accepts a comma-separated list; the first origin is
// where "Connect" opens. Without both variables the production defaults in
// app/scripts/env.js are kept.
gulp.task('env', gulp.series(async () => {
  const apiBase = process.env.ENVMARKER_API_BASE;
  const appOrigin = process.env.ENVMARKER_APP_ORIGIN;
  // QA 01/12/2026: a DEV build with the backend on DEV but the help and
  // "for Teams" links on production. Another environment must name its
  // site too (npm run build:dev sets all three).
  if ((apiBase || appOrigin) && !process.env.ENVMARKER_SITE_URL) {
    throw new Error('ENVMARKER_SITE_URL is required with ENVMARKER_API_BASE/ENVMARKER_APP_ORIGIN ' +
      '(use npm run build:dev, or set it to https://environmentmarker.io on purpose).');
  }
  const env = resolveEnv(apiBase, appOrigin);
  const site = siteUrl();
  if (site !== SITE_URL) {
    const util = `${DIST}/scripts/util.js`;
    await fs.writeFile(util, (await fs.readFile(util, 'utf8')).split(SITE_URL).join(site));
    log('Site: ' + site);
  }
  if (!env) return;
  // Keep the helper from app/scripts/env.js, replace only the values.
  const source = await fs.readFile('app/scripts/env.js', 'utf8');
  const helper = source.slice(source.indexOf('/** True when'));
  await fs.writeFile(`${DIST}/scripts/env.js`,
    'var ENVMARKER_ENV=' + JSON.stringify(env) + ';\n' + helper);
  log('Environment: ' + JSON.stringify(env));
}));

// Service workers (processing firebase config)
gulp.task('process-firebase-config', gulp.series(async () => {
  log('Processing Firebase configuration');
  // app/config/firebase-config.json is not versioned. Without it (local or
  // dev builds) remote alert messages are simply off: background.js skips
  // Firebase when the config is null.
  let firebaseConfig = null;
  try {
    if (process.env.ENVMARKER_DISABLE_REMOTE_CONFIG !== '1') {
      firebaseConfig = JSON.parse(await fs.readFile('./app/config/firebase-config.json', 'utf8'));
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    log('No app/config/firebase-config.json: building without remote alert messages.');
  }
  
  return gulp
    .src('app/background.js', { sourcemaps: true })
    .pipe(plumber({ errorHandler: onError }))
    .pipe(replace('%%FIREBASE_CONFIG%%', JSON.stringify(firebaseConfig)))
    .pipe(terser())
    .pipe(gulp.dest(DIST, { sourcemaps: '.' }));
}));

// Copy html files into build for every update
// Links to the marketing site (help, docs, "Learn about…"). Production
// keeps https://environmentmarker.io; a DEV build sets ENVMARKER_SITE_URL to
// the protected dev copy so DEV points to DEV (27/11/2026).
const SITE_URL = 'https://environmentmarker.io';
const PRODUCTION_APP = 'https://app.environmentmarker.io';
const PRODUCTION_API = 'https://us-central1-environment-marker-app.cloudfunctions.net';
function siteUrl() {
  const value = (process.env.ENVMARKER_SITE_URL || '').replace(/\/+$/, '');
  if (!value) return SITE_URL;
  // https, or http on loopback for the local E2E stack (like resolveEnv).
  if (!/^https:\/\/[a-z0-9.-]+$/.test(value) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(value)) {
    throw new Error('ENVMARKER_SITE_URL must be https://host (http only on localhost)');
  }
  return value;
}

gulp.task('copy-html', gulp.series(() => {
  log('Gulp copy-html task executing');
  return gulp
    .src('app/html/*')
    .pipe(plumber({ errorHandler: onError }))
    .pipe(replace(SITE_URL, siteUrl()))
    .pipe(gulp.dest(`${DIST}/html`));
}));

// Uglify CSS and copy to build
gulp.task('copy-css', gulp.series(() => {
  log('Gulp copy-css task executing');
  return gulp
    .src('app/styles/**/*.css')
    .pipe(plumber({ errorHandler: onError }))
    .pipe(
      uglifycss({
        maxLineLen: 80,
        uglifyComments: true
      })
    )
    .pipe(gulp.dest(`${DIST}/styles`));
}));

// Copy image files
gulp.task('copy-images', gulp.series(() => {
  log('Gulp copy-images task executing');
  return gulp
    .src('app/images/**/*.+(png|jpg|gif|svg)', { encoding: false })
    .pipe(plumber({ errorHandler: onError }))
    .pipe(gulp.dest(`${DIST}/images`));
}));

// Copy default manifest for Chrome build
gulp.task('copy-manifest', gulp.series(() => {
  log('Gulp copy-manifest task executing (default manifest)');
  return gulp
    .src('app/manifest.json')
    .pipe(plumber({ errorHandler: onError }))
    .pipe(gulp.dest(DIST));
}));

// NEW TASK: Copy firefox-specific manifest (manifest_firefox.json)
// Renames it to manifest.json for the build.
gulp.task('copy-firefox-manifest', gulp.series(() => {
  log('Gulp copy-firefox-manifest task executing');
  return gulp
    .src('app/manifest_firefox.json')
    .pipe(plumber({ errorHandler: onError }))
    .pipe(rename('manifest.json'))
    .pipe(gulp.dest(DIST));
}));

// Bundled DM Sans (same font as the web app; no third-party request).
gulp.task('copy-fonts', gulp.series(() => {
  return gulp
    .src('node_modules/@fontsource/dm-sans/files/dm-sans-latin{,-ext}-{400,600,700}-normal.woff2', { encoding: false })
    .pipe(gulp.dest(`${DIST}/fonts`));
}));

// Copy _locales 
gulp.task('copy-locales', gulp.series(() => {
  log('Gulp copy-locales task executing');
  return gulp
    .src('app/_locales/**')
    .pipe(plumber({ errorHandler: onError }))
    .pipe(gulp.dest(`${DIST}/_locales`));
}));

// Runtime libraries the extension loads, and nothing else (no examples or
// READMEs in the package). Copied with awaited fs calls: the earlier stream
// copy (gulp.src/dest + merge-stream) could report "finished" before every
// file was written, and a build on 01/12/2026 shipped without
// jscolor.min.js, which broke the popup and the options page.
const RUNTIME_LIBS = [
  ['node_modules/@eastdesire/jscolor/jscolor.min.js', 'scripts/libs/@eastdesire/jscolor/jscolor.min.js'],
  ['node_modules/firebase/firebase-app-compat.js', 'scripts/libs/firebase/firebase-app-compat.js'],
  ['node_modules/firebase/firebase-remote-config-compat.js', 'scripts/libs/firebase/firebase-remote-config-compat.js'],
  ['node_modules/textfit/textFit.min.js', 'scripts/libs/textfit/textFit.min.js'],
];

async function copyRuntimeLibs() {
  for (const [from, to] of RUNTIME_LIBS) {
    const target = `${DIST}/${to}`;
    await fs.mkdir(target.slice(0, target.lastIndexOf('/')), { recursive: true });
    if (from.endsWith('/jscolor.min.js')) {
      // jscolor 2.5.2. Keep strict JSON and function callbacks, remove both
      // string evaluators from the shipped code. Review again on upgrades.
      const source = await fs.readFile(from, 'utf8');
      const strict = source
        .replace('jsc.pub.looseJSON=true', 'jsc.pub.looseJSON=false')
        .replace(/opts=new Function\("var opts = .*?\)\(\)/, 'opts=JSON.parse(str)')
        .replace('callback=new Function(thisObj[prop])', 'return');
      if (!strict.includes('jsc.pub.looseJSON=false') || strict.includes('new Function') ||
          (source.match(/new Function/g) || []).length !== 2) {
        throw new Error('Review jscolor CSP compatibility before packaging');
      }
      await fs.writeFile(target, '/* Modified for Environment Marker 1.4.0 (2026-12-20): strict JSON, no string callbacks. */\n' + strict);
    } else {
      await fs.copyFile(from, target);
    }
  }
}

// Fails the build when a file the extension needs is missing or empty:
// every page, script, style and locale from app/, the manifest and the
// runtime libraries. A partial copy must never reach a package.
async function verifyBuild() {
  const expected = ['manifest.json', 'background.js', ...RUNTIME_LIBS.map(([, to]) => to)];
  for (const dir of ['html', 'scripts', 'styles', '_locales', 'images']) {
    const entries = await fs.readdir(`app/${dir}`, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || /\.(sh|md)$/.test(entry.name)) continue;
      const rel = `${entry.parentPath || entry.path}/${entry.name}`.replace(/^app\//, '');
      expected.push(rel);
    }
  }
  const missing = [];
  for (const rel of expected) {
    const stat = await fs.stat(`${DIST}/${rel}`).catch(() => null);
    if (!stat || !stat.size) missing.push(rel);
  }
  if (missing.length) throw new Error(`Build is incomplete, missing or empty: ${missing.join(', ')}`);
  await verifyEnvironmentLinks();
}

/**
 * A build for another environment must not keep a production link in its
 * pages or scripts (QA 01/12/2026). The example rule's address in
 * defaults.js is data, not a link, and stays.
 */
async function verifyEnvironmentLinks() {
  const site = siteUrl();
  const custom = site !== SITE_URL || process.env.ENVMARKER_API_BASE || process.env.ENVMARKER_APP_ORIGIN;
  if (!custom) return;
  // A production address chosen on purpose is not a leak: the go-live smoke
  // build points at the prelaunch app and site with the production API.
  const env = resolveEnv(process.env.ENVMARKER_API_BASE, process.env.ENVMARKER_APP_ORIGIN);
  const production = [];
  if (site !== SITE_URL) production.push(SITE_URL);
  if (env && !env.appOrigins.includes(PRODUCTION_APP)) production.push(PRODUCTION_APP);
  if (env && env.apiBase !== PRODUCTION_API) production.push(PRODUCTION_API);
  const offenders = [];
  for (const dir of ['html', 'scripts']) {
    const entries = await fs.readdir(`${DIST}/${dir}`, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(html|js)$/.test(entry.name)) continue;
      const text = await fs.readFile(`${DIST}/${dir}/${entry.name}`, 'utf8');
      for (const url of production) {
        if (text.includes(url)) offenders.push(`${dir}/${entry.name}: ${url}`);
      }
    }
  }
  if (offenders.length) throw new Error(`Production links in a non-production build: ${offenders.join(', ')}`);
}

gulp.task('copy-libs', gulp.series(copyRuntimeLibs));
// Kept as a name for older scripts; the file is copied by copy-libs.
gulp.task('copy-textfit', gulp.series(async () => {}));
gulp.task('verify-build', gulp.series(verifyBuild));

// A gulp watcher for executing above tasks
gulp.task('watch', gulp.series(() => {
  log('Gulp is watching your files :- )');
  gulp.watch('app/styles/**/*.css', gulp.series('copy-css'));
  gulp.watch('app/html/*', gulp.series('copy-html'));
  gulp.watch('app/images/*', gulp.series('copy-images'));
  gulp.watch('app/manifest.json', gulp.series('copy-manifest'));
  gulp.watch('app/manifest_firefox.json', gulp.series('copy-firefox-manifest'));
  gulp.watch('app/_locales/**', gulp.series('copy-locales'));
  gulp.watch('app/scripts/**/*.js', gulp.series('js'));
}));

// Prepare zip using archiver
gulp.task('zip', gulp.series(async () => {
  log('Gulp zip task executing');

  // Read and parse manifest.json to get version info
  const manifestContent = await fs.readFile(`${DIST}/manifest.json`, 'utf8');
  const manifest = JSON.parse(manifestContent);

  const zipFileName = `Environment Marker-${manifest.version}-${packageTarget}.zip`;

  // Ensure the package directory exists
  await fs.mkdir('package', { recursive: true });

  return new Promise((resolve, reject) => {
    const output = fsSync.createWriteStream(`package/${zipFileName}`);
    const archive = new ZipArchive({ zlib: { level: 9 } }); // Maximum compression

    output.on('close', () => {
      log(`Created zip file: ${zipFileName} (${archive.pointer()} total bytes)`);
      resolve();
    });

    archive.on('error', (err) => {
      reject(err);
    });

    archive.pipe(output);
    // Append the entire 'dist' folder into the archive
    archive.directory(`${DIST}/`, false);
    archive.finalize();
  });
}));

// Standard build task (for default/Chrome build)
gulp.task('build', gulp.series(
  'clean-dist',
  'js',
  'env',
  'process-firebase-config',
  'copy-html',
  'copy-css',
  'copy-images',
  'copy-manifest',     // Default manifest for Chrome
  'copy-locales',
  'copy-fonts',
  gulp.parallel('copy-libs', 'copy-textfit'),
  'verify-build'
));

// Build task for Firefox (using Firefox-specific manifest)
gulp.task('build:firefox', gulp.series(
  'clean-dist',
  'js',
  'env',
  'process-firebase-config',
  'copy-html',
  'copy-css',
  'copy-images',
  'copy-firefox-manifest',   // Firefox-specific manifest
  'copy-locales',
  'copy-fonts',
  gulp.parallel('copy-libs', 'copy-textfit'),
  'verify-build'
));

const target = (name) => Object.assign((done) => { packageTarget = name; done(); }, {displayName: `target:${name}`});

// One zip per store. Chrome, Edge and Opera take the same Chromium build;
// each gets its own file so a release lists one package per store.
gulp.task('package', gulp.series(target('chrome'), 'build', 'zip'));
gulp.task('package:edge', gulp.series(target('edge'), 'build', 'zip'));
gulp.task('package:opera', gulp.series(target('opera'), 'build', 'zip'));
gulp.task('package:firefox', gulp.series(target('firefox'), 'build:firefox', 'zip'));
gulp.task('package:all', gulp.series('package', 'package:edge', 'package:opera', 'package:firefox'));

// Default task: build and then watch files
gulp.task('default', gulp.series(
  'build',
  'watch',
  (done) => { 
    done(); // Signal completion
  }
));
