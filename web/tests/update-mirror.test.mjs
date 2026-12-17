// The Windows / Linux updater's order of sources (windows/update-check.js): the version check asks our mirror
// (app.richzlulupet.com/dl/latest.json, short timeout) first and GitHub second; the installer + its .sig are downloaded from
// the mirror first and GitHub second, as a PAIR from one source; the signature check stays mandatory for every source.
// A --update-feed test source never touches either. Everything under fake Electron pieces: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { generateKeyPairSync, sign as edSign } from "node:crypto";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const U = createRequire(import.meta.url)(join(ROOT, "windows/update-check.js"));

const M = "https://app.richzlulupet.com/dl";
const G = "https://github.com/richardzhuang0412/LuluConnect/releases/download/v9.9.9";
const NAME = "LuluPet-Windows-Setup-x64.exe";
const GH_API = "https://api.github.com/repos/richardzhuang0412/LuluConnect/releases/latest";

function keys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { pub: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64"), sign: (b) => edSign(null, b, privateKey).toString("base64") };
}
const mirrorJSON = (version = "9.9.9") => ({ version, date: "2026-12-16", items: [], assets: { [NAME]: { size: 1 }, [`${NAME}.sig`]: { size: 1 } } });
const ghJSON = (version = "9.9.9") => ({ tag_name: `v${version}`, assets: [NAME, `${NAME}.sig`].map((n) => ({ name: n, browser_download_url: `https://github.com/richardzhuang0412/LuluConnect/releases/download/v${version}/${n}` })) });

/**
 * A fake Electron net. fetches: url → json | "down" (connection error) | "hang" (never answers until aborted) | number (HTTP status).
 * files: url → Buffer | number (HTTP status) | "down". seen = every request, in order.
 */
