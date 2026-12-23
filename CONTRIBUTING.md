# Contributing to Environment Marker

Thanks for helping. This guide covers how to report a problem, set up the project, and send a change.

## Ways to help

- **Report a bug:** open an issue with the [bug report template](https://github.com/geovanneb/envmarker/issues/new?template=bug_report.md). Include the rule, the page URL (with anything private removed), the browser and the extension version.
- **Suggest a feature:** open an issue with the [feature request template](https://github.com/geovanneb/envmarker/issues/new?template=feature_request.md). Describe the problem first, then the idea.
- **Translate:** texts live in `app/_locales/<language>/messages.json`. English (`en`) is the source. Fixes to any language are welcome.
- **Send code:** small, focused pull requests are easiest to review. For a bigger change, open an issue first so we can agree on the approach.

Questions about a team account or billing are not handled here, because issues are public. Write to contact@environmentmarker.io instead. Security problems follow the [security policy](SECURITY.md).

## Set up

You need [Node.js](https://nodejs.org/) 22.22.2 or newer (CI uses the current LTS).

```sh
git clone https://github.com/geovanneb/envmarker.git
cd envmarker
npm ci
npm run build
```

Then load `dist/` as an unpacked extension:

- **Chrome, Edge, Opera:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `dist/`.
- **Firefox:** run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `dist/manifest.json`.

`npx gulp` runs a build and then rebuilds `dist/` when a source file changes. Reload the extension in the browser to see the change.

## Commands

```sh
npm test               # node --test, no browser needed
npm run test:coverage  # same, failing under 95% lines / 85% branches / 90% functions
npm run check:compat   # built JS must run on the browserslist minimum (Chrome 111, Firefox 140)
npm run build          # Chrome build in dist/, production
npm run build:firefox  # Firefox build in dist/
npm run build:dev      # maintainers: Chrome build on DEV, URLs from .env.dev (see .env.dev.example)
npm run package:all    # one zip per store in package/: chrome, edge, opera, firefox
npm run source:firefox # matching source archive for AMO
npm run source:opera   # matching source archive for Opera
npm run package:safari # Xcode project for Safari (macOS with Xcode only)
```

## Project layout

| Path | What it is |
| --- | --- |
| `app/manifest.json`, `app/manifest_firefox.json` | Manifests for Chromium and Safari, and for Firefox |
| `app/background.js` | Service worker: hosted rule imports, team sync, remote notices |
| `app/scripts/modal.js` | Content script that decides which label a page gets and draws it |
| `app/scripts/reminder.js` | Optional environment reminder: the dialog in the rule's color and when it may show |
| `app/scripts/matcher.js` | Rule matching, shared by the content script and the tests |
| `app/scripts/managed.js` | Team rules delivered by the server |
| `app/scripts/connect-bridge.js` | Talks to the web app when a browser is connected to a team |
| `app/scripts/options.js`, `app/scripts/popup.js` | The Options page and the toolbar popup |
| `app/html`, `app/styles`, `app/images` | Pages, styles and images |
| `app/_locales` | Translations, one folder per language |
| `tests/` | Tests run with `node --test` and jsdom |
| `build/` | Build helpers: config checks, store verification, Firefox source and Safari packages |
| `gulpfile.mjs` | Build and packaging tasks |

## Pull requests

Before you open one:

- [ ] `npm test` passes, and the change has a test that fails without it.
- [ ] You tried it in a browser, and you say which one and its version.
- [ ] User-facing text is added to `app/_locales/en/messages.json`. Other languages can follow.
- [ ] There are no secrets, tokens or personal data in the code or the tests.

Every pull request runs the full test suite and builds every store package in CI. Keep each pull request to one topic, and explain what changes and why. Link the issue it fixes, for example `Fixes #31`.

## Builds against another backend

Builds talk to the production backend by default, and only https://app.environmentmarker.io can connect a browser. To point a build at another backend, such as your own Firebase project:

```sh
ENVMARKER_API_BASE=https://us-central1-<your-firebase-project>.cloudfunctions.net \
ENVMARKER_APP_ORIGIN=https://<your-firebase-project>.web.app \
ENVMARKER_SITE_URL=https://<your-site> npm run build
```

`ENVMARKER_APP_ORIGIN` takes a comma-separated list. The first origin is where "Connect" opens. `ENVMARKER_SITE_URL` (help, docs and team links) is required whenever the backend or web app changes, so a build never mixes environments. Use `https://environmentmarker.io` on purpose to keep the production site. The build fails if a production link is left in its pages or scripts. `npm run build:dev` reads all three values from a local `.env.dev` (copy `.env.dev.example`).

## Remote notices (Firebase)

`app/config/firebase-config.json` turns on the remote notices. It is not in the repository. Without it the build still works and the notices are off. To try them in your own build, copy `app/config/firebase-config.template.json` to `firebase-config.json` and fill it in with a web config from your own Firebase project.

Official releases get this file from the `FIREBASE_CONFIG_JSON` repository variable in the release workflow, and the release fails without it. A Firebase web config is public by design and visible in any published extension. Access is controlled by API key restrictions and the backend, not by hiding the values.

## Packages and releases

One package per store, in `package/`, named after the manifest version and the store:

| Store | Command | File |
| --- | --- | --- |
| Chrome Web Store | `npm run package` | `Environment Marker-<version>-chrome.zip` |
| Edge Add-ons | `npm run package:edge` | `Environment Marker-<version>-edge.zip` |
| Opera add-ons | `npm run package:opera` | `Environment Marker-<version>-opera.zip` |
| Firefox Add-ons | `npm run package:firefox` | `Environment Marker-<version>-firefox.zip` |
| Safari (Mac App Store) | `npm run package:safari` | `Environment Marker-<version>-safari-xcode.zip` |

Chrome, Edge and Opera use the same Chromium build. Safari needs macOS with Xcode: the script converts the Chromium build with `safari-web-extension-converter`, compiles the app unsigned to prove it builds, and zips the Xcode project. Signing and the App Store upload are done in Xcode.

Maintainers release by pushing a tag `v<version>`. The release workflow builds every package and attaches them to a GitHub release.

## Code of conduct

Everyone taking part in this project follows the [code of conduct](CODE_OF_CONDUCT.md).
