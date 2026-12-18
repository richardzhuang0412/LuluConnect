#!/bin/zsh
# Builds the iPhone / iPad app (ios/LuluPet.xcodeproj) for the iOS Simulator → dist/ios/LuluPet.app (+ manifest.txt).
#   scripts/ios_build.sh              debug build (accepts a local test relay: -devRelay http://127.0.0.1:<port>)
#   scripts/ios_build.sh --release    release configuration (no dev switches)
#   scripts/ios_build.sh --skip-tests don't run the web tests first
# Simulator only: there is no Apple Developer account, so no device / App Store build (ios/README.md).
set -euo pipefail
ROOT="${0:A:h:h}"
CONFIG=Debug
TESTS=1
for a in "$@"; do
  case "$a" in
    --release) CONFIG=Release ;;
    --skip-tests) TESTS=0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done
cd "$ROOT"
if (( TESTS )); then
  nice -n 10 node --test "web/tests/**/*.test.mjs" > /dev/null || { echo "web tests failed (run: node --test \"web/tests/**/*.test.mjs\")" >&2; exit 1; }
  echo "web tests ok"
fi
DERIVED="$ROOT/build/ios-derived"
nice -n 10 xcodebuild -project ios/LuluPet.xcodeproj -scheme LuluPet -configuration "$CONFIG" \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGN_IDENTITY=- MARKETING_VERSION="$(cat VERSION)" -quiet build
APP="$DERIVED/Build/Products/$CONFIG-iphonesimulator/LuluPet.app"
[[ -d "$APP/PlugIns/LuluWidgetExtension.appex" ]] || { echo "widget extension missing in $APP" >&2; exit 1; }
[[ -f "$APP/web/index.html" && -f "$APP/web/ios/ios-early.js" ]] || { echo "web/ not bundled in $APP" >&2; exit 1; }
mkdir -p dist/ios
rm -rf dist/ios/LuluPet.app
cp -R "$APP" dist/ios/
{
  echo "LuluPet iOS $(cat VERSION) ($CONFIG, iOS Simulator)"
  echo "built $(date '+%Y-%m-%d %H:%M') from $(git rev-parse --short HEAD)$(git diff --quiet || echo ' (+ uncommitted changes)')"
  echo "bundle id com.lulupet.ios, widget com.lulupet.ios.widget, app group group.com.lulupet.ios"
  echo "size $(du -sh dist/ios/LuluPet.app | cut -f1)"
} > dist/ios/manifest.txt
cat dist/ios/manifest.txt
echo "→ dist/ios/LuluPet.app   install: xcrun simctl install <device> dist/ios/LuluPet.app"
