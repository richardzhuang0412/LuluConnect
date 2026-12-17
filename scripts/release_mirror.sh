#!/usr/bin/env bash
# Mirrors one release's files to the China-reachable download mirror: the R2 bucket `lulupet-downloads`, served by the
# lulupet-web Worker at https://app.richzlulupet.com/dl/<path> (web-worker/, docs/download-mirror.md).
#
#   scripts/release_mirror.sh [--dry-run] [--force] [--force-latest] [--from-dir DIR] X.Y.Z
#
# Where the files come from (they are exactly what the GitHub release has: same names, same signing and privacy-scan state):
#   --from-dir DIR   the folder scripts/release.sh staged for `gh release create` (release.sh calls it this way, right after
#                    the GitHub release; it is non-fatal there: a failed mirror only prints the command to re-run).
#   (default)        `gh release download vX.Y.Z` of the existing GitHub release — for mirroring a release by hand
#                    (e.g. the very first one: scripts/release_mirror.sh 0.34.0) or re-running after a failure.
# Before anything is uploaded every <name>.sig is verified against its file with scripts/update_signing_key.sh (the key
# compiled into the app), so a corrupt / unsigned file can never reach the mirror.
#
# What it does, in this order (so the mirror never points at files that are not there):
#   1. v<ver>/<name> for every release asset under its FIXED name (+ .sig), `wrangler r2 object put`. The versioned copies
#      (LuluPet-vX.Y.Z-*) are not stored: the Worker saves downloads under the versioned name (web-worker/dl.mjs downloadName).
#      A file already there (same sha256 in index.json AND the object really exists with the same size) is skipped (--force: again)
#   2. index.json (what is in the bucket: version → {name: {size, sha256}}; the prune list)
#   3. latest.json = {version, date, items (the changelog entry), macArchs (CPU slices of the Mac binary), assets: {name: {size, sha256}}} — LAST. Not written when
#      the bucket already points at a newer version (mirroring an old release by hand), unless --force-latest.
#   4. prune: only the newest 2 versions stay; older v<ver>/ objects are deleted (failures only warn).
# --dry-run: checks the files and signatures and prints the plan; touches no network, no wrangler.
#
# `wrangler r2 object put` takes files up to 300 MiB (the Mac zip is ~225 MB); a bigger file stops the script (it would
# need the S3 API / rclone). Needs: wrangler logged in (`npx wrangler login`), R2 enabled on the account and the bucket
# created (`wrangler r2 bucket create lulupet-downloads`). LULU_MIRROR_BUCKET overrides the bucket name.
# LULU_MIRROR_URL (default https://app.richzlulupet.com/dl) is where the bucket's state is read back (HEAD / index.json).
# LULU_MIRROR_LOCAL=<dir> uses wrangler's LOCAL (Miniflare) R2 stored in <dir> instead of Cloudflare — for trying it out and
# for the tests (web/tests/release-mirror.test.mjs); nothing leaves this Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
source scripts/release_versioned_names.sh

DRY=0; FORCE=0; FORCE_LATEST=0; FROM_DIR=""; VER=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --force) FORCE=1 ;;
    --force-latest) FORCE_LATEST=1 ;;
    --from-dir) FROM_DIR="${2:?--from-dir needs a folder}"; shift ;;
    -h|--help) sed -n '2,28p' "$0"; exit 0 ;;
    -*) echo "未知参数 / unknown option: $1" >&2; exit 2 ;;
    *) VER="${1#v}" ;;
  esac
  shift
