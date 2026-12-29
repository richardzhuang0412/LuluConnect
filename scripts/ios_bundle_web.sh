#!/bin/sh
# Xcode build phase of ios/LuluPet.xcodeproj ("Bundle web/"): copies the repo's web/ (not a fork) into the app bundle,
# plus the iOS shell's own page files (ios/renderer → web/ios/). Usage: ios_bundle_web.sh <dest>/web
set -eu
DEST="${1:?usage: ios_bundle_web.sh <dest dir>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$ROOT/web/index.html" ] || { echo "error: $ROOT/web/index.html missing" >&2; exit 1; }
mkdir -p "$DEST"
# tests and docs stay out; sw.js too (the app serves its files itself, WKWebView has no service worker here)
rsync -a --delete --exclude 'tests/' --exclude 'README.md' --exclude '.DS_Store' --exclude 'sw.js' --exclude 'ios/' "$ROOT/web/" "$DEST/"
bash -c '. "$1" && web_english_gate "$2"' _ "$ROOT/scripts/lib/web_build.sh" "$DEST"   # no English page before its release
mkdir -p "$DEST/ios"
rsync -a --delete "$ROOT/ios/renderer/" "$DEST/ios/"
echo "bundled web/ ($(du -sh "$DEST" | cut -f1)) → $DEST"
