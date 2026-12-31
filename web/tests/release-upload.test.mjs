// scripts/release_upload.sh against a fake `gh` (a folder is the release; nothing leaves this Mac): a dropped upload is
// retried on its own, a run that gave up leaves a draft and the next run continues it, nothing is published unverified.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "../../scripts/release_upload.sh");
const tmp = mkdtempSync(join(tmpdir(), "lulu-upload-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const COMMIT = "a".repeat(40);

// State in $FAKE: draft (true|false), assets/, log; fail-<name> = how many uploads of <name> still fail; down = no network.
const GH = `#!/usr/bin/env bash
set -eu
echo "$*" >> "$FAKE/log"
case "$2" in
  view)
    [[ ! -e "$FAKE/down" ]] || { echo "error connecting to api.github.com" >&2; exit 1; }
    [[ -e "$FAKE/draft" ]] || { echo "release not found" >&2; exit 1; }
    if [[ "$*" == *isDraft* ]]; then cat "$FAKE/draft"; exit 0; fi
    for f in "$FAKE"/assets/*; do [[ -e "$f" ]] || continue
      printf '%s\\t%s\\tsha256:%s\\n' "$(basename "$f")" "$(wc -c < "$f" | tr -d ' ')" "$(shasum -a 256 "$f" | cut -d' ' -f1)"; done ;;
  create) mkdir -p "$FAKE/assets"; echo true > "$FAKE/draft" ;;
  upload)
    f="\${@: -1}"; n="$(basename "$f")"; c="$(cat "$FAKE/fail-$n" 2>/dev/null || echo 0)"
    if [[ "$c" -gt 0 ]]; then echo $((c - 1)) > "$FAKE/fail-$n"; echo "HTTP 408: Upload body timed out" >&2; exit 1; fi
    if [[ -e "$FAKE/corrupt-$n" ]]; then echo broken > "$FAKE/assets/$n"; else cp "$f" "$FAKE/assets/$n"; fi ;;
  edit) echo false > "$FAKE/draft" ;;
esac
`;
let count = 0;
function setup() {
  const root = join(tmp, String(++count)), fake = join(root, "fake"), dir = join(root, "asset dir"), bin = join(root, "bin");
  for (const d of [fake, dir, bin]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, "gh"), GH); chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(root, "notes.md"), "notes\n");
  for (const n of ["LuluPet.zip", "LuluPet.zip.sig", "LuluPet-Linux-x64.AppImage", "LuluPet-Android.apk"]) writeFileSync(join(dir, n), `bytes of ${n}`);
  const run = () => spawnSync("bash", [SCRIPT, "--notes", join(root, "notes.md"), "--commit", COMMIT, dir, "1.2.3"],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE: fake, LULU_RETRY_DELAY: "0" }, encoding: "utf8" });
  const log = () => readFileSync(join(fake, "log"), "utf8").trim().split("\n");
  return {
    run, log, dir, set: (n, v = "") => writeFileSync(join(fake, n), String(v)), unset: (n) => rmSync(join(fake, n)),
    draft: () => (existsSync(join(fake, "draft")) ? readFileSync(join(fake, "draft"), "utf8").trim() : null),
    assets: () => readdirSync(join(fake, "assets")).sort(),
    uploads: (n) => log().filter((l) => l.startsWith("release upload") && l.endsWith("/" + n)).length,
  };
}

test("upload: a dropped file is retried alone, then the draft is published at the given commit", () => {
  const s = setup(); s.set("fail-LuluPet-Linux-x64.AppImage", 2);
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(s.draft(), "false");
  assert.deepEqual(s.assets(), readdirSync(s.dir).sort());
  assert.equal(s.uploads("LuluPet-Linux-x64.AppImage"), 3);
  assert.equal(s.uploads("LuluPet.zip"), 1);
  const create = s.log().filter((l) => l.startsWith("release create"));
  assert.equal(create.length, 1);
  assert.match(create[0], new RegExp(`--draft --target ${COMMIT}`));
});

test("upload: giving up leaves a draft; the next run sends only what is missing", () => {
  const s = setup(); s.set("fail-LuluPet-Linux-x64.AppImage", 5);
  assert.notEqual(s.run().status, 0);
  assert.equal(s.draft(), "true");
  assert.ok(!s.log().some((l) => l.startsWith("release edit")));
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(s.draft(), "false");
  assert.equal(s.uploads("LuluPet.zip"), 1, "already there: not sent again");
  assert.equal(s.log().filter((l) => l.startsWith("release create")).length, 1);
});

test("upload: a file that arrived damaged is never published", () => {
  const s = setup(); s.set("corrupt-LuluPet.zip");
  assert.notEqual(s.run().status, 0);
  assert.equal(s.draft(), "true");
  s.unset("corrupt-LuluPet.zip");
  assert.equal(s.run().status, 0);
  assert.equal(s.uploads("LuluPet.zip"), 2, "the damaged one is replaced");
});

test("upload: no network → no blind draft; an already published release is only checked", () => {
  const s = setup(); s.set("down");
  assert.notEqual(s.run().status, 0);
  assert.ok(!s.log().some((l) => l.startsWith("release create")));
  s.unset("down");
  assert.equal(s.run().status, 0);
  const before = s.log().length;
  assert.equal(s.run().status, 0);
  assert.ok(!s.log().slice(before).some((l) => /^release (upload|create|edit)/.test(l)));
  writeFileSync(join(s.dir, "LuluPet.zip"), "another build");
  assert.notEqual(s.run().status, 0, "published files that differ are an error, not overwritten");
});
