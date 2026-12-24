#!/usr/bin/env node
// 叫 TA 升级 on the web (docs/upgrade-compat.md §45): a partner whose presence says an older Mac version gets one notice
// per TA version per pair, never again after a reload, and 📣 叫 TA 升级 sends the Mac's ping (a text + `upgradeTo`).
//
//   node tools/e2e_upgrade_nudge.mjs [--shots DIR]
//
// Pages (headless Chromium, `?dev=1`), each with its version.json routed (the repo's says 0.0.0-dev = unknown): 小A =
// the profile under test (0.32.0); 小B (pair 1, 0.25.0) and 小C (pair 2, 0.24.1) are web partners that publish their
// version in presence `app` (§45; sealed inside the relay's envelope), so they are the "old version" partners. Two
// hosted codes are generated here and never printed (redact()).
//   0 A reads B's `app` (0.25.0, a web device) and B reads A's (0.32.0): the version goes through the relay as is
//   1 A + B (one pair): B's notice appears once (header 噜妹, the line, 📣 / 知道啦); 知道啦 → lulupet.upgradeNoticedFor;
//     B's presence changes again → no second notice; after a reload → none
//   2 A: 待设置 → 「TA 的版本比你旧」 → 📣 叫 TA 升级 → B gets the Mac's text with upgradeTo = 0.32.0, once; the row is settled
//   3 A adds C (朋友): C's notice (噜噜, v0.24.1) → 📣 → C gets the ping, B nothing new; C's keys are C's own
//   4 after a reload: no notice for either pair
//   5 停用旧版本 (§47): the relay's /notice.json is stubbed at the page (the Node relay has no such route; the Worker's own is
//     tested in relay/test/cutoff.test.mjs): before the day, A's red strip says 「噜妹的噜噜版本太旧，M 月 D 日起…」 for B and
//     「噜噜的…」 for C (two pairs → their names) and each old TA gets one cutoff notice; with the switch on 「…已被停用，TA 更新后才能收到消息」;
//     my own version below the minimum → 「此版本已停用，请更新」; no notice (a relay without it) → no strip
//   6 no page errors; no console line contains either code
//
// Needs Playwright (playwright-core from the npx cache, or PW=<dir>) and a Chromium headless shell (SHELL_BIN=<path>).
// Relay only (relay/node/server.mjs --mode hosted, temp sqlite). LULU_E2E_PORT_BASE moves the ports (default 18851:
// relay = base, site = base + 4; never 18765). Processes, browsers and the temp dir are removed on exit.
import { spawn } from "node:child_process";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, normalize, extname, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const PORT_BASE = Number(process.env.LULU_E2E_PORT_BASE ?? 18851);
const PORTS = { relay: PORT_BASE, site: PORT_BASE + 4 };
if (Object.values(PORTS).includes(18765)) throw new Error("port 18765 is reserved");
const MINE = "0.32.0";
const PING_TEXT = `我升级到 v${MINE} 啦，你也更新一下吧～`;

const e2e = await import(pathToFileURL(join(ROOT, "web/js/core/e2e.js")).href);
const SECRETS = [];
const redact = (s) => { let out = String(s); for (const x of SECRETS) out = out.split(x).join("<code>"); return out; };

const results = [];
const t0 = Date.now();
const log = (...a) => console.log(redact(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${a.join(" ")}`));
const ok = (cond, name, detail = "") => { results.push({ ok: !!cond, name, detail: cond ? "" : redact(detail).slice(0, 600) }); log(cond ? "PASS" : "FAIL", name, cond ? "" : redact(detail)); return !!cond; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, { timeout = 20_000, step = 300 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await pred(); if (v) return v; } catch { /* not yet */ }
    await sleep(step);
  }
  return false;
}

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

// ---------------------------------------------------------------- processes and cleanup
const work = mkdtempSync(join(tmpdir(), "lulu-upn-"));
const procs = [];
let browser = null, site = null;
async function cleanup() {
  await browser?.close().catch(() => {});
  site?.close();
  for (const p of procs) { try { p.kill("SIGTERM"); } catch { /* gone */ } }
  await sleep(1000);
  for (const p of procs) { try { p.kill("SIGKILL"); } catch { /* gone */ } }
  rmSync(work, { recursive: true, force: true });
}
process.on("SIGINT", async () => { await cleanup(); process.exit(1); });

let baseURL;
async function startRelay() {
  procs.push(spawn("node", ["--disable-warning=ExperimentalWarning", join(ROOT, "relay/node/server.mjs"), "--port", String(PORTS.relay), "--host", "127.0.0.1", "--mode", "hosted", "--db", join(work, "relay.sqlite")], { stdio: "ignore" }));
  baseURL = `http://127.0.0.1:${PORTS.relay}`;
  if (!await waitFor(() => fetch(baseURL + "/").then(() => true, () => false), { timeout: 10_000 })) throw new Error("relay did not start");
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav" };
async function startSite() {
  site = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const base = join(ROOT, "web");
    const file = normalize(join(base, path === "/" ? "index.html" : path));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    readFile(file).then((b) => { res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }); res.end(b); }, () => res.writeHead(404).end());
  });
  await new Promise((r) => site.listen(PORTS.site, "127.0.0.1", r));
  site.url = `http://127.0.0.1:${PORTS.site}`;
}

