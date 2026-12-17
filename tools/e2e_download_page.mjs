#!/usr/bin/env node
// The download page (web/download.html) in a real headless browser, at phone and desktop widths, for every system the
// page tells apart, with the mirror bucket EMPTY (latest.json 404 → buttons point at the release page + a "may be slow"
// note) and with a FAKE latest.json (buttons point at /dl/v<ver>/<file>, sizes and version shown). Also: no horizontal
// scroll on a phone, no page errors, no request outside the page's own origin, the big button is the detected system's
// and the other systems are collapsed. Screenshots go to design/download-page/ (untracked).
//
//   node tools/e2e_download_page.mjs [--no-shots]
//
// Needs Playwright (playwright-core from the npx cache, or PW=<dir>), a Chromium headless shell (SHELL_BIN=<path>) and
// esbuild (as scripts/lib/web_bundle.mjs). Serves the BUNDLED site on 127.0.0.1:LULU_E2E_PORT_BASE+9 (default 18840).
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, normalize, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWebDir } from "./web_build_dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.LULU_E2E_PORT_BASE ?? 18831) + 9;
const SHOTS = process.argv.includes("--no-shots") ? null : join(ROOT, "design/download-page");
const results = [];
const ok = (cond, name, detail = "") => { results.push(!!cond); console.log(cond ? "PASS" : "FAIL", name, cond ? "" : detail); return !!cond; };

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
  for (const d of (existsSync(base) ? readdirSync(base) : []).filter((x) => x.startsWith("chromium_headless_shell-")).sort().reverse()) {
    for (const sub of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"]) {
      const p = join(base, d, sub, "chrome-headless-shell");
      if (existsSync(p)) return p;
    }
  }
  throw new Error("chrome-headless-shell not found: set SHELL_BIN");
}

const FAKE = { version: "0.34.0", date: "2026-12-15", items: ["x"], assets: Object.fromEntries([
  ["LuluPet.zip", 236978176], ["LuluPet-Windows-Setup-x64.exe", 98000000], ["LuluPet-Windows-Setup-arm64.exe", 99000000],
  ["LuluPet-Linux-x64.deb", 90000000], ["LuluPet-Linux-x64.rpm", 90000000], ["LuluPet-Linux-x64.AppImage", 100000000],
  ["LuluPet-Linux-arm64.deb", 88000000], ["LuluPet-Linux-arm64.rpm", 88000000], ["LuluPet-Linux-arm64.AppImage", 98000000],
  ["LuluPet-Android.apk", 45000000]].map(([n, size]) => [n, { size, sha256: "0".repeat(64) }])) };
const UAS = {
  win: ["Windows 10 / 11", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", "下载 Windows 版", "LuluPet-Windows-Setup-x64.exe"],
  mac: ["Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", "下载 Mac 版", "LuluPet.zip"],
  linux: ["Linux", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", "下载 .deb", "LuluPet-Linux-x64.deb"],
  android: ["安卓", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36", "下载安卓版", "LuluPet-Android.apk"],
  ios: ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "打开网页版", null],
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };

const work = mkdtempSync(join(tmpdir(), "lulu-dlpage-"));
let server = null, browser = null, latest = null;
const serve = (root) => new Promise((resolve) => {
  server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/dl/latest.json") {
      if (!latest) { res.writeHead(404, { "Cache-Control": "no-store" }).end("not found"); return; }
      res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" }).end(JSON.stringify(latest)); return;
    }
    const rel = path === "/download" ? "/download.html" : path;
    const file = normalize(join(root, rel.endsWith("/") ? rel + "index.html" : rel));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  server.listen(PORT, "127.0.0.1", resolve);
});

async function visit(browser, { key, ua, width, height, mode }) {
  const ctx = await browser.newContext({ userAgent: ua, viewport: { width, height }, locale: "zh-CN", deviceScaleFactor: width < 600 ? 2 : 1, hasTouch: key === "android" || key === "ios", isMobile: key === "android" || key === "ios" });
  const page = await ctx.newPage();
  const errors = [], foreign = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(m.text()); });
  page.on("request", (r) => { if (!r.url().startsWith(`http://127.0.0.1:${PORT}/`) && !r.url().startsWith("data:")) foreign.push(r.url()); });
  await page.goto(`http://127.0.0.1:${PORT}/download`);
  await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 15_000 });
  return { page, ctx, errors, foreign };
}

