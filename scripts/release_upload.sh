#!/usr/bin/env bash
# Puts one release's staged files on GitHub so that a dropped upload costs one file, not the release:
# draft (users don't see it) → upload each file, retrying only the one that failed → compare every size + sha256 → publish.
#
#   scripts/release_upload.sh --notes FILE --commit SHA DIR X.Y.Z
#
# DIR holds exactly the release's assets (scripts/release.sh stages it); SHA is the public commit the tag will point at.
# Safe to run again after a failure: it continues the same draft and skips the files that already arrived intact.
# Until the last step the release stays a draft, so the updaters and the download page keep the previous version.
# LULU_UPLOAD_JOBS (default 3) files at a time; LULU_RETRY_DELAY (default 5) seconds × attempt between the 5 attempts.
set -euo pipefail

usage() { sed -n '5,5p' "$0" >&2; exit 2; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
NOTES=""; COMMIT=""; DIR=""; VER=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --notes) NOTES="${2:-}"; shift 2 || usage ;;
    --commit) COMMIT="${2:-}"; shift 2 || usage ;;
    -*) usage ;;
    *) if [[ -z "$DIR" ]]; then DIR="$1"; elif [[ -z "$VER" ]]; then VER="${1#v}"; else usage; fi; shift ;;
  esac
done
[[ "$VER" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || usage
[[ -s "$NOTES" ]] || die "没有更新说明 / no release notes: $NOTES"
[[ -s "$DIR/LuluPet.zip" && -s "$DIR/LuluPet.zip.sig" ]] || die "$DIR 里没有 LuluPet.zip(.sig) / not a staged release folder"

export REPO="${LULU_RELEASE_REPO:-richardzhuang0412/LuluConnect}" TAG="v$VER" DELAY="${LULU_RETRY_DELAY:-5}"
TMP="$(mktemp -d -t lulupet-upload.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

# retry CMD… : up to 5 attempts, waiting a little longer each time.
retry() {
  local i
  for i in 1 2 3 4 5; do
    "$@" && return 0
    [[ $i == 5 ]] || { echo "  ! 第 $i 次没成功，重试 / attempt $i failed, retrying: ${*: -1}" >&2; sleep $((DELAY * i)); }
  done
  return 1
}
upload_one() { gh release upload "$TAG" --repo "$REPO" --clobber "$1" && echo "  ✓ $(basename "$1")"; }
export -f retry upload_one

# Writes true (draft) / false (published) to $TMP/draft. Creates the draft only when GitHub says there is none: after a
# network error we can't know, and creating blindly could leave two drafts.
ensure_release() {
  gh release view "$TAG" --repo "$REPO" --json isDraft --jq .isDraft > "$TMP/draft" 2> "$TMP/err" && return 0
  if grep -qi "release not found" "$TMP/err"; then
    gh release create "$TAG" --repo "$REPO" --draft --target "$COMMIT" --title "$TAG" --notes-file "$NOTES" >/dev/null || return 1
    echo true > "$TMP/draft"; return 0
  fi
  cat "$TMP/err" >&2; return 1
}
remote_assets() {
  gh release view "$TAG" --repo "$REPO" --json assets --jq '.assets[]|[.name,.size,.digest]|@tsv' > "$TMP/remote.raw" || return 1
  LC_ALL=C sort "$TMP/remote.raw" > "$TMP/remote"
}

for f in "$DIR"/*; do
  printf '%s\t%s\tsha256:%s\n' "$(basename "$f")" "$(wc -c < "$f" | tr -d ' ')" "$(shasum -a 256 "$f" | cut -d' ' -f1)"
done | LC_ALL=C sort > "$TMP/local"

retry ensure_release || die "建不了草稿 / could not create or read the draft for $TAG"
retry remote_assets || die "读不到草稿里的附件 / could not list the assets of $TAG"

if [[ "$(cat "$TMP/draft")" == true ]]; then
  LC_ALL=C comm -23 "$TMP/local" "$TMP/remote" | cut -f1 > "$TMP/todo"
  echo "  草稿 $TAG：要传 $(wc -l < "$TMP/todo" | tr -d ' ') / $(wc -l < "$TMP/local" | tr -d ' ') 个文件 / files to upload"
  if [[ -s "$TMP/todo" ]]; then
    while IFS= read -r n; do printf '%s\0' "$DIR/$n"; done < "$TMP/todo" \
      | xargs -0 -P "${LULU_UPLOAD_JOBS:-3}" -n 1 bash -c 'retry upload_one "$1"' _ \
      || die "有文件没传上去，$TAG 还是草稿，用户看不到 / some files failed; still a draft"
    retry remote_assets || die "读不到草稿里的附件 / could not list the assets of $TAG"
  fi
fi
diff "$TMP/local" "$TMP/remote" >&2 || die "GitHub 上的文件和本地不一致（上面）/ the assets of $TAG differ from $DIR"
if [[ "$(cat "$TMP/draft")" == true ]]; then
  retry gh release edit "$TAG" --repo "$REPO" --draft=false --latest || die "文件都传好了，但没能公开，$TAG 还是草稿 / uploaded, but not published"
fi
echo "  ✓ 已公开，$(wc -l < "$TMP/local" | tr -d ' ') 个文件核对一致 / published, all files verified"
