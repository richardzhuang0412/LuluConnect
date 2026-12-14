#!/usr/bin/env node
// How fast the web app opens over a slow, far link (mainland China → Cloudflare: no China PoPs, ~300 ms round trips):
// the deployed form before bundling (web_stage only: ~140 ES modules) vs after (web_stage + scripts/lib/web_bundle.mjs).
//
//   node tools/measure_web_load.mjs [--latency 300] [--kbps 1500] [--dir DIR ...]
//
// Each site is served over HTTP/2 + TLS (self-signed, like Cloudflare's h2) with the deploy's caching rules
// (scripts/lib/web_build.sh: build/ and assets/ — except assets/manifest.json — `immutable`, everything else
// `no-cache` with an ETag → 304), gzip for text. The link is modelled in the server so that it applies to the page and
// to its service worker alike: every response waits `latency` ms before its headers, and all bodies share one
// `kbps` pipe. A fresh browser profile opens index.html (first visit: until the setup screen or the pet stage shows,
// then until the network is quiet — service worker pre-cache, sprites); the browser is closed, reopened on the same
// profile and opens it again (repeat visit). Requests / bytes are what reached the server.
//
// Needs Playwright (playwright-core from the npx cache, or PW=<dir>) and a Chromium headless shell (SHELL_BIN=<path>),
// as tools/e2e_multi_pair.mjs; esbuild as scripts/lib/web_bundle.mjs. Nothing leaves 127.0.0.1; temp dirs are removed.
import http2 from "node:http2";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, normalize, extname, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { buildWebDir } from "./web_build_dir.mjs";

const arg = (name, def) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : def);
const LATENCY = Number(arg("--latency", 300));
const KBPS = Number(arg("--kbps", 1500));
const DIRS = process.argv.flatMap((a, i) => (a === "--dir" ? [process.argv[i + 1]] : []));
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

const work = mkdtempSync(join(tmpdir(), "lulu-measure-"));
const cleanup = () => rmSync(work, { recursive: true, force: true });
process.on("SIGINT", () => { cleanup(); process.exit(1); });