function fakeNet({ fetches = {}, files = {} }) {
  const seen = [];
  return {
    seen,
    async fetch(url, init = {}) {
      seen.push(["fetch", url]);
      const r = fetches[url];
      if (r === "hang") return new Promise((_, rej) => init.signal && init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
      if (r === undefined || r === "down") throw new Error("net::ERR_CONNECTION_TIMED_OUT");
      if (typeof r === "number") return { ok: false, status: r };
      return { ok: true, status: 200, json: async () => r };
    },
    request({ url }) {
      const req = new EventEmitter();
      req.setHeader = () => {}; req.abort = () => { req.aborted = true; };
      req.end = () => setImmediate(() => {
        seen.push(["get", url]);
        const r = files[url];
        if (r === undefined || r === "down") { req.emit("error", new Error("net::ERR_CONNECTION_RESET")); return; }
        const res = new EventEmitter();
        res.statusCode = typeof r === "number" ? r : 200;
        const body = Buffer.isBuffer(r) ? r : Buffer.alloc(0);
        res.headers = { "content-length": String(body.length) };
        req.emit("response", res);
        if (res.statusCode === 200) { res.emit("data", body); res.emit("end"); }
      });
      return req;
    },
  };
}

function build({ fetches, files, k, feedOverride = null, mirrorCheckTimeout = 80, githubCheckTimeout = 80 }) {
  const dir = mkdtempSync(join(tmpdir(), "lulupet-mir-"));
  const installDir = join(dir, "LuluPet"); mkdirSync(installDir);
  writeFileSync(join(installDir, "Uninstall x.exe"), "u");
  const tmp = join(dir, "Temp"); mkdirSync(tmp);
  const net = fakeNet({ fetches, files });
  const calls = { spawned: [], dialogs: [], quit: 0 };
  const up = U.createUpdater({
    net, fs: nodeFs, tmpdir: () => tmp, Notification: null, platform: "win32", processArch: "x64", nativeArch: "AMD64",
    execFile: (c, a, o, cb) => cb(null, "PROCESSOR_ARCHITECTURE    REG_SZ    AMD64"),
    dialog: { showMessageBox: async (o) => { calls.dialogs.push(o); return { response: o.type === "question" ? 0 : 1 }; } },
    spawn: (file, args) => { calls.spawned.push({ file, args }); return { on() {}, unref() {} }; },
    execPath: join(installDir, "LuluPet.exe"), env: {}, pid: 1, argv: [], isPackaged: true, currentVersion: "9.0.0",
    feedOverride, publicKeyBase64: k.pub, mirrorCheckTimeout, githubCheckTimeout,
    wasNotified: () => false, markNotified() {}, openPage() {}, onChange() {}, quit: () => { calls.quit++; }, log: { log() {}, warn() {} },
  });
  return { up, net, calls, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const settle = () => new Promise((r) => setTimeout(r, 650));
const gets = (net) => net.seen.filter((x) => x[0] === "get").map((x) => x[1]);

test("constants: the mirror is our own https host under /dl/, checked with a short timeout; its URLs are trusted, lookalikes are not", () => {
  assert.equal(U.MIRROR_LATEST, `${M}/latest.json`);
  assert.ok(U.MIRROR_CHECK_TIMEOUT >= 3000 && U.MIRROR_CHECK_TIMEOUT <= 10000, "a few seconds, not a minute");
  assert.ok(U.MIRROR_STALL_MS < 60_000, "gives up on a stalled mirror download sooner than GitHub's");
  for (const ok of [`${M}/latest.json`, `${M}/v1.2.3/${NAME}`]) assert.ok(U.isTrustedAssetURL(ok), ok);
  for (const bad of ["http://app.richzlulupet.com/dl/x", "https://app.richzlulupet.com/help", "https://app.richzlulupet.com.evil.com/dl/x", "https://app.richzlulupet.com:8443/dl/x",
    "https://evil.com/dl/x", "https://x.app.richzlulupet.com/dl/x", "https://app.richzlulupet.com/"]) assert.ok(!U.isTrustedAssetURL(bad), bad);
  assert.ok(!U.isTrustedAssetURL("https://" + "user:pw" + "@app.richzlulupet.com/dl/x"));
});

test("parseMirror: version + asset names → mirror URLs; path tricks and bad versions are dropped", () => {
  const r = U.parseMirror({ version: "1.2.3", assets: { [NAME]: {}, "../evil": {}, "a/b": {} } });
  assert.deepEqual(r, { version: "1.2.3", tag: "v1.2.3", assets: { [NAME]: `${M}/v1.2.3/${NAME}` } });
  for (const bad of [null, {}, { version: "x", assets: {} }, { version: "1.2.3" }, { version: "1.2.3", assets: 3 }]) assert.equal(U.parseMirror(bad), null);
});

test("check: the mirror answers → GitHub is never asked", async () => {
  const k = keys();
  const h = build({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON() } });
  try {
    const r = await h.up.check();
    assert.equal(r.version, "9.9.9");
    assert.deepEqual(h.net.seen, [["fetch", U.MIRROR_LATEST]]);
  } finally { h.cleanup(); }
});

test("check: mirror down / 404 / garbage / hanging past the timeout → GitHub is asked next; both down → no release, no crash", async () => {
  for (const [what, mirror] of [["connection error", "down"], ["404 (bucket empty)", 404], ["garbage", { nope: 1 }], ["hang", "hang"]]) {
    const k = keys();
    const h = build({ k, fetches: { [U.MIRROR_LATEST]: mirror, [GH_API]: ghJSON() } });
    try {
      const t0 = Date.now();
      const r = await h.up.check();
      assert.equal(r?.version, "9.9.9", what);
      assert.deepEqual(h.net.seen.map((x) => x[1]), [U.MIRROR_LATEST, GH_API], what);
      assert.ok(Date.now() - t0 < 2000, `${what}: the timeout cut the wait`);
    } finally { h.cleanup(); }
  }
  const h = build({ k: keys(), fetches: { [U.MIRROR_LATEST]: "down", [GH_API]: "down" } });
  try { assert.equal(await h.up.check(), null); assert.equal(h.up.phase, "idle"); } finally { h.cleanup(); }
});

test("check: a mirror that says 'not newer than me' is NOT final (it may be stale): GitHub is asked too and the higher version wins", async () => {
  // stale mirror (still 9.0.0 = what I run), GitHub has 9.9.9
  const h = build({ k: keys(), fetches: { [U.MIRROR_LATEST]: mirrorJSON("9.0.0"), [GH_API]: ghJSON("9.9.9") } });
  try {
    const r = await h.up.check();
    assert.equal(r?.version, "9.9.9", "the update is not frozen by a stale mirror");
    assert.deepEqual(h.net.seen.map((x) => x[1]), [U.MIRROR_LATEST, GH_API]);
    assert.notEqual(r.fromMirror, true, "learned from GitHub (downloads still try the mirror first, then fall back)");
  } finally { h.cleanup(); }
  // mirror up to date and GitHub agrees → nothing; GitHub down → still nothing, no crash
  const same = build({ k: keys(), fetches: { [U.MIRROR_LATEST]: mirrorJSON("9.0.0"), [GH_API]: ghJSON("9.0.0") } });
  try { assert.equal(await same.up.check(), null); assert.equal(same.up.phase, "idle"); } finally { same.cleanup(); }
  const down = build({ k: keys(), fetches: { [U.MIRROR_LATEST]: mirrorJSON("9.0.0"), [GH_API]: "down" } });
  try { assert.equal(await down.up.check(), null); assert.equal(down.net.seen.length, 2); } finally { down.cleanup(); }
  // a newer mirror answer is final: GitHub is not asked
  const fresh = build({ k: keys(), fetches: { [U.MIRROR_LATEST]: mirrorJSON("9.9.9") } });
  try { assert.equal((await fresh.up.check()).version, "9.9.9"); assert.equal(fresh.net.seen.length, 1); } finally { fresh.cleanup(); }
  // --update-feed bypasses the mirror entirely
  const f = build({ k: keys(), feedOverride: "http://127.0.0.1:1/latest", fetches: { "http://127.0.0.1:1/latest": ghJSON() } });
  try { await f.up.check(); assert.deepEqual(f.net.seen.map((x) => x[1]), ["http://127.0.0.1:1/latest"]); } finally { f.cleanup(); }
});

test("check: stale mirror (lacks the new version) + GitHub newer → the download tries the mirror (404), then GitHub", async () => {
  const k = keys(), data = Buffer.from("MZ gh ".repeat(200));
  const h = build({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON("9.0.0"), [GH_API]: ghJSON("9.9.9") },
    files: { [`${M}/v9.9.9/${NAME}.sig`]: 404, [`${M}/v9.9.9/${NAME}`]: 404, [`${G}/${NAME}.sig`]: Buffer.from(k.sign(data)), [`${G}/${NAME}`]: data } });
  return (async () => {
    try {
      await h.up.check(); await h.up.install(); await settle();
      assert.equal(h.calls.spawned.length, 1);
      assert.ok(gets(h.net).some((u) => u.startsWith(M)) && gets(h.net).at(-1) === `${G}/${NAME}`);
    } finally { h.cleanup(); }
  })();
});

async function runUpdate({ fetches, files, k }) {
  const h = build({ k, fetches, files });
  await h.up.check();
  await h.up.install();
  await settle();
  return h;
}

test("download: the mirror's installer + .sig are used first; GitHub is never touched when they verify", async () => {
  const k = keys(), data = Buffer.from("MZ mirror installer ".repeat(100));
  const h = await runUpdate({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON() }, files: { [`${M}/v9.9.9/${NAME}.sig`]: Buffer.from(k.sign(data)), [`${M}/v9.9.9/${NAME}`]: data } });
  try {
    assert.deepEqual(gets(h.net), [`${M}/v9.9.9/${NAME}.sig`, `${M}/v9.9.9/${NAME}`]);
    assert.equal(h.calls.spawned.length, 1, "installer started");
    assert.equal(h.calls.quit, 1);
  } finally { h.cleanup(); }
});

