#!/usr/bin/env node
// A deploy under an open tab (the bundled web, scripts/lib/web_bundle.mjs + web/sw.js + web/js/boot.js):
//   1 build A is served; a tab opens it (setup screen), its service worker pre-caches A's build/ files
//   2 build B replaces A on the server (A's files are gone: 404), the tab's service worker updates to B's
//   3 the old tab still gets A's style sheets (app / pip / lounge / world: the 桌宠 panel and PiP windows load them by
//     A's names), A's tick worker runs, all from the cache; nothing of A reached the server after the swap
//   4 a reload of that tab shows B (index.html names B's bundle) and still works
//   5 a page whose HTML names a bundle the server no longer has (no service worker: an old copy) reloads itself once
//     (js/boot.js) and comes up on B; an HTML that keeps failing reloads only once
//
//   node tools/e2e_web_deploy.mjs
//
// Needs Playwright (playwright-core from the npx cache, or PW=<dir>), a Chromium headless shell (SHELL_BIN=<path>) and
// esbuild (as scripts/lib/web_bundle.mjs). Serves on 127.0.0.1 (a secure context for the service worker) with the
// deploy's caching rules; LULU_E2E_PORT_BASE + 8 is the port (default 18839). Temp dirs and the browser are removed.
import http from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, normalize, extname, sep } from "node:path";
import { buildWebDir } from "./web_build_dir.mjs";
import { bundle } from "../scripts/lib/web_bundle.mjs";

const PORT = Number(process.env.LULU_E2E_PORT_BASE ?? 18831) + 8;
if (PORT === 18765) throw new Error("port 18765 is reserved");
const results = [];
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${a.join(" ")}`);
const ok = (cond, name, detail = "") => { results.push({ ok: !!cond, name }); log(cond ? "PASS" : "FAIL", name, cond ? "" : detail); return !!cond; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findPlaywright() {
  if (process.env.PW) return process.env.PW;
  const base = join(homedir(), ".npm/_npx");
  for (const d of existsSync(base) ? readdirSync(base) : []) {
    const p = join(base, d, "node_modules/playwright-core");
    if (existsSync(join(p, "index.mjs"))) return p;
  }
  throw new Error("playwright-core not found: set PW=<dir of playwright-core>");
}
function findShell() {
  if (process.env.SHELL_BIN) return process.env.SHELL_BIN;
  const base = join(homedir(), "Library/Caches/ms-playwright");
  const dirs = (existsSync(base) ? readdirSync(base) : []).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse();
  for (const d of dirs) {
    const p = join(base, d, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
    if (existsSync(p)) return p;
  }
  throw new Error("chrome-headless-shell not found: set SHELL_BIN");
}

const work = mkdtempSync(join(tmpdir(), "lulu-xdeploy-"));
let browser = null, server = null;

/** Two builds whose every hashed name differs (B = A's sources with a comment / a harmless statement appended). */
async function builds() {
  const a = await buildWebDir(join(work, "A"), { version: "0.0.1" });
  const b = await buildWebDir(join(work, "B"), { bundle: false, version: "0.0.2" });
  for (const f of ["js/app.js", "js/help-page.js", "js/download-page.js", "js/net/tick-worker.js", "js/ui/world/world.css", ...readdirSync(join(b, "css")).map((c) => "css/" + c)]) {
    appendFileSync(join(b, f), f.endsWith(".css") ? "\n/* build B */\n" : "\nglobalThis.__luluBuildB = 1;\n");
  }
  await bundle(b);
  return { a, b, filesA: readdirSync(join(a, "build")), filesB: readdirSync(join(b, "build")) };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".webp": "image/webp", ".webmanifest": "application/manifest+json" };
let root = null;           // the directory being served ("the deploy")
let staleIndex = null;     // { html, times }: serve this index.html instead, `times` more times
const hits = [];
function startServer() {
  server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    hits.push(path);
    if (staleIndex?.times > 0 && (path === "/" || path === "/index.html")) {
      staleIndex.times--;
      res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache" }).end(staleIndex.html);
      return;
    }
    const file = normalize(join(root, path.endsWith("/") ? path + "index.html" : path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    const body = readFileSync(file);
    const etag = `"${createHash("sha1").update(body).digest("hex").slice(0, 16)}"`;
    const cc = /^\/(build|assets)\//.test(path) && path !== "/assets/manifest.json" ? "public, max-age=31536000, immutable" : "no-cache";
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, { ETag: etag, "Cache-Control": cc }).end(); return; }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": cc, ETag: etag }).end(body);
  });
  return new Promise((r) => server.listen(PORT, "127.0.0.1", r));
}
const URL0 = `http://127.0.0.1:${PORT}/`;
const shown = () => { const s = document.getElementById("setup-view"); return !!(s && !s.hidden && s.childElementCount > 0); };

