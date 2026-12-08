# Chrome Web Store listing, version 1.3.1

Material for the item `ahjhdebcnlgmojdmjnhikhakkghcchkk` (Developer Dashboard › Store listing), in the 11 languages of the extension.

| Folder | Dashboard language |
|---|---|
| `en` | English (default) |
| `pt_BR` | Portuguese (Brazil) |
| `es` | Spanish |
| `fr` | French |
| `de` | German |
| `it` | Italian |
| `ja` | Japanese |
| `ko` | Korean |
| `ru` | Russian |
| `vi` | Vietnamese |
| `zh_CN` | Chinese (China) |

Each folder has:

- `description-now.txt`: the **Description** for 1.3.1 while the team launch flag is off (no Teams).
- `description-13-12-teams.txt`: the **Description** from the launch on 13/12 (with Teams).
- `screenshots/01.png` to `04.png`: **Screenshots**, 1280×800, in this order, from now.
- `screenshots/05-teams-only-on-13-12.png`: the fifth screenshot, added on 13/12.
- `promo-small-440x280.png`: **Small promo tile**.
- `promo-marquee-1400x560.png`: **Marquee promo tile**.

All images are 24-bit PNG without alpha, as the store asks.

## When to publish

Two steps, so nothing shows Teams before it opens. Step-by-step guide: `GUIA-PUBLICACAO.html`.

1. Now, with the 1.3.1 package (flag off): `description-now.txt`, screenshots 01 to 04, both promo tiles.
2. On 13/12, after the flag is on: `description-13-12-teams.txt` and screenshot 05.

## The short summary

The **Summary** shown under the name comes from `appDescription` in `app/_locales/*/messages.json`, so it can only change with a new package. The current text is kept for 1.3.1. Proposal for the next version (en): "A colored label on production, staging and dev, so you always know which environment you are in." (97 characters, the limit is 132.)

## Regenerating the images

The pictures are the real extension, built from this repository, on made-up sites. Nothing is sent to production: the build has no Firebase config and its API points to a closed local port.

```sh
cd chrome-extension
node store-listing/chrome-web-store/generate.mjs              # all languages
STORE_LANGS=en,ja node store-listing/chrome-web-store/generate.mjs
```

It needs the e2e dependencies (`cd ../e2e && npm ci`) and macOS, where Chromium takes the extension language from `AppleLanguages` (the script sets it only for Playwright's "Chrome for Testing" and removes it at the end). Headlines and taglines are in `texts.json`.
