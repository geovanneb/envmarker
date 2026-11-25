// Build-time environment of the extension (gulp "env" task). Pure, unit
// tested in tests/build.test.js.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A plain URL: https, or http only on the loopback interface (local
 * emulators for the e2e suite). Never credentials, query or fragment.
 */
export function plainUrl(value) {
  const url = new URL(value);
  const secure = url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!secure || url.username || url.password || url.search || url.hash) {
    throw new Error(`${value} must be a plain https URL (http only on localhost).`);
  }
  return url;
}

/**
 * Resolves ENVMARKER_API_BASE / ENVMARKER_APP_ORIGIN. Returns null when
 * neither is set (keep the production defaults of app/scripts/env.js).
 * APP_ORIGIN is a comma-separated list; the first is where "Connect" opens.
 */
export function resolveEnv(apiBase, appOrigin) {
  if (!apiBase && !appOrigin) return null;
  if (!apiBase || !appOrigin) {
    throw new Error('Set both ENVMARKER_API_BASE and ENVMARKER_APP_ORIGIN.');
  }
  const api = plainUrl(apiBase);
  const origins = appOrigin.split(',').map((o) => plainUrl(o.trim()).origin);
  return {
    apiBase: api.origin + api.pathname.replace(/\/$/, ''),
    appOrigin: origins[0],
    appOrigins: origins,
  };
}