async function main() {
  const root = await buildWebDir(join(work, "site"), { version: "0.34.0" });
  await serve(root);
  const { chromium } = await import(join(findPlaywright(), "index.mjs"));
  browser = await chromium.launch({ executablePath: findShell(), headless: true });
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  for (const mode of ["empty", "mirror"]) {
    latest = mode === "mirror" ? FAKE : null;
    for (const [key, [label, ua, btnText, file]] of Object.entries(UAS)) {
      for (const [wname, width, height] of [["mobile", 390, 844], ["desktop", 1280, 900]]) {
        const { page, ctx, errors, foreign } = await visit(browser, { key, ua, width, height, mode });
        const tag = `${mode}/${key}/${wname}`;
        const big = page.locator("#main-slot .btn.big").first();
        const bigText = (await big.innerText()).replace(/\s+/g, " ");
        ok(bigText.includes(btnText), `${tag}: the big button is the detected system's (${btnText})`, bigText);
        const href = await big.getAttribute("href");
        if (file) {
          ok(mode === "mirror" ? href === `/dl/v0.34.0/${file}` : href === `https://github.com/richardzhuang0412/LuluConnect/releases/latest/download/${file}`, `${tag}: button href`, href);
        } else ok(href === "./", `${tag}: iPhone gets the web app link`, href);
        ok(await page.locator("#main-slot .plat").count() === 1, `${tag}: exactly one platform in the big slot`);
        const others = await page.locator("details.plat-box").count();
        const openOthers = await page.locator("details.plat-box[open]").count();
        ok(others === 4 && openOthers === 0 && !(await page.locator("details.others").evaluate((d) => d.open)), `${tag}: the other 4 systems are collapsed`, `${others}/${openOthers}`);
        const note = await page.locator("#note").isVisible();
        ok(note === (mode === "empty"), `${tag}: the "may be slow" note ${mode === "empty" ? "shows" : "is hidden"} `);
        if (mode === "mirror" && key !== "ios") ok((await big.innerText()).includes("MB"), `${tag}: size shown`);
        ok((await page.locator("#ver-line").innerText()).includes(mode === "mirror" ? "v0.34.0" : "免费"), `${tag}: version line`);
        if (key !== "ios") ok(await page.locator("#main-slot .step").count() === 3, `${tag}: 3 guide steps under the button`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        ok(overflow <= 0, `${tag}: no horizontal scroll`, String(overflow));
        ok(errors.length === 0, `${tag}: no page errors`, errors.join(" | "));
        ok(foreign.length === 0, `${tag}: no request outside our origin`, foreign.join(" "));
        const visibleText = await page.evaluate(() => document.body.innerText);
        ok(!/github/i.test(visibleText), `${tag}: no GitHub in the visible text`);
        if (SHOTS && (key === "win" || key === "mac" || wname === "mobile")) {
          await page.screenshot({ path: join(SHOTS, `${mode}-${key}-${wname}.png`), fullPage: true });
        }
        // expanding one other system shows its guide and its own button
        if (key === "win" && wname === "mobile") {
          await page.locator("details.others > summary").click();
          await page.locator("details.plat-box > summary", { hasText: "Mac" }).click();
          ok(await page.locator("details.plat-box[open] .step").count() === 3, `${tag}: an expanded system shows its 3 steps`);
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `${mode}-win-mobile-expanded-mac.png`), fullPage: true });
          // ARM toggle
          await page.locator("#main-slot [data-arch-set=arm64]").click();
          ok((await page.locator("#main-slot .btn.big").getAttribute("href")).includes("arm64"), `${tag}: choosing ARM switches the Windows download`);
        }
        await ctx.close();
      }
    }
  }
  // the Mac wording follows latest.json.macArchs: Intel only when x86_64 is listed (missing manifest / field = Apple silicon only)
  for (const [name, lj, intel] of [["no latest.json", null, false], ["no macArchs", FAKE, false], ["arm64 only", { ...FAKE, macArchs: ["arm64"] }, false], ["universal", { ...FAKE, macArchs: ["arm64", "x86_64"] }, true]]) {
    latest = lj;
    const v = await visit(browser, { key: "mac", ua: UAS.mac[1], width: 1280, height: 900, mode: "mac-archs" });
    const t = await v.page.locator("#main-slot .plat").innerText();
    ok(t.includes("Intel 的 Mac 暂时没有安装包") === !intel && t.includes("Intel 的 Mac 暂时没有安装包") !== t.includes("和 Intel 的 Mac"), `mac wording (${name}): ${intel ? "Intel supported" : "Apple silicon only"}`, t.slice(0, 200));
    await v.ctx.close();
  }
  // unknown systems: every platform is listed, nothing collapsed
  latest = FAKE;
  const { page, ctx } = await visit(browser, { key: "other", ua: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0.0.0", width: 390, height: 844, mode: "mirror" });
  ok(await page.locator("#plats > .plat").count() === 5 && await page.locator("#main-slot .plat").count() === 0, "unknown system: all five systems listed");
  await ctx.close();
}

let failed = false;
try { await main(); } catch (e) { console.error(e); failed = true; }
finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
  rmSync(work, { recursive: true, force: true });
}
const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(failed || bad ? 1 : 0);
