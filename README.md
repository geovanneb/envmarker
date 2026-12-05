# Environment Marker

Environment Marker is a free and open‐source browser extension that helps you easily differentiate between your project environments—such as development, QA, staging, and production—by placing a distinctive colored label on your browser window.

[Watch the video](https://vimeo.com/1058857684/353206bd55)

Maintainer: [Bertonha](https://github.com/geovanneb)

## Official Links

- **Web Browser Stores:**
The Environment Marker is available for the most popular web browsers.
![Browsers](browsers.png)
  - [Chrome Web Store](https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk)
  - [Safari App Store](https://apps.apple.com/app/environment-marker-extension/id6742322010)
  - [Edge Add-ons Store](https://microsoftedge.microsoft.com/addons/detail/environment-marker/ncocphkcmlnbndlopcjclpogloanoija)
  - [Firefox Add-ons Store](https://addons.mozilla.org/firefox/addon/environment-marker-extension/)

## Donations

[![Donate with PayPal](https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=SRFRGVMAUJB3N&currency_code=BRL&source=url)

Starting January 1st, 2022, all donations will be directed to [GRAACC](https://graacc.org.br), a Brazilian support group for teenagers and children with cancer.

> **Why Environment Marker?**  
> In many IT projects, multiple environments share nearly identical interfaces—dev, QA, stage, and production. This similarity often leads to costly mistakes, such as performing tests or configurations in the wrong environment. Environment Marker visually distinguishes each environment, so you never mix them up again.

---

## Getting Started

### Prerequisites

- Ensure you have [Node.js](https://nodejs.org/) 22.22.2 or newer installed (CI uses the current LTS).
- Install Gulp CLI globally:

  ```sh
  npm install --global gulp-cli
  ```

- Install the project dependencies:

  ```sh
  npm install
  ```

---

### Tests and builds

```sh
npm test               # node --test, no browser needed
npm run test:coverage  # same, failing under 95% lines / 85% branches / 90% functions
npm run check:compat   # built JS must run on the browserslist minimum (Chrome 111, Firefox 109)
npm run build          # Chrome build in dist/, production
npm run build:dev      # maintainers: Chrome build in dist/ on DEV, URLs from .env.dev (see .env.dev.example)
npm run build:firefox  # Firefox build in dist/
npm run package:all    # one zip per store in package/: chrome, edge, opera, firefox
npm run package:safari # Xcode project for Safari (macOS with Xcode only)
```

`app/config/firebase-config.json` (not versioned, see the template) enables the
remote alert messages; without it the build still works and those messages
are off.

### Team rules backend

Builds talk to the production Functions by default, and only
https://app.environmentmarker.io can connect a browser. To point a build at
another backend, such as your own Firebase project (`ENVMARKER_APP_ORIGIN`
takes a comma-separated list; the first is where "Connect" opens):

```sh
ENVMARKER_API_BASE=https://us-central1-<your-firebase-project>.cloudfunctions.net \
ENVMARKER_APP_ORIGIN=https://<your-firebase-project>.web.app \
ENVMARKER_SITE_URL=https://<your-site> npm run build
```

`ENVMARKER_SITE_URL` (help, docs and "Environment Marker for teams" links) is
required whenever the backend or web app is changed, so a build never mixes
environments; use `https://environmentmarker.io` on purpose to keep the
production site. The build then fails if any production link is left in its
pages or scripts (QA 01/12/2026: a DEV build sent "Help and docs" to
production). `npm run build:dev` reads all three from a local `.env.dev` (copy `.env.dev.example`).

Release builds of the official extension get `app/config/firebase-config.json`
from the `FIREBASE_CONFIG_JSON` repository variable in the release workflow,
never from this repository, and the release fails without it. The values in
it are a Firebase web config (public by design, and visible in any published
extension); access is controlled by API key restrictions and the backend, not
by hiding them. To try remote messages in your own build, copy
`app/config/firebase-config.template.json` to `firebase-config.json` and fill
it with a web config from your own Firebase project.

---

## Gulp Tasks Overview

This project uses [Gulp](https://gulpjs.com/) to automate build tasks. Here’s a summary of the available tasks:

- **clean-dist**  
  Clears the `dist` folder.

- **js**  
  Transpiles and minifies JavaScript files (using Terser) from `app/scripts` with source maps.

- **process-firebase-config**  
  Reads the Firebase configuration from `app/config/firebase-config.json` and replaces the placeholder (`%%FIREBASE_CONFIG%%`) in `app/background.js` before processing.

- **copy-html**  
  Copies HTML files from `app/html` to `dist/html`.

- **copy-css**  
  Minifies CSS files from `app/styles` (using UglifyCSS) and copies them to `dist/styles` with source maps.

- **copy-images**  
  Copies image assets from `app/images` to `dist/images`.

- **env**  
  Optional: rewrites `dist/scripts/env.js` from `ENVMARKER_API_BASE` and `ENVMARKER_APP_ORIGIN`.

- **copy-manifest**  
  Copies the default Chrome manifest (`app/manifest.json`) to `dist`.

- **copy-firefox-manifest**  
  Copies the Firefox-specific manifest (`app/manifest_firefox.json`), renames it to `manifest.json`, and places it in `dist`.

- **copy-locales**  
  Copies localization files from `app/_locales` to `dist/_locales`.

- **copy-libs**  
  Copies necessary library dependencies from `node_modules` into `dist/scripts/libs` (excluding Firebase files where necessary) and adjusts paths for Firebase files.

- **copy-textfit**  
  Copies the `textFit.min.js` file from the textfit package to `dist/scripts/libs/textfit`.

- **watch**  
  Watches source files (CSS, HTML, images, manifests, locales, and JavaScript) and automatically runs the corresponding tasks upon changes.

- **zip**  
  Packages the entire `dist` folder into a ZIP file. The ZIP is named based on the extension version from the manifest and target store (e.g., `Environment Marker-<version>-chrome.zip`) and saved in the `package` folder.

- **build**  
  Runs a full build for the default (Chrome) version:
  - Cleans `dist`
  - Processes JavaScript and Firebase configuration
  - Copies HTML, CSS, images, the default manifest, locales, and libraries
  - Also copies the textfit dependency

- **build:firefox**  
  Same as the default build, but uses the Firefox-specific manifest.

- **package**  
  Runs the default build followed by the ZIP packaging task for Chrome.

- **package:edge** / **package:opera**  
  The same Chromium build as Chrome, zipped under the store's name.

- **package:firefox**  
  Runs the Firefox build followed by the ZIP packaging task for Firefox.

- **package:all**  
  Chrome, Edge, Opera and Firefox zips in one run.

- **default**  
  Runs the default build and starts the file watcher.

---

## Build and Packaging Instructions

### Building for Chrome (Default)

To build the extension for Chrome, run:

```bash
gulp build
```

This command will:
- Clean the distribution folder.
- Process and minify your JavaScript, HTML, CSS, and images.
- Copy the default Chrome manifest, locales, libraries, and textfit dependency.

### Building for Firefox

To build for Firefox (using the Firefox-specific manifest), run:

```bash
gulp build:firefox
```

### Packaging the Extension

One package per store, in the `package` folder, named after the manifest
version and the store:

| Store | Command | File |
| --- | --- | --- |
| Chrome Web Store | `npm run package` | `Environment Marker-<version>-chrome.zip` |
| Edge Add-ons | `npm run package:edge` | `Environment Marker-<version>-edge.zip` |
| Opera add-ons | `npm run package:opera` | `Environment Marker-<version>-opera.zip` |
| Firefox Add-ons | `npm run package:firefox` | `Environment Marker-<version>-firefox.zip` |
| Safari (Mac App Store) | `npm run package:safari` | `Environment Marker-<version>-safari-xcode.zip` |

Chrome, Edge and Opera take the same Chromium build. `npm run package:all`
makes those four zips. Safari needs macOS with Xcode: the script converts the
Chromium build with `safari-web-extension-converter`, compiles the app
unsigned to prove it builds, and zips the Xcode project. Signing and the App
Store upload are done in Xcode with the Apple Developer team.

Pushing a tag `v<version>` runs the release workflow, which builds all five
packages and attaches them to a GitHub release.

### Running the Watcher

For development, you can use the watch task to automatically rebuild when source files change:

```bash
gulp
```

This will run the default build and then start watching your files.

---

## Team rules (Environment Marker for teams)

The extension stays free and works on its own. Teams can also manage their
labels centrally at [environmentmarker.io](https://environmentmarker.io)
(paid plans: Team, Pro and Business):

- **Connect once:** sign in at app.environmentmarker.io and choose
  **Connect this browser**. The extension gets a token for that browser only;
  no password is stored.
- **Team labels next to your own:** your team's rules apply on top of your
  personal ones. They are read-only in the extension and change when an
  owner or admin edits them in the web app.
- **Projects and roles:** each person gets the labels of the projects they
  are assigned to. Owners and admins get every project.
- **Stays in sync:** the extension checks in about every 5 minutes. If the
  server can't be reached, the last rules keep working for up to 7 days.
  When someone leaves the team or their access is turned off, the labels
  disappear at the next check-in.
- **Admin control:** owners and admins see which browsers are connected and
  can turn a team's labels off for one person.
- **Privacy:** the extension downloads rules and reports only that the
  browser is connected and when. It never sends the pages you visit. See
  [What we collect and why](https://environmentmarker.io/docs/privacy-and-data).

Help and docs: [environmentmarker.io/help](https://environmentmarker.io/help).
Team rules are tested on Chrome 111 or newer; the Firefox build includes
them but has not been tested on a real Firefox yet.

---

## How to Use the Extension

1. **Installation:**  
   Install the extension from your preferred web browser store.

2. **Configuration:**  
   - Navigate to your browser’s extensions page (e.g., Browser Configurations > More Tools > Extensions).
   - Click on the Environment Marker options menu.
   - Configure your environments by setting URLs and choosing a colored label.
   - Click the Save button to apply your settings.

---

## Contributing

Contributions, bug reports, and feature requests for the extension's code are welcome. Please open an issue or submit a pull request on [GitHub](https://github.com/geovanneb/envmarker). For help with a team account or billing, use [environmentmarker.io/help](https://environmentmarker.io/help) instead: issues here are public.

---

## License

This project is open-source. Please review the LICENSE file for more details.

---