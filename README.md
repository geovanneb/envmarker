<h1 align="center">
  <a href="https://environmentmarker.io"><img src=".github/assets/logo.svg" alt="Environment Marker" width="350"></a>
</h1>

<p align="center"><b>A browser extension that puts a colored label on production, staging, QA and development, so you always know which environment you are in.</b></p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk"><img src="https://img.shields.io/badge/Chrome_Web_Store-Editors'_Choice-1a73e8?logo=googlechrome&logoColor=white" alt="Editors' Choice on the Chrome Web Store"></a>
  <a href="https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk"><img src="https://img.shields.io/badge/users-40%2C000%2B-2ea44f" alt="40,000+ users"></a>
  <a href="https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk/reviews"><img src="https://img.shields.io/badge/rating-4.8%2F5-f5a623" alt="Rated 4.8 out of 5"></a>
  <br>
  <a href="https://github.com/geovanneb/envmarker/actions/workflows/validate.yml"><img src="https://github.com/geovanneb/envmarker/actions/workflows/validate.yml/badge.svg?branch=master" alt="Validate extension"></a>
  <a href="https://github.com/geovanneb/envmarker/releases/latest"><img src="https://img.shields.io/github/v/release/geovanneb/envmarker?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome"></a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk">Chrome</a> ·
  <a href="https://addons.mozilla.org/firefox/addon/environment-marker-extension/">Firefox</a> ·
  <a href="https://microsoftedge.microsoft.com/addons/detail/environment-marker/ncocphkcmlnbndlopcjclpogloanoija">Edge</a> ·
  <a href="https://apps.apple.com/app/environment-marker-extension/id6742322010">Safari</a> ·
  <a href="https://environmentmarker.io">Website</a> ·
  <a href="https://vimeo.com/1058857684/353206bd55">Video</a>
</p>

> [!NOTE]
> **Editors' Choice on the Chrome Web Store**, selected by the Chrome Web Store team for quality, utility and safety. Trusted by more than 40,000 users, with a 4.8 out of 5 rating.
> Look for the red pencil logo: it is how you know you have the original Environment Marker.

![A red PRODUCTION ribbon on the corner of a billing app](.github/assets/screenshot-label.png)

## Why

Dev, QA, staging and production usually look exactly the same. One wrong tab and a test refund goes to a real customer, or a config change lands in production. Environment Marker adds a clear, colored label to the sites you choose, so the environment is the first thing you see.

## Features

- **Label any site:** a ribbon in any corner of the page, or a frame around it, with your own name and color.
- **Match by address or regex:** any page whose URL contains `app.example.com`, or a `regex:` rule tested against the host name and the full URL.
- **Every environment its own color:** for example PRODUCTION in red, STAGING in orange and DEV in green.
- **Quick setup from the toolbar:** click the icon on any page, name it, pick a color, save.
- **Hide for a moment:** hide the label on the current page when you need to see what is under it.
- **Share rules:** export and import your rules as JSON, or import from a hosted HTTPS file that updates automatically.
- **Private by design:** pages are matched inside your browser. The pages you visit are never sent anywhere.
- **11 languages:** English, Portuguese (Brazil), Spanish, French, German, Italian, Japanese, Korean, Russian, Vietnamese and Chinese (Simplified).
- **Free and open source,** under the MIT license.

![PRODUCTION in red, STAGING in orange and DEV in green](.github/assets/screenshot-environments.png)

## Install

| Browser | Store |
| --- | --- |
| Google Chrome (and other Chromium browsers) | [Chrome Web Store](https://chromewebstore.google.com/detail/environment-marker/ahjhdebcnlgmojdmjnhikhakkghcchkk) |
| Mozilla Firefox | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/environment-marker-extension/) |
| Microsoft Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/environment-marker/ncocphkcmlnbndlopcjclpogloanoija) |
| Safari on macOS | [Mac App Store](https://apps.apple.com/app/environment-marker-extension/id6742322010) |

Packages for every store are also attached to each [GitHub release](https://github.com/geovanneb/envmarker/releases).

## Quick start

1. Open the site you want to label, for example your production app.
2. Click the Environment Marker icon in the toolbar.
3. Give the label a name (`PRODUCTION`), pick a color and a corner, and click **Save**.

For more rules, frames, regex and import/export, open the extension's **Options** page.

### Rule examples

| Address | Matches |
| --- | --- |
| `app.example.com` | Any URL that contains `app.example.com` |
| `regex:^(app\|admin)\.example\.com$` | Both `app.example.com` and `admin.example.com` |
| `regex:/tenant/4821` | Pages of one tenant, by the id in the path |

## Environment Marker for Teams

The extension is free and works on its own, with no account. Teams that want one shared set of labels can connect the extension to an optional paid service at [environmentmarker.io](https://environmentmarker.io). Team rules appear next to your own, read-only, and stay in sync. Your own rules keep working the same way.

## Privacy

Your rules stay in your browser, and pages are matched locally. The extension never sends the pages you visit. Read the full [privacy notice](PRIVACY.md) for what is sent when you connect a team account, and for the optional remote notices.

## Contributing

Bug reports, ideas and pull requests are welcome. Good places to start:

- Read the [contributing guide](CONTRIBUTING.md) for setup, tests and the project layout.
- Look at [open issues](https://github.com/geovanneb/envmarker/issues), or [report a bug](https://github.com/geovanneb/envmarker/issues/new?template=bug_report.md).
- Help translate: the texts are in [`app/_locales`](app/_locales).

Please follow the [code of conduct](CODE_OF_CONDUCT.md). For a security problem, do not open a public issue: see the [security policy](SECURITY.md).

## Development in short

```sh
npm ci          # Node.js 22.22.2 or newer
npm test        # unit and page tests, no browser needed
npm run build   # Chrome build in dist/, then load it as an unpacked extension
```

All commands, the Firefox and Safari builds, and how to point a build at your own backend are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2017 Bertonha. Maintained by [@geovanneb](https://github.com/geovanneb).

## Firefox desktop compatibility

Version 1.4.0 requires Firefox 140 or later for native data consent. Earlier Firefox versions cannot install this release.