test("download: mirror file missing (404) / unreachable / truncated → the same file from GitHub, signature checked there", async () => {
  for (const [what, mirrorFiles] of [["404", { [`${M}/v9.9.9/${NAME}.sig`]: 404, [`${M}/v9.9.9/${NAME}`]: 404 }], ["unreachable", {}],
    ["sig ok, file 404", { [`${M}/v9.9.9/${NAME}.sig`]: Buffer.from("x"), [`${M}/v9.9.9/${NAME}`]: 404 }]]) {
    const k = keys(), data = Buffer.from("MZ github installer ".repeat(100));
    const h = await runUpdate({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON() },
      files: { ...mirrorFiles, [`${G}/${NAME}.sig`]: Buffer.from(k.sign(data)), [`${G}/${NAME}`]: data } });
    try {
      const g = gets(h.net);
      assert.equal(g.at(-2), `${G}/${NAME}.sig`, what);
      assert.equal(g.at(-1), `${G}/${NAME}`, what);
      assert.ok(g.slice(0, -2).every((u) => u.startsWith(M)), `${what}: mirror tried first`);
      assert.equal(h.calls.spawned.length, 1, `${what}: installed from GitHub`);
    } finally { h.cleanup(); }
  }
});

test("download: a mirror file whose signature does NOT verify is thrown away; GitHub's verified copy is used", async () => {
  const k = keys(), good = Buffer.from("MZ the real installer ".repeat(100)), evil = Buffer.from("MZ tampered ".repeat(100));
  const h = await runUpdate({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON() },
    files: { [`${M}/v9.9.9/${NAME}.sig`]: Buffer.from(k.sign(good)), [`${M}/v9.9.9/${NAME}`]: evil, [`${G}/${NAME}.sig`]: Buffer.from(k.sign(good)), [`${G}/${NAME}`]: good } });
  try {
    assert.equal(h.calls.spawned.length, 1);
    assert.deepEqual(nodeFs.readFileSync(h.calls.spawned[0].file), good, "the bytes that verified, not the mirror's");
  } finally { h.cleanup(); }
});