done
[[ "$VER" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "用法 / usage: scripts/release_mirror.sh [--dry-run] [--force] [--from-dir DIR] x.y.z" >&2; exit 2; }

REPO="richardzhuang0412/LuluConnect"
BUCKET="${LULU_MIRROR_BUCKET:-lulupet-downloads}"
KEEP=2
MAX_BYTES=$((300 * 1024 * 1024))
[[ "$BUCKET" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || { echo "✗ LULU_MIRROR_BUCKET looks wrong: $BUCKET" >&2; exit 1; }
TMP="$(mktemp -d -t lulupet-mirror)"
trap 'rm -rf "$TMP"' EXIT
export WRANGLER_SEND_METRICS=false

step() { printf '\n==> %s\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*" >&2; }
die()  { printf '\n✗ %s\n' "$*" >&2; exit 1; }

if [[ -x relay/node_modules/.bin/wrangler ]]; then WR=("$ROOT/relay/node_modules/.bin/wrangler"); else WR=(npx --yes wrangler@4); fi
if [[ -n "${LULU_MIRROR_LOCAL:-}" ]]; then mkdir -p "$LULU_MIRROR_LOCAL"; STORE=(--local --persist-to "$(cd "$LULU_MIRROR_LOCAL" && pwd)"); WHERE="local R2 ($LULU_MIRROR_LOCAL)"
else STORE=(--remote); WHERE="Cloudflare R2"; fi
wr() { ( cd "$TMP" && "${WR[@]}" "$@" ); }

# ---------------------------------------------------------------- the files
only_known_names() {   # prints the file names a release may mirror (nothing else is ever uploaded)
  local f n
  for f in "$1"/*; do
    [[ -f "$f" ]] || continue
    n="$(basename "$f")"
    case "$n" in
      LuluPet.zip|LuluPet.zip.sig|LuluPet-Android.apk) echo "$n" ;;
      LuluPet-Windows-Setup-x64.exe|LuluPet-Windows-Setup-arm64.exe|LuluPet-Windows-Setup-x64.exe.sig|LuluPet-Windows-Setup-arm64.exe.sig) echo "$n" ;;
      LuluPet-Linux-x64.deb|LuluPet-Linux-x64.rpm|LuluPet-Linux-x64.AppImage|LuluPet-Linux-arm64.deb|LuluPet-Linux-arm64.rpm|LuluPet-Linux-arm64.AppImage) echo "$n" ;;
      LuluPet-Linux-x64.deb.sig|LuluPet-Linux-x64.rpm.sig|LuluPet-Linux-x64.AppImage.sig|LuluPet-Linux-arm64.deb.sig|LuluPet-Linux-arm64.rpm.sig|LuluPet-Linux-arm64.AppImage.sig) echo "$n" ;;
      "LuluPet-v$VER-"*) echo "  - 不单独镜像带版本号的副本 / versioned copy not mirrored (the Worker names the download): $n" >&2 ;;
      *) warn "不镜像 / not mirrored (unknown file): $n" ;;
    esac
  done
}

step "文件 / Files for v$VER"
if [[ -n "$FROM_DIR" ]]; then
  [[ -d "$FROM_DIR" ]] || die "--from-dir: 没有这个文件夹 / no such folder: $FROM_DIR"
  SRC="$FROM_DIR"; ok "release.sh 备好的发布文件夹 / the staged release folder"
else
  command -v gh >/dev/null && gh auth status >/dev/null 2>&1 || die "gh 没登录（要从 GitHub release 下载文件）/ gh not authenticated"
  SRC="$TMP/gh"; mkdir -p "$SRC"
  gh release download "v$VER" --repo "$REPO" --dir "$SRC" || die "下载不了 v$VER 的 release 文件 / cannot download the GitHub release v$VER"
  ok "从 GitHub release v$VER 下载 / downloaded from the GitHub release"
fi
NAMES=(); while IFS= read -r n; do NAMES+=("$n"); done < <(only_known_names "$SRC" | sort)
(( ${#NAMES[@]} )) || die "没有可镜像的文件 / nothing to mirror in $SRC"
for needed in LuluPet.zip LuluPet.zip.sig; do printf '%s\n' "${NAMES[@]}" | grep -qx "$needed" || die "缺 $needed / missing $needed"; done

# Every .sig must verify against its file with the key compiled into the app (the same check release.sh does before upload).
for n in "${NAMES[@]}"; do
  [[ "$n" == *.sig ]] || continue
  [[ -f "$SRC/${n%.sig}" ]] || die "$n 没有对应的文件 / $n has no file next to it"
  scripts/update_signing_key.sh verify "$SRC/${n%.sig}" "$SRC/$n" >/dev/null 2>&1 || die "$n 和对应文件的签名对不上，不上传 / signature does not verify: $n"
done
for n in LuluPet.zip LuluPet-Windows-Setup-x64.exe LuluPet-Windows-Setup-arm64.exe LuluPet-Linux-x64.deb LuluPet-Linux-x64.rpm LuluPet-Linux-x64.AppImage LuluPet-Linux-arm64.deb LuluPet-Linux-arm64.rpm LuluPet-Linux-arm64.AppImage; do
  if printf '%s\n' "${NAMES[@]}" | grep -qx "$n" && ! printf '%s\n' "${NAMES[@]}" | grep -qx "$n.sig"; then die "$n 没有 .sig / has no .sig (the updaters would refuse it)"; fi
done
ok "${#NAMES[@]} 个文件，每个 .sig 都验过 / ${#NAMES[@]} files, every .sig verified"

# size + sha256 of each (the manifest, and what makes a re-run skip files that are already there)
MANIFEST="$TMP/files.tsv"; : > "$MANIFEST"
for n in "${NAMES[@]}"; do
  size="$(wc -c < "$SRC/$n" | tr -d ' ')"
  (( size <= MAX_BYTES )) || die "$n 有 $((size / 1048576)) MiB，超过 wrangler r2 object put 的 300 MiB 上限 / exceeds the 300 MiB limit of wrangler r2 object put"
  printf '%s\t%s\t%s\n' "$n" "$size" "$(shasum -a 256 "$SRC/$n" | cut -d' ' -f1)" >> "$MANIFEST"
done
while IFS=$'\t' read -r n size sha; do ok "$n ($((size / 1048576)) MiB)"; done < "$MANIFEST"

# Which CPU architectures the Mac zip's main binary holds (latest.json.macArchs: the download page only promises Intel when it
# lists x86_64). Works the same for --from-dir and the gh download. Unreadable zip / binary -> [] (= unknown, page stays on the
# Apple-silicon-only wording).
python3 - "$SRC/LuluPet.zip" "$TMP" > "$TMP/archs.json" <<'PY'
import json, subprocess, sys, zipfile
zpath, tmp = sys.argv[1:]
archs = []
try:
    with zipfile.ZipFile(zpath) as z:
        names = [n for n in z.namelist() if n.endswith(".app/Contents/MacOS/LuluPet")]
        if names:
            b = tmp + "/mainbin"
            open(b, "wb").write(z.read(names[0]))
            out = subprocess.run(["lipo", "-archs", b], capture_output=True, text=True).stdout.split()
            archs = sorted(a for a in out if a in ("arm64", "x86_64"))
except Exception:
    archs = []
print(json.dumps(archs))
PY
ok "Mac 架构 / Mac binary archs: $(cat "$TMP/archs.json")"

# changelog entry for latest.json
python3 - "$VER" > "$TMP/entry.json" <<'PY'
import json, sys
for e in json.load(open("assets/changelog.json", encoding="utf-8")):
    if e["version"] == sys.argv[1]:
        print(json.dumps({"date": e.get("date", ""), "items": e.get("items", [])}, ensure_ascii=False)); break
else:
    print(json.dumps({"date": "", "items": []}))
PY

ctype() {
  case "$1" in
    *.zip) echo application/zip ;; *.deb) echo application/vnd.debian.binary-package ;; *.rpm) echo application/x-rpm ;;
    *.apk) echo application/vnd.android.package-archive ;; *.sig) echo "text/plain; charset=utf-8" ;; *.json) echo "application/json; charset=utf-8" ;;
    *) echo application/octet-stream ;;
  esac
}
put() {   # put <key> <file> <cache-control>
  wr r2 object put "$BUCKET/$1" --file "$2" --content-type "$(ctype "$1")" --cache-control "$3" "${STORE[@]}" >"$TMP/put.log" 2>&1 \
    || { tail -8 "$TMP/put.log" >&2; die "上传失败 / upload failed: $1（R2 没开 / 桶没建？见 docs/download-mirror.md）"; }
}

if (( DRY )); then
  step "Dry run — 正式运行会做 / a real run would ($WHERE, bucket $BUCKET)"
  while IFS=$'\t' read -r n size sha; do echo "    put v$VER/$n"; done < "$MANIFEST"
  echo "    put index.json"
  echo "    put latest.json  (version $VER, $(python3 -c 'import json,sys;print(len(json.load(open(sys.argv[1]))["items"]))' "$TMP/entry.json") changelog items) — last"
  echo "    prune: keep the newest $KEEP versions, delete the older v<ver>/ objects"
  exit 0
fi

# ---------------------------------------------------------------- the bucket's current state
step "镜像 / Mirror to $WHERE (bucket $BUCKET)"
MIRROR_URL="${LULU_MIRROR_URL:-https://app.richzlulupet.com/dl}"
if [[ ${#STORE[@]} -eq 1 ]]; then   # remote: the public Worker answers with a plain HTTP status (404 = nothing there yet)
  code="$(curl -s -o "$TMP/index.json" -D "$TMP/index.hdr" -w '%{http_code}' -H 'Cache-Control: no-cache' "$MIRROR_URL/index.json?t=$$" || true)"
  # Every /dl response of the web Worker carries X-Lulu-Mirror; a 404 WITHOUT it is the static assets' (Worker not deployed,
  # or deployed with LULU_WEB_NO_DOWNLOADS=1), not "empty bucket": never start a fresh index.json from that.
  grep -qi '^x-lulu-mirror:' "$TMP/index.hdr" 2>/dev/null || die "$MIRROR_URL/index.json 不是下载镜像的回答（HTTP ${code:-none}）：带 /dl/ 的网页版还没部署（或用了 LULU_WEB_NO_DOWNLOADS=1）/ not answered by the download Worker (HTTP ${code:-none}): deploy the web app with /dl/ first (scripts/deploy_web_public.sh, not LULU_WEB_NO_DOWNLOADS)"
  case "$code" in
    200) ;;
    404) echo '{"latest": null, "versions": {}}' > "$TMP/index.json"; ok "桶里还没有 index.json（第一次）/ empty bucket" ;;
    *) die "问不到镜像的状态（$MIRROR_URL/index.json → HTTP ${code:-none}）/ cannot read the mirror's state" ;;
  esac
else   # local (tests): wrangler has no status code for a missing key
  if wr r2 object get "$BUCKET/index.json" --file "$TMP/index.json" "${STORE[@]}" >"$TMP/get.log" 2>&1; then :
  elif grep -qiE "does not exist|NoSuchKey|not found|404" "$TMP/get.log"; then echo '{"latest": null, "versions": {}}' > "$TMP/index.json"
  else tail -8 "$TMP/get.log" >&2; die "cannot read the local bucket"; fi
fi

# The size of an object really in the bucket ("" = not there): a HEAD on the public URL, or (local) a get.
object_size() {
  if [[ ${#STORE[@]} -eq 1 ]]; then
    curl -sI -H 'Cache-Control: no-cache' "$MIRROR_URL/$1?t=$$" | tr -d '\r' | awk 'tolower($1)=="http/2"||tolower($1)=="http/1.1"{st=$2} tolower($1)=="content-length:"{l=$2} END{if(st==200)print l}'
  else
    rm -f "$TMP/probe"; wr r2 object get "$BUCKET/$1" --file "$TMP/probe" "${STORE[@]}" >/dev/null 2>&1 && wc -c < "$TMP/probe" | tr -d ' ' || true
  fi
}

# 1. files
PLAN="$TMP/plan.py"
cat > "$PLAN" <<'PY'
import json, sys
# plan.py index.json files.tsv VER FORCE → prints the names to upload (those not already there with the same sha256)
idx = json.load(open(sys.argv[1])); ver = sys.argv[3]; force = sys.argv[4] == "1"
have = idx.get("versions", {}).get(ver, {})
for line in open(sys.argv[2], encoding="utf-8"):
    n, size, sha = line.rstrip("\n").split("\t")
    if force or have.get(n, {}).get("sha256") != sha or have.get(n, {}).get("size") != int(size):
        print(n)
PY
UPLOAD=(); while IFS= read -r n; do UPLOAD+=("$n"); done < <(python3 "$PLAN" "$TMP/index.json" "$MANIFEST" "$VER" "$FORCE")
# index.json is only a hint: a file it lists is skipped only if the object is really there with the same size
for n in "${NAMES[@]}"; do
  if ! printf '%s\n' ${UPLOAD[@]+"${UPLOAD[@]}"} | grep -qx "$n"; then
    want="$(awk -F'\t' -v n="$n" '$1==n{print $2}' "$MANIFEST")"
    [[ "$(object_size "v$VER/$n")" == "$want" ]] || { UPLOAD+=("$n"); warn "index.json 说有，但桶里没有 / 大小不对，重传 / listed but missing or a different size, re-uploading: $n"; }
  fi
  if printf '%s\n' ${UPLOAD[@]+"${UPLOAD[@]}"} | grep -qx "$n"; then
    put "v$VER/$n" "$SRC/$n" "public, max-age=31536000, immutable"; ok "上传 / uploaded v$VER/$n"
  else ok "已经在了，跳过 / already there: v$VER/$n"; fi
done

# 2. index.json, 3. latest.json (LAST)
python3 - "$TMP/index.json" "$MANIFEST" "$VER" <<'PY'
import json, sys
path, tsv, ver = sys.argv[1:]
idx = json.load(open(path)); idx.setdefault("versions", {})
idx["versions"][ver] = {n: {"size": int(s), "sha256": h} for n, s, h in (l.rstrip("\n").split("\t") for l in open(tsv, encoding="utf-8"))}
json.dump(idx, open(path, "w"), indent=1)
PY
put index.json "$TMP/index.json" "public, max-age=60"; ok "index.json"

WRITE_LATEST="$(python3 - "$TMP/index.json" "$VER" "$FORCE_LATEST" <<'PY'
import json, sys
idx = json.load(open(sys.argv[1])); ver = sys.argv[2]; force = sys.argv[3] == "1"
key = lambda v: tuple(int(x) for x in v.split("."))
cur = idx.get("latest")
print("yes" if force or not cur or key(ver) >= key(cur) else "no:" + cur)
PY
)"
if [[ "$WRITE_LATEST" == yes ]]; then
  python3 - "$TMP/latest.json" "$TMP/entry.json" "$TMP/index.json" "$VER" "$TMP/archs.json" <<'PY'
import json, sys
out, entry, index, ver, archs = sys.argv[1:]
e = json.load(open(entry, encoding="utf-8")); idx = json.load(open(index))
json.dump({"version": ver, "date": e["date"], "items": e["items"], "macArchs": json.load(open(archs)), "assets": idx["versions"][ver]}, open(out, "w"), ensure_ascii=False, indent=1)
idx["latest"] = ver
json.dump(idx, open(index, "w"), indent=1)
PY
  put latest.json "$TMP/latest.json" "public, max-age=60"
  put index.json "$TMP/index.json" "public, max-age=60"
  ok "latest.json → v$VER（最后写的 / written last）"
else
  warn "桶里的最新版已经是 ${WRITE_LATEST#no:}，比 v$VER 新，latest.json 不动（要改用 --force-latest）/ latest.json left alone: the mirror already points at ${WRITE_LATEST#no:}"
fi

# 4. prune
python3 - "$TMP/index.json" "$KEEP" > "$TMP/prune.txt" <<'PY'
import json, sys
idx = json.load(open(sys.argv[1])); keep = int(sys.argv[2])
key = lambda v: tuple(int(x) for x in v.split("."))
vs = sorted(idx["versions"], key=key, reverse=True)
if idx.get("latest") in vs:   # the version latest.json names is never pruned
    vs = [idx["latest"]] + [v for v in vs if v != idx["latest"]]
for v in vs[keep:]:
    for n in idx["versions"][v]:
        print(f"{v}\t{n}")
PY
if [[ -s "$TMP/prune.txt" ]]; then
  while IFS=$'\t' read -r v n; do
    if wr r2 object delete "$BUCKET/v$v/$n" "${STORE[@]}" >"$TMP/del.log" 2>&1; then ok "删掉旧版 / pruned v$v/$n"
    else warn "没删掉 / could not delete v$v/$n"; echo "$v	$n" >> "$TMP/prune.failed"; fi
  done < "$TMP/prune.txt"
  python3 - "$TMP/index.json" "$TMP/prune.txt" "$TMP/prune.failed" <<'PY'
import json, os, sys
path, done, failed = sys.argv[1:]
idx = json.load(open(path))
bad = set(tuple(l.rstrip("\n").split("\t")) for l in open(failed)) if os.path.exists(failed) else set()
for l in open(done):
    v, n = l.rstrip("\n").split("\t")
    if (v, n) in bad: continue
    idx["versions"].get(v, {}).pop(n, None)
    if not idx["versions"].get(v): idx["versions"].pop(v, None)
json.dump(idx, open(path, "w"), indent=1)
PY
  put index.json "$TMP/index.json" "public, max-age=60"
else ok "没有要删的旧版（只保留最新 $KEEP 个）/ nothing to prune (keeping the newest $KEEP)"; fi

step "完成 / Done: https://app.richzlulupet.com/dl/latest.json"
