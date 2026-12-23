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
BUILD_NUMBER=6 # Published predecessor: 1.3.1 (4). 5 was 1.4.0, never published.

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

# The converter derives the host id from the project name and supplies 1.0 (1).
# Persist the published identifiers and the new versions in the project itself,
# so opening the zip in Xcode uses the same settings as this verification build.
python3 - "$project/project.pbxproj" "$version" "$BUILD_NUMBER" "$BUNDLE_ID" <<'PYPROJECT'
import re
import sys
from pathlib import Path

project, version, build, host = sys.argv[1:]
file = Path(project)
settings = file.read_text()
settings = re.sub(r'MARKETING_VERSION = [^;]+;', f'MARKETING_VERSION = {version};', settings)
# The Mac App Store refuses an upload without a category (error 90242); the
# converter sets none. Same category as the App Store Connect listing.
settings = re.sub(r'(MARKETING_VERSION = [^;]+;)',
                  r'\1\n\t\t\t\tINFOPLIST_KEY_LSApplicationCategoryType = "public.app-category.developer-tools";',
                  settings)
# Keep the published app's macOS deployment target on the host as well.
settings = re.sub(r'MACOSX_DEPLOYMENT_TARGET = [^;]+;', 'MACOSX_DEPLOYMENT_TARGET = 10.14;', settings)
settings = re.sub(r'CURRENT_PROJECT_VERSION = [^;]+;', f'CURRENT_PROJECT_VERSION = {build};', settings)
def identifier(match):
    suffix = '.Extension' if match[1].endswith('.Extension') else ''
    return f'PRODUCT_BUNDLE_IDENTIFIER = "{host}{suffix}";'
settings = re.sub(r'PRODUCT_BUNDLE_IDENTIFIER = "([^"]+)";', identifier, settings)
file.write_text(settings)
PYPROJECT

# The host opens Safari settings using this id, independently of Xcode's ids.
grep -Fq "let extensionBundleIdentifier = \"$BUNDLE_ID.Extension\"" "$work/$APP_NAME/$APP_NAME/ViewController.swift"

# Unsigned build: catches converter warnings that break the app before a
# maintainer signs and uploads it.
xcodebuild -project "$project" -scheme "$APP_NAME" -configuration Release \
  -destination "generic/platform=macOS" -derivedDataPath "$work/build" \
  CODE_SIGNING_ALLOWED=NO build -quiet

app="$work/build/Build/Products/Release/$APP_NAME.app"
for bundle in "$app" "$app/Contents/PlugIns/$APP_NAME Extension.appex"; do
  plist="$bundle/Contents/Info.plist"
  expected="$BUNDLE_ID"
  if [[ "$bundle" == *.appex ]]; then expected="$BUNDLE_ID.Extension"; fi
  [[ "$(plutil -extract CFBundleIdentifier raw "$plist")" == "$expected" ]]
  [[ "$(plutil -extract CFBundleShortVersionString raw "$plist")" == "$version" ]]
  [[ "$(plutil -extract LSMinimumSystemVersion raw "$plist")" == "10.14" ]]
  [[ "$(plutil -extract CFBundleVersion raw "$plist")" == "$BUILD_NUMBER" ]]
done
[[ "$(plutil -extract LSApplicationCategoryType raw "$app/Contents/Info.plist")" == "public.app-category.developer-tools" ]]

mkdir -p package
out="$ROOT/package/$APP_NAME-$version-safari-xcode.zip"
rm -f "$out"
(cd "$work" && ditto -c -k --norsrc --noextattr --keepParent "$APP_NAME" "$out")
echo "Created $out"
