#!/usr/bin/env bash
# Safari package (macOS with Xcode only).
#
# Safari takes the Chromium build (manifest.json) converted into a macOS app
# by Apple's safari-web-extension-converter. This script builds dist/,
# generates the Xcode project, compiles it unsigned to prove it builds, and
# zips the project into package/ next to the other stores' zips.
#
# The App Store upload is a separate, signed step: open the project in Xcode
# (or use xcodebuild archive/-exportArchive) with the Apple Developer team.
#
#   npm run package:safari
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
APP_NAME="Environment Marker"
BUNDLE_ID="io.environmentmarker.Environment-Marker-Ext"

command -v xcrun >/dev/null || { echo "Safari packaging needs macOS with Xcode." >&2; exit 1; }

npx gulp build
version="$(node -p "require('./dist/manifest.json').version")"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

xcrun safari-web-extension-converter "$ROOT/dist" \
  --project-location "$work" \
  --app-name "$APP_NAME" \
  --bundle-identifier "$BUNDLE_ID" \
  --macos-only --swift --copy-resources --no-open --no-prompt --force

project="$work/$APP_NAME/$APP_NAME.xcodeproj"
test -d "$project" || { echo "Converter did not create $project" >&2; exit 1; }

# Unsigned build: catches converter warnings that break the app before a
# maintainer signs and uploads it.
xcodebuild -project "$project" -scheme "$APP_NAME" -configuration Release \
  -destination "generic/platform=macOS" -derivedDataPath "$work/build" \
  CODE_SIGNING_ALLOWED=NO build -quiet

mkdir -p package
out="$ROOT/package/$APP_NAME-$version-safari-xcode.zip"
rm -f "$out"
(cd "$work" && ditto -c -k --keepParent "$APP_NAME" "$out")
echo "Created $out"