// ---------------------------------------------------------------- pages
const pageErrors = [];
const consoleLines = [];
/** A page whose localStorage holds `seed`; `version`: version.json says this version (the page's own app version). */
async function openPage(name, seed, { version = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 760, height: 900 }, deviceScaleFactor: 1, locale: "zh-CN", serviceWorkers: "block" });
  await ctx.addInitScript(({ seed }) => {
    try {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    } catch { /* storage blocked */ }
  }, { seed: { "lulupet.devRelayURL": baseURL, "lulupet.layout": JSON.stringify("panel"), "lulupet.minimal": JSON.stringify({ on: false }), ...seed } });
  if (version) await ctx.route("**/version.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version }) }));
  const page = await ctx.newPage();
  page.who = name;
  page.on("pageerror", (e) => pageErrors.push(`${name}: ${e}`));
  page.on("console", (m) => {
    consoleLines.push(`${name}: ${m.text()}`);
    if (m.type() === "error" && !/Failed to load resource|WebSocket connection to .* failed/.test(m.text())) pageErrors.push(`${name}: ${m.text()}`);
  });
  page.on("dialog", (d) => d.accept());
  await page.goto(site.url + "/index.html?dev=1");
  await ready(page);
  return page;
}
async function ready(page) {
  await page.waitForSelector(".tabbar", { timeout: 20_000 });
  await page.waitForFunction(() => !!window.__lulu?.pairs, null, { timeout: 20_000 });
  await page.keyboard.press("Escape").catch(() => {});
  await page.evaluate(() => document.querySelector(".sheet .sheet-close")?.click());
}
/** Every message this one-pair page's channel hears, with `upgradeTo` when it carries one. */
async function collect(page) {
  await page.evaluate(() => {
    window.__got = [];
    window.__lulu.channel.addEventListener("message", (e) => { const m = e.detail?.msg; if (m) window.__got.push({ kind: m.kind, text: m.text ?? null, upgradeTo: m.extra?.upgradeTo ?? null }); });
  });
}
const got = (page) => page.evaluate(() => window.__got);
const pings = async (page) => (await got(page)).filter((m) => m.upgradeTo != null);
const shot = async (page, file) => { if (SHOTS) { await sleep(600); await page.screenshot({ path: join(SHOTS, `${file}.png`), mask: [page.locator("input#rcode, input#code, .mono")] }); log("shot", file); } };
const allOnline = (page) => waitFor(() => page.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });

/** Every upgrade notice the page has shown so far (a MutationObserver started before the pairs connect). */
async function watchNotices(page) {
  await page.evaluate(() => {
    window.__notices = [];
    let showing = "";   // the upgrade line on screen right now ("" = none): a re-render of the same bubble is not a new notice
    const scan = () => {
      const el = document.querySelector(".lw-bubble.show");
      const t = el?.querySelector(".lw-b-text")?.textContent ?? "";
      const now = el && t.includes("还在用 v") ? t : "";
      const fresh = now !== "" && now !== showing;
      showing = now;
      if (fresh) {
        window.__notices.push({ head: el.querySelector(".lw-b-head")?.textContent ?? "", text: t,
          buttons: [...el.querySelectorAll("button")].map((b) => b.textContent) });
      }
    };
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    scan();
  });
}
const notices = (page) => page.evaluate(() => window.__notices);
/** Presses a button of the showing upgrade notice whose text includes `t`. */
const pressNotice = (page, t, label) => page.evaluate(({ t, label }) => {
  const el = document.querySelector(".lw-bubble.show");
  if (!el || !el.textContent.includes(t)) return false;
  const b = [...el.querySelectorAll("button")].find((x) => x.textContent === label);
  b?.click();
  return !!b;
}, { t, label });
/** The partner page publishes its presence again (勿扰 on → off), so A hears `partner` twice more. */
async function nudgePresence(page) {
  await page.evaluate(() => { const d = window.__lulu.dnd; d.turnOn(d.durations[0].id); });
  await sleep(2500);
  await page.evaluate(() => window.__lulu.dnd.turnOff());
  await sleep(2500);
}
async function reloadWatching(page) {
  await page.reload();
  await ready(page);
  await watchNotices(page);
  await allOnline(page);
}
const ls = (page, k) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), k);

