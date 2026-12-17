// scripts/release_mirror.sh against wrangler's LOCAL R2 (LULU_MIRROR_LOCAL: Miniflare on this Mac, nothing leaves it) with a
// throwaway signing key (the real one is never touched): upload + manifest + latest.json last, idempotent re-run, prune to
// the newest 2, an old release does not move latest.json, a bad signature uploads nothing, --dry-run touches nothing.
// Skipped without wrangler (cd relay && npm ci) or swiftc (the signing tool is a small Swift program).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import http from "node:http";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WRANGLER = join(REPO, "relay/node_modules/.bin/wrangler");
const hasSwiftc = spawnSync("swiftc", ["--version"], { stdio: "ignore" }).status === 0;
const skip = (!existsSync(WRANGLER) && "wrangler not installed (cd relay && npm ci)") || (!hasSwiftc && "swiftc not available");
const tmp = mkdtempSync(join(tmpdir(), "lulu-mirror-"));
const r2 = join(tmp, "r2");
const env = {
  ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1", XDG_CONFIG_HOME: join(tmp, "xdg"),
  LULUPET_SIGNING_KEY_FILE: join(tmp, "key"), LULUPET_UPDATE_KEY_SWIFT: join(tmp, "UpdateKey.swift"), LULUPET_UPDATE_KEY_JS: join(tmp, "update-key.js"),
};
const sh = (script, args, extra = {}) => spawnSync("bash", [join(REPO, script), ...args], { cwd: REPO, env: { ...env, ...extra }, encoding: "utf8" });

/** A release folder: signed zip + exe, versioned copies, one stray file. */
function release(ver, { badSig = false, macBin = null } = {}) {
  const dir = join(tmp, `rel-${ver}`); mkdirSync(dir, { recursive: true });
  const zip = join(dir, "LuluPet.zip"), exe = join(dir, "LuluPet-Windows-Setup-x64.exe");
  if (macBin) {   // a real zip: LuluPet.app/Contents/MacOS/LuluPet is the given Mach-O file
    const app = join(tmp, `app-${ver}`, "LuluPet.app/Contents/MacOS"); mkdirSync(app, { recursive: true });
    copyFileSync(macBin, join(app, "LuluPet"));
    assert.equal(spawnSync("zip", ["-qr", zip, "LuluPet.app"], { cwd: join(tmp, `app-${ver}`) }).status, 0);
  } else writeFileSync(zip, randomBytes(200_000));
  writeFileSync(exe, randomBytes(100_000));
  for (const f of [zip, exe]) writeFileSync(f + ".sig", sh("scripts/update_signing_key.sh", ["sign", f]).stdout);
  copyFileSync(zip, join(dir, `LuluPet-v${ver}-Mac.zip`)); copyFileSync(exe, join(dir, `LuluPet-v${ver}-Windows-Setup-x64.exe`));
  writeFileSync(join(dir, "NOTES.txt"), "not a release asset");
  if (badSig) writeFileSync(zip, randomBytes(200_000));   // the signature no longer matches the zip
  return dir;
}
const mirror = (ver, dir, extra = []) => sh("scripts/release_mirror.sh", [...extra, "--from-dir", dir, ver], { LULU_MIRROR_LOCAL: r2 });
function get(key) {
  const out = join(tmp, "get-" + key.replace(/\W/g, "_"));
  rmSync(out, { force: true });
  const r = spawnSync(WRANGLER, ["r2", "object", "get", `lulupet-downloads/${key}`, "--file", out, "--local", "--persist-to", r2], { cwd: tmp, env, encoding: "utf8" });
  return r.status === 0 && existsSync(out) ? readFileSync(out) : null;
}

