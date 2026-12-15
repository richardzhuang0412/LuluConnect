#!/usr/bin/env bash
# Usage: scripts/release_add_versioned_copies.sh X.Y.Z
# Uploads ONLY the versioned copies (LuluPet-vX.Y.Z-Mac.zip, -Windows-Setup-{x64,arm64}.exe, -Linux-{x64,arm64}.{deb,rpm,AppImage}, -Android.apk) to the EXISTING
# GitHub release vX.Y.Z with `gh release upload --clobber`. Fixed-name assets are never touched.
# Before uploading, the local dist files must be this version: dist/LuluPet.zip's Info.plist CFBundleShortVersionString,
# `scripts/windows_installers.sh verify X.Y.Z`, `scripts/linux_installers.sh verify X.Y.Z` and `scripts/android_build.sh verify X.Y.Z`. Anything that fails = nothing uploaded.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/release_versioned_names.sh
REPO="richardzhuang0412/LuluConnect"
VER="${1:-}"
die() { echo "✗ $*" >&2; exit 1; }
[[ "$VER" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "用法 / usage: $0 x.y.z"

# Mac: the zip must contain LuluPet.app whose version is $VER.
[[ -f dist/LuluPet.zip ]] || die "没有 dist/LuluPet.zip / missing"
zver="$(unzip -p dist/LuluPet.zip 'LuluPet.app/Contents/Info.plist' | python3 -c 'import plistlib,sys;print(plistlib.loads(sys.stdin.buffer.read())["CFBundleShortVersionString"])')" \
  || die "读不出 dist/LuluPet.zip 里的版本 / cannot read the version from the zip"
[[ "$zver" == "$VER" ]] || die "dist/LuluPet.zip 是 v$zver，不是 v$VER / zip is v$zver, not v$VER"

FILES=(dist/LuluPet.zip)
if out="$(scripts/windows_installers.sh verify "$VER" 2>&1)"; then
  while IFS= read -r f; do FILES+=("$f"); done <<< "$out"
else echo "  (跳过 Windows / skipping Windows: $out)"; fi
if out="$(scripts/linux_installers.sh verify "$VER" 2>&1)"; then
  while IFS= read -r f; do FILES+=("$f"); done <<< "$out"
else echo "  (跳过 Linux / skipping Linux: $out)"; fi
if out="$(scripts/android_build.sh verify "$VER" 2>&1)"; then
  while IFS= read -r f; do FILES+=("$f"); done <<< "$out"
else echo "  (跳过 Android / skipping Android: $out)"; fi

D="$(mktemp -d -t lulupet-versioned)"; trap 'rm -rf "$D"' EXIT
make_versioned_copies "$VER" "$D" "${FILES[@]}"
UP=("$D"/*)
echo "将上传到 / uploading to release v$VER:"; for f in "${UP[@]}"; do echo "  $(basename "$f") ($(du -h "$f" | cut -f1 | tr -d ' '))"; done
gh release view "v$VER" --repo "$REPO" >/dev/null 2>&1 || die "GitHub 上没有 release v$VER / release v$VER does not exist"
gh release upload "v$VER" --repo "$REPO" --clobber "${UP[@]}"
echo "✓ done"