// ---------------------------------------------------------------- the site server (h2, deploy headers, slow link)
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", join(work, "key.pem"), "-out", join(work, "cert.pem")], { stdio: "ignore" });
// Chrome trusts this one key (--ignore-certificate-errors-spki-list): with a plain certificate error it would keep
// nothing in its HTTP cache, and repeat visits would look worse than they are.
const SPKI = execFileSync("bash", ["-c", 'openssl x509 -in "$1" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64', "_", join(work, "cert.pem")]).toString().trim();

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };
const TEXT = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"]);
const cacheControl = (path) => (/^\/(build|assets)\//.test(path) && path !== "/assets/manifest.json" ? "public, max-age=31536000, immutable" : "no-cache");

/** One shared pipe: a body may start once the pipe is free; it occupies it for bytes / rate. */
function makeLink() {
  let freeAt = 0;
  return (bytes) => { const now = Date.now(); const start = Math.max(now, freeAt); freeAt = start + (bytes * 8) / KBPS; return freeAt - now; };
}

async function serve(dir) {
  const link = makeLink();
  const log = [];
  const files = new Map();   // path → {body, gz, etag, type}
  const load = (file) => {
    if (!files.has(file)) {
      const body = readFileSync(file), ext = extname(file);
      files.set(file, { body, gz: TEXT.has(ext) ? gzipSync(body, { level: 9 }) : null, etag: `"${createHash("sha1").update(body).digest("hex").slice(0, 16)}"`, type: TYPES[ext] ?? "application/octet-stream" });
    }
    return files.get(file);
  };
  const server = http2.createSecureServer({ key: readFileSync(join(work, "key.pem")), cert: readFileSync(join(work, "cert.pem")) });
  server.on("stream", async (stream, h) => {
    const path = decodeURIComponent(new URL(h[":path"], "https://x").pathname);
    let file = normalize(join(dir, path.endsWith("/") ? path + "index.html" : path));
    await sleep(LATENCY);   // one round trip before the first byte
    if (stream.destroyed) return;
    if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) {
      log.push({ path, status: 404, bytes: 0 }); stream.respond({ ":status": 404 }); stream.end(); return;
    }
    const f = load(file);
    const headers = { "content-type": f.type, "cache-control": cacheControl(path), etag: f.etag };
    if (h["if-none-match"] === f.etag) {
      log.push({ path, status: 304, bytes: 0 }); stream.respond({ ":status": 304, ...headers }); stream.end(); return;
    }
    const gz = f.gz && /\bgzip\b/.test(h["accept-encoding"] ?? "");
    const body = gz ? f.gz : f.body;
    log.push({ path, status: 200, bytes: body.length });
    await sleep(link(body.length));
    if (stream.destroyed) return;
    stream.respond({ ":status": 200, ...headers, ...(gz ? { "content-encoding": "gzip" } : {}), "content-length": body.length });
    stream.end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `https://localhost:${server.address().port}/`, log, close: () => new Promise((r) => server.close(r)) };
}

// ---------------------------------------------------------------- the browser
const { chromium } = await import(join(findPlaywright(), "index.mjs"));
const SHELL_BIN = findShell();
const shown = () => {
  const setup = document.getElementById("setup-view"), main = document.getElementById("main-view");
  return (setup && !setup.hidden && setup.childElementCount > 0) || (main && !main.hidden);
};

async function visit(profile, site) {
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: SHELL_BIN, headless: true,
    args: ["--mute-audio", `--ignore-certificate-errors-spki-list=${SPKI}`], viewport: { width: 900, height: 800 }, locale: "zh-CN" });
  const errors = [];
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const from = site.log.length;
  const t0 = Date.now();
  await page.goto(site.url, { waitUntil: "commit" });
  await page.waitForFunction(shown, null, { timeout: 120_000, polling: 50 });
  const tti = Date.now() - t0;
  const atTTI = site.log.slice(from);
  // quiet: no new request for 3 s (service worker install / pre-cache, sprites)
  for (let n = site.log.length, quiet = 0; quiet < 3000; ) { await sleep(250); if (site.log.length === n) quiet += 250; else { n = site.log.length; quiet = 0; } }
  const settled = site.log.slice(from);
  const sw = await page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration())?.active).catch(() => false);
  await ctx.close();
  return { tti, atTTI, settled, sw, errors };
}

const sum = (l) => ({ requests: l.length, jsCss: l.filter((r) => /\.(js|css)$/.test(r.path)).length,
  kb: Math.round(l.reduce((a, r) => a + r.bytes, 0) / 1024), revalidated: l.filter((r) => r.status === 304).length });

async function measure(label, dir) {
  const site = await serve(dir);
  const profile = mkdtempSync(join(work, "profile-"));
  try {
    const first = await visit(profile, site);
    const repeat = await visit(profile, site);
    const row = (name, v) => {
      const a = sum(v.atTTI), s = sum(v.settled);
      console.log(`${label.padEnd(7)} ${name.padEnd(7)} interactive ${String((v.tti / 1000).toFixed(1)).padStart(5)} s · ` +
        `until then ${a.requests} req (${a.jsCss} js/css, ${a.revalidated} × 304) ${a.kb} KB · settled ${s.requests} req ${s.kb} KB` +
        `${v.sw ? " · sw active" : ""}${v.errors.length ? ` · page errors: ${v.errors.join(" | ").slice(0, 300)}` : ""}`);
    };
    row("first", first);
    row("repeat", repeat);
    if (process.env.VERBOSE) for (const r of repeat.settled) console.log("   ", r.status, r.path, r.bytes);
    return { first, repeat };
  } finally {
    await site.close();
  }
}

try {
  console.log(`link: ${LATENCY} ms per request, ${KBPS} kbit/s shared, HTTP/2, gzip`);
  if (DIRS.length) {
    for (const d of DIRS) await measure(d.split(sep).filter(Boolean).pop(), normalize(d));
  } else {
    await measure("before", await buildWebDir(join(work, "before"), { bundle: false, version: "0.0.0" }));
    await measure("after", await buildWebDir(join(work, "after"), { bundle: true, version: "0.0.0" }));
  }
} finally {
  cleanup();
}