test("download: unsigned / badly signed on EVERY source → nothing is run, the user is told, GitHub page offered", async () => {
  const k = keys(), data = Buffer.from("MZ x ".repeat(100)), other = keys();
  const h = await runUpdate({ k, fetches: { [U.MIRROR_LATEST]: mirrorJSON() },
    files: { [`${M}/v9.9.9/${NAME}.sig`]: Buffer.from(other.sign(data)), [`${M}/v9.9.9/${NAME}`]: data, [`${G}/${NAME}.sig`]: 404, [`${G}/${NAME}`]: data } });
  try {
    assert.equal(h.calls.spawned.length, 0);
    assert.equal(h.calls.quit, 0);
    assert.match(h.calls.dialogs.at(-1).message, /没能自动更新/);
    assert.equal(h.up.phase, "available");
  } finally { h.cleanup(); }
});

test("download: a version learned from GitHub (mirror was down for the check) still tries the mirror first for the files", async () => {
  const k = keys(), data = Buffer.from("MZ from the mirror ".repeat(100));
  const h = await runUpdate({ k, fetches: { [U.MIRROR_LATEST]: "down", [GH_API]: ghJSON() },
    files: { [`${M}/v9.9.9/${NAME}.sig`]: Buffer.from(k.sign(data)), [`${M}/v9.9.9/${NAME}`]: data } });
  try {
    assert.deepEqual(gets(h.net), [`${M}/v9.9.9/${NAME}.sig`, `${M}/v9.9.9/${NAME}`]);
    assert.equal(h.calls.spawned.length, 1);
  } finally { h.cleanup(); }
});

test("download: a --update-feed test source never uses the mirror or GitHub URLs for files", () => {
  const rel = { version: "9.9.9", assets: { [NAME]: "http://127.0.0.1:9/a.exe", [`${NAME}.sig`]: "http://127.0.0.1:9/a.exe.sig" } };
  const names = U.assetNames("win32", "x64");
  assert.deepEqual(U.downloadSources(rel, names, { mirror: false }), [{ file: "http://127.0.0.1:9/a.exe", sig: "http://127.0.0.1:9/a.exe.sig", mirror: false }]);
  const real = U.downloadSources({ version: "9.9.9", fromMirror: true, assets: { [NAME]: 1 } }, names);
  assert.deepEqual(real.map((s) => [s.mirror, s.file.split("/")[2]]), [[true, "app.richzlulupet.com"], [false, "github.com"]]);
});

test("check: a GitHub that never answers is given up after the timeout (15 s in production), also behind a stale mirror", async () => {
  for (const fetches of [{ [U.MIRROR_LATEST]: "down", [GH_API]: "hang" }, { [U.MIRROR_LATEST]: mirrorJSON("9.0.0"), [GH_API]: "hang" }]) {
    const h = build({ k: keys(), fetches });
    try {
      const t0 = Date.now();
      assert.equal(await h.up.check(), null);
      assert.ok(Date.now() - t0 < 2000, "did not hang");
      assert.equal(h.up.phase, "idle");
    } finally { h.cleanup(); }
  }
});