async function addPairViaUi(page, display, seat) {
  await page.click('[role=tab][data-tab="settings"]');
  await page.click('button:text-is("添加配对…")');
  await page.waitForSelector(".sheet-card #rcode");
  await page.fill(".sheet-card #rcode", display);
  await page.click('.sheet-card button:text-is("下一步：选座位")');
  await page.waitForSelector(`.sheet-card input[name="seat"][value="${seat}"]`, { timeout: 15_000 });
  await page.check(`.sheet-card input[name="seat"][value="${seat}"]`);
  await page.check('.sheet-card input[name="mode"][value="friend"]');
  await page.click('.sheet-card button:text-is("开始")');
}

// ---------------------------------------------------------------- the run
async function main() {
  const { chromium } = await import(join(findPlaywright(), "index.mjs"));
  const display1 = e2e.generateHostedCode(), display2 = e2e.generateHostedCode();
  const s1 = e2e.parseHostedCode(display1), s2 = e2e.parseHostedCode(display2);
  SECRETS.push(s1, display1, s2, display2);
  const code1 = e2e.storedHostedCode(s1), code2 = e2e.storedHostedCode(s2);
  const idC = (await e2e.derive(s2)).routingId;
  await startRelay();
  await startSite();
  browser = await chromium.launch({ executablePath: findShell(), headless: true, args: ["--mute-audio"] });

  const B = await openPage("小B", { "lulupet.config": JSON.stringify({ server: "hosted", pairCode: code1, seat: "lumei" }) }, { version: "0.25.0" });
  const C = await openPage("小C", { "lulupet.config": JSON.stringify({ server: "hosted", pairCode: code2, seat: "lulu" }) }, { version: "0.24.1" });
  await collect(B);
  await collect(C);

  // ---- 1. A + B: one notice, never again
  const A = await openPage("小A", { "lulupet.config": JSON.stringify({ server: "hosted", pairCode: code1, seat: "lulu" }) }, { version: MINE });
  await watchNotices(A);
  await allOnline(A);
  const seenB = await A.evaluate(() => { const p = window.__lulu.pairs.current().st.partner; return { app: p?.app ?? null, web: String(p?.device ?? "").startsWith("web-"), client: p?.client ?? null }; });
  ok(seenB.app === "0.25.0" && seenB.web && seenB.client === "web", "0. A reads B's presence app 0.25.0 (a web partner publishes its version, through the relay unchanged)", JSON.stringify(seenB));
  ok(await waitFor(() => B.evaluate(() => window.__lulu.channel.partnerPresence?.app === "0.32.0"), { timeout: 15_000 }), "0. B reads A's app 0.32.0");
  ok(await waitFor(async () => (await notices(A)).length >= 1, { timeout: 20_000 }), "1. A: a notice for B's old version appears");
  let n = await notices(A);
  ok(n.length === 1 && n[0].head.includes("噜妹") && n[0].text === "噜妹还在用 v0.25.0，叫 TA 升级一下吧～"
    && JSON.stringify(n[0].buttons) === JSON.stringify(["📣 叫 TA 升级", "知道啦"]), "1. A: header 噜妹, the Mac-style line, 📣 叫 TA 升级 / 知道啦", JSON.stringify(n));
  ok(await waitFor(async () => (await ls(A, "lulupet.upgradeNoticedFor")) === "0.25.0", { timeout: 5000 }), "1. A: lulupet.upgradeNoticedFor = 0.25.0 once it is on screen");
  await shot(A, "upgrade-notice");
  ok(await pressNotice(A, "还在用 v0.25.0", "知道啦"), "1. A: 知道啦");
  await nudgePresence(B);
  ok((await notices(A)).length === 1, "1. A: B's presence changes again → no second notice in this page", JSON.stringify(await notices(A)));
  ok((await pings(B)).length === 0, "1. B: 知道啦 sent nothing");
  await reloadWatching(A);
  await nudgePresence(B);
  ok((await notices(A)).length === 0, "1. A after a reload: no notice", JSON.stringify(await notices(A)));

  // ---- 2. 待设置 → 📣 叫 TA 升级
  await A.click("#menu-btn");
  await A.waitForSelector(".menu");
  const todoLabel = await A.$$eval(".menu .menu-label", (e) => e.map((x) => x.textContent).find((t) => t.startsWith("待设置")));
  await A.click(`.menu button:has(.menu-label:text-is("${todoLabel}"))`);
  await A.waitForSelector(".sheet .todo");
  const row = A.locator('.sheet .todo:has(.todo-title:text-is("TA 的版本比你旧"))');
  ok(await row.count() === 1 && (await row.locator(".todo-detail").textContent()).includes("v0.25.0"), "2. A: 待设置 lists 「TA 的版本比你旧」 (v0.25.0)", todoLabel);
  await row.locator('button:text-is("📣 叫 TA 升级")').click();
  ok(await waitFor(async () => (await pings(B)).length === 1, { timeout: 15_000 }), "2. B gets the ping");
  const pb = (await pings(B))[0];
  ok(pb?.kind === "text" && pb.text === PING_TEXT && pb.upgradeTo === MINE, "2. B: a text with the Mac's words and upgradeTo = 0.32.0", JSON.stringify(pb));
  ok(await ls(A, "lulupet.upgradePingSent") === MINE, "2. A: lulupet.upgradePingSent = 0.32.0");
  await sleep(800);
  ok(await A.locator('.sheet .todo:has(.todo-title:text-is("TA 的版本比你旧")) button:text-is("📣 叫 TA 升级")').count() === 0, "2. A: the row no longer offers 📣 (once per my version)");
  await A.evaluate(() => document.querySelector(".sheet .sheet-close")?.click());

  // ---- 3. A adds C (朋友): C's own notice and ping
  await addPairViaUi(A, display2, "lumei");
  ok(await waitFor(async () => (await ls(A, "lulupet.pairs"))?.items?.length === 2), "3. A: two pairs");
  await allOnline(A);
  ok(await waitFor(async () => (await notices(A)).some((x) => x.text.includes("v0.24.1")), { timeout: 20_000 }), "3. A: a notice for C's old version");
  n = await notices(A);
  ok(n.length === 1 && n[0].head.includes("噜噜") && n[0].text === "噜噜还在用 v0.24.1，叫 TA 升级一下吧～", "3. A: C's notice only (B's was shown already)", JSON.stringify(n));
  ok(await pressNotice(A, "还在用 v0.24.1", "📣 叫 TA 升级"), "3. A: 📣 叫 TA 升级 on C's notice");
  ok(await waitFor(async () => (await pings(C)).length === 1, { timeout: 15_000 }), "3. C gets the ping");
  const pc = (await pings(C))[0];
  ok(pc?.text === PING_TEXT && pc.upgradeTo === MINE, "3. C: the same Mac wire form", JSON.stringify(pc));
  await sleep(2000);
  ok((await pings(B)).length === 1, "3. B: nothing new");
  ok(await ls(A, `lulupet.pair.${idC}.upgradeNoticedFor`) === "0.24.1" && await ls(A, `lulupet.pair.${idC}.upgradePingSent`) === MINE,
    "3. A: C's keys are C's own (lulupet.pair.<idC>.*)");
  ok(await ls(A, "lulupet.upgradeNoticedFor") === "0.25.0", "3. A: B's (primary) key untouched");

  // ---- 4. reload: nothing for either pair
  await reloadWatching(A);
  await nudgePresence(B);
  await nudgePresence(C);
  ok((await notices(A)).length === 0, "4. A after a reload with two pairs: no notice", JSON.stringify(await notices(A)));
  ok((await pings(B)).length === 1 && (await pings(C)).length === 1, "4. no ping went out again");

  // ---- 5. 停用旧版本: the relay's notice (stubbed here), red strip + notice per old TA
  const ymd = (ms) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
  const md = (d) => `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日`;
  const soon = ymd(Date.now() + 14 * 86_400_000), gone = ymd(Date.now() - 2 * 86_400_000);
  const ctxA = A.context();
  const stub = async (cutoff, enforced = false) => {
    await ctxA.unroute("**/notice.json*").catch(() => {});
    await ctxA.route("**/notice.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ minVersion: "0.26.0", cutoff, enforced }) }));
  };
  const strip = (page) => page.evaluate(() => [...document.querySelectorAll("#cutoff-banner .cutoff-line")].map((x) => x.textContent));
  const cutoffBubbles = (page) => page.evaluate(() => window.__cutoffSeen ?? []);
  const watchCutoff = (page) => page.evaluate(() => {
    window.__cutoffSeen = [];
    const scan = () => { const t = document.querySelector(".lw-bubble.show .lw-b-text")?.textContent ?? ""; if (t.includes("版本太旧") && !window.__cutoffSeen.includes(t)) window.__cutoffSeen.push(t); };
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] }); scan();
  });
  await A.evaluate(() => { localStorage.removeItem("lulupet.cutoffNotice"); });
  await stub(soon);
  await A.reload(); await ready(A); await watchNotices(A); await watchCutoff(A); await allOnline(A);
  ok(await waitFor(async () => (await strip(A)).length === 2, { timeout: 20_000 }), "5. A: two red lines (B and C are both below 0.26)", JSON.stringify(await strip(A)));
  let lines = await strip(A);
  ok(lines.some((t) => t.startsWith("噜妹的噜噜版本太旧，" + md(soon) + "起将无法连接，叫 TA 更新吧")) && lines.some((t) => t.startsWith("噜噜的噜噜版本太旧，" + md(soon) + "起将无法连接，叫 TA 更新吧")),
    "5. A: before the day, the named line for each pair", JSON.stringify(lines));
  ok(await waitFor(async () => (await cutoffBubbles(A)).length >= 1, { timeout: 20_000 }), "5. A: a cutoff notice beside the pet for an old TA", JSON.stringify(await cutoffBubbles(A)));
  ok((await notices(A)).length === 0, "5. the plain 「还在用」 notice does not stack on the cutoff one", JSON.stringify(await notices(A)));
  await shot(A, "cutoff-strip-soon");
  await stub(gone, true);
  await A.reload(); await ready(A); await allOnline(A);
  ok(await waitFor(async () => (await strip(A)).length === 2 && (await strip(A)).every((t) => /已被停用，TA 更新后才能收到消息复制提醒给 TA复制下载地址/.test(t)), { timeout: 20_000 }), "5. A: switch on 「…已被停用，TA 更新后才能收到消息」 + the two copy buttons", JSON.stringify(await strip(A)));
  await shot(A, "cutoff-strip-over");
  await ctxA.route("**/version.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: "0.25.0" }) }));
  await A.reload(); await ready(A); await allOnline(A);
  ok(await waitFor(async () => (await strip(A))[0] === "此版本已停用，请更新更新", { timeout: 20_000 }), "5. A on 0.25.0: first line 「此版本已停用，请更新」 + the 更新 button", JSON.stringify(await strip(A)));
  await ctxA.unroute("**/notice.json*");
  await ctxA.route("**/notice.json*", (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await A.evaluate(() => localStorage.removeItem("lulupet.cutoffNotice"));
  await A.reload(); await ready(A); await allOnline(A);
  await sleep(2500);
  ok((await strip(A)).length === 0 && await A.evaluate(() => document.getElementById("cutoff-banner").hidden), "5. no notice from the relay → no strip", JSON.stringify(await strip(A)));

  // ---- 6.
  ok(pageErrors.length === 0, "6. no page errors", pageErrors.slice(0, 6).join(" | "));
  const leaks = consoleLines.filter((l) => SECRETS.some((x) => l.includes(x)));
  ok(leaks.length === 0, `6. no console line (${consoleLines.length} seen) contains either code`, `${leaks.length} line(s)`);
}

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
main().catch((e) => { ok(false, "run", String(e?.stack ?? e).slice(0, 800)); })
  .finally(async () => {
    await cleanup();
    const fails = results.filter((r) => !r.ok);
    console.log(`${results.length - fails.length} passed, ${fails.length} failed`);
    for (const f of fails) console.log("FAIL", f.name, f.detail);
    process.exit(fails.length ? 1 : 0);
  });
