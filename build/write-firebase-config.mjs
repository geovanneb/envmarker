// Writes app/config/firebase-config.json from FIREBASE_CONFIG_JSON for an
// official release build. Fails when the value is missing, incomplete or not
// production, so a release never ships with remote alert messages silently
// off. Local and fork builds do not run this: without the file they still
// build, with remote messages off.
//
//   FIREBASE_CONFIG_JSON='{"apiKey":...}' node build/write-firebase-config.mjs
import fs from 'node:fs';

export const PRODUCTION_PROJECT = 'environment-marker-app';
const REQUIRED = ['apiKey', 'projectId', 'appId'];

/** Parsed config, or throws with the reason a release must not use it. */
export function parseReleaseConfig(raw) {
  if (!raw || !raw.trim()) {
    throw new Error('Set the FIREBASE_CONFIG_JSON repository variable (Settings > Secrets and variables > Actions > Variables).');
  }
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('FIREBASE_CONFIG_JSON is not valid JSON.');
  }
  const missing = REQUIRED.filter((key) => !config[key] || String(config[key]).includes('%%'));
  if (missing.length) throw new Error(`FIREBASE_CONFIG_JSON is missing: ${missing.join(', ')}`);
  if (config.projectId !== PRODUCTION_PROJECT) {
    throw new Error(`FIREBASE_CONFIG_JSON must point at production (${PRODUCTION_PROJECT}), got ${config.projectId}`);
  }
  return config;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const config = parseReleaseConfig(process.env.FIREBASE_CONFIG_JSON);
    fs.writeFileSync('app/config/firebase-config.json', JSON.stringify(config, null, 2) + '\n');
    console.log(`Firebase config written for ${config.projectId}.`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
