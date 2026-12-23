#!/usr/bin/env bash
# The matching, buildable sources required by AMO for the minified Firefox zip.
set -euo pipefail
target="${1:-firefox}"
case "$target" in firefox|opera) ;; *) exit 2 ;; esac
cd "$(dirname "$0")/.."
version="$(node -p "require('./app/manifest.json').version")"
mkdir -p package
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Explicit inputs avoid local .env files, other store zips and credentials.
for input in app/background.js app/manifest*.json app/html app/images app/scripts app/styles app/_locales build/envConfig.mjs gulpfile.mjs package.json package-lock.json LICENSE; do
  mkdir -p "$work/source/$(dirname "$input")"
  cp -R "$input" "$work/source/$input"
done
mkdir -p "$work/source/app/config"
cp app/config/firebase-config.json "$work/source/app/config/"
cat > "$work/source/README.md" <<'BUILD'
# Environment Marker

Use Node.js 26 and npm. From this directory run:

    npm ci
    npm run package:TARGET

The installable zip is in package/. The bundled Firebase web configuration
selects the production Remote Config project. The build needs no sign-in.
BUILD
sed "s/package:TARGET/package:$target/" "$work/source/README.md" > "$work/README.md"
mv "$work/README.md" "$work/source/"
(cd "$work/source"  && zip -q -r "$work/source.zip" . -x '*/._*' '*/.DS_Store')
mv "$work/source.zip" "package/Environment Marker-$version-$target-source.zip"