async function main() {
  const { a, b, filesA, filesB } = await builds();
  const shared = filesA.filter((f) => filesB.includes(f) && !f.endsWith(".png"));
  ok(!shared.length, "0. A and B share no hashed JS / CSS name", JSON.stringify(shared));
  const pick = (files, re) => files.find((f) => re.test(f));
  root = a;
  await startServer();
  const { chromium } = await import(join(findPlaywright(), "index.mjs"));
  browser = await chromium.launch({ executablePath: findShell(), headless: true, args: ["--mute-audio"] });
  const errors = [];

  // ---- 1. A, with its service worker
  const ctx = await browser.newContext({ locale: "zh-CN" });
  const tab = await ctx.newPage();
  tab.on("pageerror", (e) => errors.push(String(e)));
  await tab.goto(URL0);
  ok(await tab.waitForFunction(shown, null, { timeout: 20_000 }).then(() => true, () => false), "1. A: the setup screen shows");
  await tab.evaluate(() => navigator.serviceWorker.ready).catch(() => {});   // installed + activated (pre-cache done)
  ok(await tab.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20_000 }).then(() => true, () => false),
    "1. A: the service worker controls the tab");
  const cachedA = await tab.evaluate(async () => (await (await caches.open("lulupet-build")).keys()).map((r) => r.url.split("/").pop()));
  ok(filesA.every((f) => cachedA.includes(f)), "1. A: every build/ file is pre-cached", JSON.stringify(cachedA));

  // ---- 2. deploy B under the open tab
  root = b;
  const before = hits.length;
  await tab.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  // B's worker is active once the generations record names B's files (written on activate)
  const swB = await (async () => {
    for (let i = 0; i < 80; i++) {
      const gens = await tab.evaluate(async () => {
        const r = await (await caches.open("lulupet-build")).match(new URL("build/.generations", location.href).href);
        return r ? r.json() : null;
      }).catch(() => null);
      if (gens?.[0]?.join() === filesB.join()) return true;
      await sleep(250);
    }
    return false;
  })();
  const cachedB = await tab.evaluate(async () => (await (await caches.open("lulupet-build")).keys()).map((r) => r.url.split("/").pop()));
  ok(swB && filesB.every((f) => cachedB.includes(f)), "2. B's service worker is active and pre-cached B", JSON.stringify(cachedB));
  ok(filesA.every((f) => cachedB.includes(f)), "2. A's files are kept (the previous build)");

  // ---- 3. the old tab loads A's style sheets and worker by A's names
  const sheets = ["app", "pip", "lounge", "world"].map((n) => "build/" + pick(filesA, new RegExp(`^${n}\\.[0-9a-f]{10}\\.css$`)));
  const loaded = await tab.evaluate(async (hrefs) => Promise.all(hrefs.map((href) => new Promise((done) => {
    const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
    l.onload = () => done(l.sheet?.cssRules.length ?? 0);
    l.onerror = () => done(-1);
    document.head.append(l);
  }))), sheets);
  ok(loaded.every((n) => n > 0), "3. the old tab still loads A's app / pip / lounge / world css", JSON.stringify({ sheets, loaded }));
  const ticked = await tab.evaluate((src) => new Promise((done) => {
    const w = new Worker(src);
    w.onmessage = () => { w.terminate(); done(true); };
    w.onerror = () => done(false);
    w.postMessage({ cmd: "start", ms: 100 });
    setTimeout(() => done(false), 5000);
  }), "build/" + pick(filesA, /^tick-worker\./));
  ok(ticked, "3. A's tick worker still starts");
  const aHits = hits.slice(before).filter((p) => filesA.some((f) => p === "/build/" + f && !filesB.includes(f)));
  ok(aHits.length === 0, "3. none of A's files was asked of the server after the swap", JSON.stringify(aHits));

  // ---- 4. reload → B
  await tab.reload();
  ok(await tab.waitForFunction(shown, null, { timeout: 20_000 }).then(() => true, () => false), "4. reloaded: the setup screen shows");
  const src = await tab.evaluate(() => document.querySelector('script[type="module"]').getAttribute("src"));
  ok(src === "build/" + pick(filesB, /^app\..*\.js$/), "4. reloaded: B's bundle", src);
  await ctx.close();

  // ---- 5. stale HTML naming a missing bundle (no service worker) → one reload onto B
  const staleHTML = readFileSync(join(a, "index.html"), "utf8");
  const ctx2 = await browser.newContext({ locale: "zh-CN", serviceWorkers: "block" });
  const p2 = await ctx2.newPage();
  let navs = 0;
  p2.on("framenavigated", (f) => { if (f === p2.mainFrame()) navs++; });
  staleIndex = { html: staleHTML, times: 1 };
  await p2.goto(URL0);
  ok(await p2.waitForFunction(shown, null, { timeout: 20_000 }).then(() => true, () => false), "5. stale HTML: reloaded itself and shows the setup screen");
  ok(navs === 2, "5. exactly one reload", String(navs));
  // keeps failing → only one reload, then it stays (no loop)
  const p3 = await ctx2.newPage();
  let navs3 = 0;
  p3.on("framenavigated", (f) => { if (f === p3.mainFrame()) navs3++; });
  staleIndex = { html: staleHTML, times: 10 };
  await p3.goto(URL0);
  await sleep(4000);
  ok(navs3 <= 2 && staleIndex.times >= 8, "5. an HTML that keeps failing reloads at most once", JSON.stringify({ navs3, left: staleIndex.times }));
  staleIndex = null;
  await ctx2.close();
  ok(errors.filter((e) => !/Failed to fetch/.test(e)).length === 0, "6. no page errors", errors.join(" | "));
}

try {
  await main();
} catch (e) {
  ok(false, "run", e.stack);
} finally {
  await browser?.close().catch(() => {});
  server?.close();
  rmSync(work, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
