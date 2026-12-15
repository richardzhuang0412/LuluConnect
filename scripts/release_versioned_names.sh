#!/usr/bin/env bash
# Sourced by scripts/release.sh and scripts/release_add_versioned_copies.sh.
# Versioned COPIES of the installers people download by hand (the fixed-name originals stay: the in-app updaters and the
# README `releases/latest/download/<fixed name>` links depend on them). Copies get no .sig (updaters never fetch them).
#   versioned_name X.Y.Z <fixed asset basename>  → prints the versioned name, exit 1 if that asset has no copy
#     LuluPet.zip                       → LuluPet-vX.Y.Z-Mac.zip
#     LuluPet-Windows-Setup-x64.exe     → LuluPet-vX.Y.Z-Windows-Setup-x64.exe   (same for arm64)
#     LuluPet-Android.apk               → LuluPet-vX.Y.Z-Android.apk
#     LuluPet-Linux-x64.deb             → LuluPet-vX.Y.Z-Linux-x64.deb           (same for .rpm / .AppImage and arm64)
versioned_name() {
  local ver="$1" base="$2"
  case "$base" in
    LuluPet.zip) echo "LuluPet-v$ver-Mac.zip" ;;
    LuluPet-Windows-Setup-x64.exe|LuluPet-Windows-Setup-arm64.exe) echo "LuluPet-v$ver-${base#LuluPet-}" ;;
    LuluPet-Android.apk) echo "LuluPet-v$ver-Android.apk" ;;
    LuluPet-Linux-x64.deb|LuluPet-Linux-x64.rpm|LuluPet-Linux-x64.AppImage|\
    LuluPet-Linux-arm64.deb|LuluPet-Linux-arm64.rpm|LuluPet-Linux-arm64.AppImage) echo "LuluPet-v$ver-${base#LuluPet-}" ;;
    *) return 1 ;;
  esac
}
# Hard-links (or copies) each given file into <dir> under its versioned name; skips files without one.
make_versioned_copies() {
  local ver="$1" dir="$2"; shift 2
  local f n
  mkdir -p "$dir"
  for f in "$@"; do
    n="$(versioned_name "$ver" "$(basename "$f")")" || continue
    ln -f "$f" "$dir/$n" 2>/dev/null || cp "$f" "$dir/$n"
  done
}