before(() => {
  if (skip) return;
  mkdirSync(join(tmp, "xdg"));
  copyFileSync(join(REPO, "Sources/LuluCore/UpdateKey.swift"), env.LULUPET_UPDATE_KEY_SWIFT);
  copyFileSync(join(REPO, "windows/update-key.js"), env.LULUPET_UPDATE_KEY_JS);
  const init = sh("scripts/update_signing_key.sh", ["init"]);
  assert.equal(init.status, 0, init.stderr);
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test("mirror: uploads every asset + sigs + versioned copies (not stray files), index.json, and latest.json last", { skip, timeout: 240_000 }, () => {
  const dir = release("0.99.1");
  const r = mirror("0.99.1", dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /NOTES\.txt/, "unknown files are reported, not uploaded");
  for (const n of ["LuluPet.zip", "LuluPet.zip.sig", "LuluPet-Windows-Setup-x64.exe", "LuluPet-Windows-Setup-x64.exe.sig"]) {
    assert.ok(get(`v0.99.1/${n}`), n);
  }
  assert.equal(get("v0.99.1/LuluPet-v0.99.1-Mac.zip"), null, "versioned copies are not stored (the Worker names the download)");
  assert.equal(get("v0.99.1/NOTES.txt"), null);
  assert.deepEqual(get("v0.99.1/LuluPet.zip"), readFileSync(join(dir, "LuluPet.zip")), "byte-identical");
  const latest = JSON.parse(get("latest.json"));
  assert.equal(latest.version, "0.99.1");
  assert.equal(latest.assets["LuluPet.zip"].size, 200_000);
  assert.match(latest.assets["LuluPet.zip"].sha256, /^[0-9a-f]{64}$/);
  assert.ok("LuluPet.zip.sig" in latest.assets && !("LuluPet-v0.99.1-Mac.zip" in latest.assets));
  assert.ok(r.stdout.lastIndexOf("latest.json") > r.stdout.lastIndexOf("v0.99.1/LuluPet-Windows-Setup-x64.exe.sig"), "latest.json is written after every file");
});

test("mirror: a re-run is idempotent (nothing uploaded again; --force uploads again)", { skip, timeout: 240_000 }, () => {
  const dir = join(tmp, "rel-0.99.1");
  const again = mirror("0.99.1", dir);
  assert.equal(again.status, 0, again.stderr);
  assert.ok(!/uploaded v0/.test(again.stdout), again.stdout);
  assert.equal((again.stdout.match(/already there/g) || []).length, 4);
  const forced = mirror("0.99.1", dir, ["--force"]);
  assert.equal((forced.stdout.match(/uploaded v0\.99\.1/g) || []).length, 4);
});

test("mirror: index.json is only a hint: an object that is gone (or a different size) is uploaded again", { skip, timeout: 240_000 }, () => {
  const dir = join(tmp, "rel-0.99.1");
  const del = spawnSync(WRANGLER, ["r2", "object", "delete", "lulupet-downloads/v0.99.1/LuluPet.zip", "--local", "--persist-to", r2], { cwd: tmp, env, encoding: "utf8" });
  assert.equal(del.status, 0, del.stderr);
  assert.equal(get("v0.99.1/LuluPet.zip"), null);
  const r = mirror("0.99.1", dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /re-uploading: LuluPet\.zip/);
  assert.deepEqual(get("v0.99.1/LuluPet.zip"), readFileSync(join(dir, "LuluPet.zip")));
  assert.equal((r.stdout.match(/uploaded v0\.99\.1/g) || []).length, 1, "only the missing one");
});

test("mirror: newer versions move latest.json and prune all but the newest 2; an older release does not move latest.json back", { skip, timeout: 400_000 }, () => {
  assert.equal(mirror("0.99.2", release("0.99.2")).status, 0);
  assert.ok(get("v0.99.1/LuluPet.zip"), "two versions kept");
  const r3 = mirror("0.99.3", release("0.99.3"));
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(get("v0.99.1/LuluPet.zip"), null, "0.99.1 pruned");
  assert.equal(get("v0.99.1/LuluPet.zip.sig"), null);
  assert.ok(get("v0.99.2/LuluPet.zip") && get("v0.99.3/LuluPet.zip"));
  assert.equal(JSON.parse(get("latest.json")).version, "0.99.3");
  assert.deepEqual(Object.keys(JSON.parse(get("index.json")).versions).sort(), ["0.99.2", "0.99.3"]);
  const old = mirror("0.99.0", release("0.99.0"));
  assert.equal(old.status, 0, old.stderr);
  assert.match(old.stderr, /latest\.json left alone/);
  assert.equal(JSON.parse(get("latest.json")).version, "0.99.3", "latest.json still on the newest");
});

test("mirror: a signature that does not verify stops everything before the first upload", { skip, timeout: 120_000 }, () => {
  const r = mirror("0.99.9", release("0.99.9", { badSig: true }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /does not verify/);
  assert.equal(get("v0.99.9/LuluPet.zip"), null);
  assert.equal(JSON.parse(get("latest.json")).version, "0.99.3");
});

test("mirror: --dry-run checks the files and prints the plan without wrangler or a bucket", { skip, timeout: 60_000 }, () => {
  const dir = release("0.99.4");
  const r = sh("scripts/release_mirror.sh", ["--dry-run", "--from-dir", dir, "0.99.4"]);   // no LULU_MIRROR_LOCAL: it would hit Cloudflare if it were not a dry run
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /put v0\.99\.4\/LuluPet\.zip\b/);
  assert.match(r.stdout, /put latest\.json/);
  assert.equal(get("v0.99.4/LuluPet.zip"), null);
});

test("mirror: release.sh runs it after the GitHub release, as a non-fatal step that prints the command to re-run", () => {
  const rel = readFileSync(join(REPO, "scripts/release.sh"), "utf8");
  const publish = rel.slice(rel.indexOf("publish_github()"), rel.indexOf("# ---------------------------------------------------------------- main"));
  assert.ok(publish.indexOf("gh release create") < publish.indexOf("release_mirror.sh"), "after the GitHub release");
  assert.match(publish, /if ! scripts\/release_mirror\.sh --from-dir "\$TMP\/asset" "\$VER"/);
  assert.match(publish, /scripts\/release_mirror\.sh \$VER/, "prints the re-run command");
  assert.match(publish, /DOWNLOAD MIRROR FAILED/, "a loud block, not a quiet warning");
});

test("mirror: a 404 without the Worker's X-Lulu-Mirror marker (Worker not deployed) stops the script; it never starts a fresh index.json from it", { skip, timeout: 60_000 }, async () => {
  const hits = [];
  const server = http.createServer((q, res) => { hits.push(q.url); res.writeHead(404).end("static assets 404"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const dir = release("0.99.5");
    const r = await new Promise((resolve) => {   // async spawn: spawnSync would block the event loop the fake server runs on
      const c = spawn("bash", [join(REPO, "scripts/release_mirror.sh"), "--from-dir", dir, "0.99.5"], { cwd: REPO, env: { ...env, LULU_MIRROR_URL: `http://127.0.0.1:${server.address().port}/dl` } });
      let stdout = "", stderr = "";
      c.stdout.on("data", (d) => { stdout += d; }); c.stderr.on("data", (d) => { stderr += d; });
      c.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not answered by the download Worker/);
    assert.ok(!/uploaded v0/.test(r.stdout), "nothing uploaded");
  } finally { server.close(); }
});

test("mirror: latest.json.macArchs is read from the zip's main binary (x86_64 slice / fat), [] when the zip has no binary", { skip, timeout: 240_000 }, () => {
  const thin = join(tmp, "thin-x86"), fat = join(tmp, "fat");
  assert.equal(spawnSync("lipo", ["/bin/ls", "-thin", "x86_64", "-output", thin]).status, 0);
  assert.equal(spawnSync("lipo", ["-create", thin, "-output", fat]).status, 0);
  const a = mirror("0.99.5", release("0.99.5"));   // random bytes, not a zip with a binary
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.deepEqual(JSON.parse(get("latest.json")).macArchs, []);
  const b = mirror("0.99.6", release("0.99.6", { macBin: thin }));
  assert.equal(b.status, 0, b.stdout + b.stderr);
  assert.deepEqual(JSON.parse(get("latest.json")).macArchs, ["x86_64"]);
});
