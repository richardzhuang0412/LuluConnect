#!/usr/bin/env node
// Multi-pair web (phase 1 + phase 2's 发给谁？ + phase 3's 记录 switcher): one web profile with two pairs on the local Node relay — add a pair from
// 设置, hear every pair, switch the current pair, pick the recipient of each explicit send, remove the primary (the next
// pair is promoted, its data moves under the legacy names).
//
//   node tools/e2e_multi_pair.mjs [--shots DIR]
//
// Pages (headless Chromium, `?dev=1` for window.__lulu): 小A = the profile under test (paired with 小B: primary, 情侣),
// 小B and 小C = one-pair pages. Two hosted codes are generated here with generateHostedCode() and are never printed:
// every log line and failure detail goes through redact(), and step 10 checks that no page ever logged either code.
// Checks, in order (the task brief's 1–10, then the rules adopted in review):
//   1 A loads with only the old lulupet.config → one pair, config untouched, no 和谁玩 in 🍊
//   2 设置 → 添加配对… → C's code → seats → a seat → 朋友 → 开始 → two pairs, config untouched, 和谁玩 lists B and C, B current
//   3 Web Locks: lulupet-channel (primary) and lulupet-channel:<idC> held
//   4 C's sticker: A's bubble says C's name, title (1), it is in lulupet-pair-<idC>, not in lulupet (B's)
//   5 B's text reaches A (the single-pair path)     6 A → current B (发给谁？ preselects B, Enter): B gets it, C does not
//   7 和谁玩 → C, A → C (发给谁？ preselects C, Enter): C gets it, B does not; TA line = C; after a reload pairs.current = idC
//   8 C 去找TA (once C's pet is home again): a visitor in C's outfit on A
//   8b 发给谁？ (phase 2): 1 传话 + Enter → the sheet: rows [B 情侣, C 朋友], C (current) selected, each row in that
//      partner's outfit (a picture each), both online · 2 ↑ Enter (twice) → B gets it once, C not, the sheet goes ·
//      3 Esc → nothing sent, the draft stays · 4 抱抱 (intimate) → the 朋友 row C is an ordinary row and gets it;
//      想你了 → Esc → nothing · 5 the current pair changes under an open sheet → the selection stays; a pair added then
//      removed under an open sheet → it closes, nothing sent · 6 C's visitor on A, A → B: straight out (A's pet stays
//      home, C's visitor stays, no local meeting) · 7 去找TA → 「去找谁串门？」 → B: a visitor in A's outfit on B ·
//      8 a bubble answer (收到) never asks · 9 极简 with 2 pairs: the sheet (avatars, no pictures), Esc keeps the draft;
//      a sticker (name click, 搜表情 + Enter) with a draft in the box → ↑↓ Enter answer the sheet: the picked pair gets
//      it once, the other nothing, the draft is neither sent nor lost; the 极简 person switcher → B: B's chat, C stays
//      current, the box says 「对<B>说…」, 发给谁？ preselects B and Enter sends to B only
//      --shots: picker.png
//   8c 记录 person switcher (phase 3): B's text unread at A → the bar shows B and C, C (current) selected, B with its
//      unread; C's list lacks B's text; picking B shows it, the current pair stays C; B's next text appears live.
//      Viewing reads (8c-read): B and its live text read while 记录 views B on screen; switched to C → C read; B's text
//      while viewing C keeps B's badge; C's text with 记录 not showing stays; 记录 shown on B → B clears, C untouched,
//      the title and 和谁玩 counts follow.
//      In 12, B (an extra pair) is removed while 记录 views it → 记录 shows C's again, no bar; in 11, one pair: no bar
//   9 设置 → 配对 → B → 解除这个配对: reload; pairs = [C], config mirrors C, DB lulupet = C's (with the sticker), the
//     old lulupet-pair-<idC> is gone, B's history is archived in lulupet-pair-<idB> (kept on this device); openHistory's
//     archive (by name) copies it into a database that is not B's and never creates a missing archive
//   11 single pair again after the promotion: no 和谁玩, C ↔ A both ways after the reload (no 发给谁？ sheet)
//   12 a reply to a removed pair is dropped: B re-added (an extra pair: its archived history is used again), B's 喝水
//      reminder on A, B removed, A answers the reminder's bubble → nothing reaches C (the current pair) nor B
//   13 a second tab of A (「在别的标签页打开」) waits for the primary's lock only; when A removes B it reloads, and no tab
//      holds or waits for B's lock; B's database stays (archived)
//   14 B added again, B's old and new text in lulupet-pair-<idB>, 改连接设置… → 清除本机设置 → no lulupet / lulupet-pair-*
//      database and no pair settings left
//   10 no page errors; no console line on any page contains either code (stored or display form)
//
// Needs Playwright (playwright-core from the npx cache, or PW=<dir>) and a Chromium headless shell (SHELL_BIN=<path>).
// LULU_WEB_BUILD=1 serves the deployed form (web_stage + esbuild bundles, tools/web_build_dir.mjs) instead of web/.
// Relay only (relay/node/server.mjs --mode hosted, temp sqlite). LULU_E2E_PORT_BASE moves the ports (default 18831:
// relay = base, site = base + 4; never 18765). Processes, browsers and the temp dir are removed on exit.
import { spawn } from "node:child_process";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, normalize, extname, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webDir } from "./web_build_dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const PORT_BASE = Number(process.env.LULU_E2E_PORT_BASE ?? 18831);
const PORTS = { relay: PORT_BASE, site: PORT_BASE + 4 };   // never 18765 (VM tooling); not the other e2e scripts'
if (Object.values(PORTS).includes(18765)) throw new Error("port 18765 is reserved");
const TEXT = { c1: "小C的贴纸之后 KUMQUAT-11", b1: "小B还在 PEAR-22", a1: "给当前的小B LOQUAT-33", a2: "现在给小C YUZU-44",
  c2: "提升以后还在 DATE-55", a3: "重新加载也能发 LIME-66", b2: "清除之前 FIG-77",
  p1: "选了小B MANGO-81", p2: "取消不发 GUAVA-82", p3: "访客在也直接发 PAPAYA-83", c3: "小C说句话 LYCHEE-84", m1: "极简草稿 OLIVE-85",
  h1: "给记录看 FIG-86", h2: "看着B时来的 KIWI-87", m2: "极简看着小B发 PLUM-88",
  m3: "小B对着屏幕说 PEACH-89", m4: "小C不在屏幕上 APRICOT-90",
  r1: "看着C时小B来 NECTARINE-94", r2: "记录没开时小C来 TANGERINE-95",
  q1: "排队中 PEAR-88", q2: "等太久了 QUINCE-91", q3: "小B留住访客 CHERRY-92", q4: "一个配对不排队 BERRY-93" };

const e2e = await import(pathToFileURL(join(ROOT, "web/js/core/e2e.js")).href);
const SECRETS = [];   // [secret, display form] per code: redact() replaces them in everything this script prints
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
const work = mkdtempSync(join(tmpdir(), "lulu-xmp-"));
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
let WEB;   // web/, or with LULU_WEB_BUILD=1 the bundled deploy form (tools/web_build_dir.mjs)
async function startSite() {
  WEB = await webDir(work);
  site = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const base = WEB;
    const file = normalize(join(base, path === "/" ? "index.html" : path));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    readFile(file).then((b) => { res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }); res.end(b); }, () => res.writeHead(404).end());
  });
  await new Promise((r) => site.listen(PORTS.site, "127.0.0.1", r));
  site.url = `http://127.0.0.1:${PORTS.site}`;
}

// ---------------------------------------------------------------- pages
const pageErrors = [];
const consoleLines = [];   // every console line of every page (step 10: never a code)
/** A page whose localStorage holds `seed` (JSON strings by key, set once per tab, as tools/e2e_groups_cross.mjs). */
async function openPage(name, seed) {
  const ctx = await browser.newContext({ viewport: { width: 760, height: 900 }, deviceScaleFactor: 1, locale: "zh-CN", serviceWorkers: "block" });
  await ctx.addInitScript(({ seed }) => {
    try {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    } catch { /* storage blocked */ }
  }, { seed: { "lulupet.devRelayURL": baseURL, "lulupet.layout": JSON.stringify("panel"), "lulupet.minimal": JSON.stringify({ on: false }), ...seed } });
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
  await page.keyboard.press("Escape").catch(() => {});   // 更新日志 etc.
  await page.evaluate(() => document.querySelector(".sheet .sheet-close")?.click());
}
/** Every message this one-pair page's channel hears (B and C: "gets it / does not"). */
async function collect(page) {
  await page.evaluate(() => {
    window.__got = [];
    window.__lulu.channel.addEventListener("message", (e) => { const m = e.detail?.msg; if (m) window.__got.push({ kind: m.kind, text: m.text ?? null, stickerId: m.stickerId ?? null, from: m.from, ackOf: m.ackOf ?? null }); });
  });
}
const got = (page) => page.evaluate(() => window.__got);
const gotText = async (page, t) => (await got(page)).some((m) => m.text === t);
const text = (page, sel) => page.$eval(sel, (e) => e.textContent).catch(() => "");
/** --shots: never a code in a picture (the code field and 设置's 配对码 row are masked). */
const shot = async (page, file) => { if (SHOTS) { await sleep(600); await page.screenshot({ path: join(SHOTS, `${file}.png`), mask: [page.locator("input#rcode, input#code, .mono")] }); log("shot", file); } };
const pairsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("lulupet.pairs") ?? "null"));

/** 发给谁？ (phase 2): the open sheet (a closing one fades out as .sheet.out) and its rows. */
const sheetUp = (page) => page.$(".sheet:not(.out) .rp-sheet").then((e) => !!e);
const sheetRows = (page) => page.$$eval(".sheet:not(.out) .rp-sheet .rp-row", (els) => els.map((e) => ({ ...e.dataset, selected: e.getAttribute("aria-selected") === "true" })));
/** The page's own outfit (what its partners see it wear). */
const outfitOfPage = (page) => page.evaluate(() => window.__lulu.outfits.current());
/** Waits for the sheet, checks the preselected row is `expect` (a pair id), answers it with Enter. */
async function answerSheet(page, expect, name) {
  ok(await waitFor(() => sheetUp(page), { timeout: 5000 }), `${name}: 发给谁？ opens with 2 pairs`);
  const sel = (await sheetRows(page)).find((r) => r.selected)?.pair;
  ok(sel === expect, `${name}: the current pair is preselected`, JSON.stringify({ sel: sel === expect ? "ok" : sel ? "other" : null }));
  await page.keyboard.press("Enter");
  return waitFor(async () => !(await sheetUp(page)), { timeout: 5000 });
}
/** 设置 → 添加配对… → code → 下一步：选座位 → seat → 开始 (the code is in SECRETS before this runs). */
async function addPairViaUi(page, display, seat) {
  await page.click('[role=tab][data-tab="settings"]');
  await page.click('button:text-is("添加配对…")');
  await page.waitForSelector(".sheet-card #rcode");
  await page.fill(".sheet-card #rcode", display);
  await page.click('.sheet-card button:text-is("下一步：选座位")');
  await page.waitForSelector(`.sheet-card input[name="seat"][value="${seat}"]`, { timeout: 15_000 });
  await page.check(`.sheet-card input[name="seat"][value="${seat}"]`);
  await page.click('.sheet-card button:text-is("开始")');
}

async function sendText(page, t) {
  await page.click('[role=tab][data-tab="compose"]');
  await page.fill(".compose-text", t);
  await page.press(".compose-text", "Enter");
}
async function menuLabels(page) {
  await page.click("#menu-btn");
  await page.waitForSelector(".menu");
  const labels = await page.$$eval(".menu .menu-label", (e) => e.map((x) => x.textContent));
  return labels;
}
const closeMenu = (page) => page.evaluate(() => window.__lulu.closeMenu());
/** 🍊 → 和谁玩 → the submenu's labels (the menu is left open). */
async function whoMenu(page) {
  const labels = await menuLabels(page);
  if (!labels.includes("和谁玩")) return null;
  await page.click('.menu button.has-sub:has(.menu-label:text-is("和谁玩"))');
  await page.waitForSelector(".menu .menu-sub");
  return page.$$eval(".menu .menu-sub .menu-label", (e) => e.map((x) => x.textContent));
}

/** IndexedDB on `page`: {exists, meta matches who, rows (kind/text/stickerId)} without creating a missing database. */
const dbState = (page, name, who) => page.evaluate(async ({ name, who }) => {
  const names = (await indexedDB.databases()).map((d) => d.name);
  if (!names.includes(name)) return { exists: false };
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    if (!db.objectStoreNames.contains("messages")) return { exists: true, rows: [], metaOk: false };
    const all = (store, key) => new Promise((res, rej) => { const q = key === undefined ? db.transaction(store).objectStore(store).getAll() : db.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const rows = (await all("messages")).map((r) => ({ kind: r.raw?.kind, text: r.raw?.text ?? null, stickerId: r.raw?.stickerId ?? null, from: r.raw?.from }));
    const meta = await all("meta", "meta");
    return { exists: true, rows, metaOk: !!who && meta?.pairCode === who.pairCode && meta?.seat === who.seat, metaSeat: meta?.seat ?? null };
  } finally { db.close(); }
}, { name, who });

// ---------------------------------------------------------------- the run
async function main() {
  const { chromium } = await import(join(findPlaywright(), "index.mjs"));
  const display1 = e2e.generateHostedCode(), display2 = e2e.generateHostedCode();
  const s1 = e2e.parseHostedCode(display1), s2 = e2e.parseHostedCode(display2);
  SECRETS.push(s1, display1, s2, display2);
  const code1 = e2e.storedHostedCode(s1), code2 = e2e.storedHostedCode(s2);
  const idB = (await e2e.derive(s1)).routingId, idC = (await e2e.derive(s2)).routingId;
  await startRelay();
  await startSite();
  browser = await chromium.launch({ executablePath: findShell(), headless: true, args: ["--mute-audio"] });

  // B (噜妹, pair 1 with A) and C (噜噜, pair 2 with A) are ordinary one-pair pages, up first so their seats are taken.
  const cfgA = JSON.stringify({ server: "hosted", pairCode: code1, seat: "lulu" });
  const B = await openPage("小B", { "lulupet.config": JSON.stringify({ server: "hosted", pairCode: code1, seat: "lumei" }) });
  const C = await openPage("小C", { "lulupet.config": JSON.stringify({ server: "hosted", pairCode: code2, seat: "lulu" }),
    "lulupet.outfitCurrent": JSON.stringify({ lulu: "crayfish" }), "lulupet.outfitPinned": JSON.stringify({ lulu: "crayfish" }) });
  await collect(B);
  await collect(C);

  // ---- 1. A: only the old lulupet.config
  const A = await openPage("小A", { "lulupet.config": cfgA, "lulupet.outfitCurrent": JSON.stringify({ lulu: "classic" }), "lulupet.outfitPinned": JSON.stringify({ lulu: "classic" }) });
  let P = await pairsOf(A);
  ok(P?.items?.length === 1 && P.items[0].id === idB && P.current === idB, "1. A: lulupet.pairs migrated to one pair (B)", JSON.stringify(P));
  ok(await A.evaluate((c) => localStorage.getItem("lulupet.config") === c, cfgA), "1. A: lulupet.config byte-equal to the seeded value");
  let labels = await menuLabels(A);
  await closeMenu(A);
  ok(!labels.includes("和谁玩"), "1. A: 🍊 menu has no 和谁玩 with one pair", JSON.stringify(labels));
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await shot(A, "01-one-pair");

  // ---- 2. A: 设置 → 添加配对… → C's code → seats → seat → 朋友 → 开始
  await A.click('[role=tab][data-tab="settings"]');
  await A.click('button:text-is("添加配对…")');
  await A.waitForSelector(".sheet-card #rcode");
  await A.fill(".sheet-card #rcode", display2);
  await A.click('.sheet-card button:text-is("下一步：选座位")');
  await A.waitForSelector('.sheet-card input[name="seat"][value="lumei"]', { timeout: 15_000 });
  await shot(A, "02-add-pair-seats");
  await A.check('.sheet-card input[name="seat"][value="lumei"]');   // C sits on 噜噜
  await A.check('.sheet-card input[name="mode"][value="friend"]');
  await A.click('.sheet-card button:text-is("开始")');
  ok(await waitFor(async () => (await pairsOf(A))?.items?.length === 2), "2. A: two pairs after 添加配对");
  P = await pairsOf(A);
  ok(P.items[1]?.id === idC && P.items[1].mode === "friend" && P.items[1].config?.seat === "lumei" && P.current === idB,
    "2. A: C added as 朋友 on seat 噜妹, B stays current", JSON.stringify({ ids: P.items.map((i) => i.id === idB ? "B" : i.id === idC ? "C" : "?"), mode: P.items[1]?.mode, cur: P.current === idB ? "B" : P.current }));
  ok(await A.evaluate((a) => JSON.parse(localStorage.getItem("lulupet.pairs")).items[1].config.pairCode === a, code2), "2. A: C's item holds C's code (stored form)");
  ok(await A.evaluate((c) => localStorage.getItem("lulupet.config") === c, cfgA), "2. A: lulupet.config unchanged (still B)");
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  const who = await whoMenu(A);
  await closeMenu(A);
  ok(who && who.length === 3 && who[0].startsWith("噜妹") && who[1].startsWith("噜噜") && who[2] === "添加配对…", "2. A: 和谁玩 lists B (噜妹) and C (噜噜)", JSON.stringify(who));
  ok(await A.evaluate(() => window.__lulu.pairs.current().id) === idB, "2. A: B is current");

  // ---- 3. Web Locks
  const held = await A.evaluate(async () => (await navigator.locks.query()).held.map((l) => l.name));
  ok(held.includes("lulupet-channel") && held.includes("lulupet-channel:" + idC), "3. A: holds lulupet-channel and lulupet-channel:<idC>", JSON.stringify(held));

  // ---- 4. C sends a sticker
  await C.click('[role=tab][data-tab="compose"]');
  const stickerId = await C.evaluate(() => {
    const b = document.querySelector(".quickbar button.sticker");
    b.click();
    return b.getAttribute("aria-label");
  });
  ok(!!stickerId, "4. C: sent a sticker from the quick bar");
  ok(await waitFor(async () => (await text(A, ".lw-b-head")).includes("噜噜说"), { timeout: 20_000 }), "4. A: the bubble header shows C's name (噜噜说：)", await text(A, ".lw-b-head"));
  ok(await waitFor(async () => (await A.title()).startsWith("(1)"), { timeout: 5000 }), "4. A: title shows (1)", await A.title());
  await shot(A, "04-sticker-from-C");
  const stickerIn = async (name) => ((await dbState(A, name)).rows ?? []).some((r) => r.kind === "sticker");
  ok(await waitFor(() => stickerIn("lulupet-pair-" + idC), { timeout: 10_000 }), "4. A: the sticker is in IndexedDB lulupet-pair-<idC>");
  ok(!(await stickerIn("lulupet")), "4. A: and not in lulupet (B's)");

  // ---- 5. B → A text
  await sendText(B, TEXT.b1);
  ok(await waitFor(async () => (await dbState(A, "lulupet")).rows?.some((r) => r.text === TEXT.b1), { timeout: 15_000 }), "5. A: B's text arrives (single-pair path), in lulupet");

  // ---- 6. A → current B
  await sendText(A, TEXT.a1);
  await answerSheet(A, idB, "6. A");
  ok(await waitFor(() => gotText(B, TEXT.a1), { timeout: 15_000 }), "6. B gets A's text (current = B)");
  await sleep(1500);
  ok(!(await gotText(C, TEXT.a1)), "6. C does not get it");

  // ---- 7. A switches to C (🍊 → 和谁玩 → C) and sends
  await whoMenu(A);
  await A.click('.menu .menu-sub .menu-item:has(.menu-label:text-matches("^噜噜"))');
  ok(await waitFor(() => A.evaluate((id) => window.__lulu.pairs.current().id === id, idC), { timeout: 5000 }), "7. A: 和谁玩 → C makes C current");
  await closeMenu(A).catch(() => {});
  await sendText(A, TEXT.a2);
  await answerSheet(A, idC, "7. A");
  ok(await waitFor(() => gotText(C, TEXT.a2), { timeout: 15_000 }), "7. C gets A's text (current = C)");
  await sleep(1500);
  ok(!(await gotText(B, TEXT.a2)), "7. B does not get it");
  ok(await waitFor(async () => (await text(A, "#ta-line")).startsWith("噜噜 ·"), { timeout: 5000 }), "7. A: the TA line shows C (噜噜)", await text(A, "#ta-line"));
  await shot(A, "07-current-C");
  await A.reload();
  await ready(A);
  ok((await pairsOf(A))?.current === idC, "7. A: after a reload pairs.current === idC");
  ok(await A.evaluate((c) => localStorage.getItem("lulupet.config") === c, cfgA), "7. A: lulupet.config still B's after the reload");

  // ---- 8. C 去找TA → a visitor in C's outfit on A
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await waitFor(() => C.evaluate(() => window.__lulu.state.online), { timeout: 20_000 });
  await waitFor(() => A.evaluate(() => window.__lulu.world.debug.state.visitor === "absent"), { timeout: 30_000 });
  // C's pet may still be away at A since its sticker (step 4): 去找TA then only extends that trip
  await waitFor(() => C.evaluate(() => window.__lulu.world.debug.state.home === "home"), { timeout: 30_000 });
  const cOutfit = await C.evaluate(() => window.__lulu.outfits.current());
  const aOutfit = await A.evaluate(() => window.__lulu.outfits.current());
  const cVisitAt = Date.now();
  await C.evaluate(() => window.__luluAct("visit"));
  const look = await waitFor(() => A.evaluate(() => {
    const v = document.querySelector('.lw-actor[data-kind="visitor"]');
    const d = window.__lulu.world.debug;
    return v && d.state.visitor !== "absent" ? d.visits.visitorLook : null;
  }), { timeout: 20_000 });
  ok(look === "lulu/" + cOutfit && cOutfit !== aOutfit, `8. A: C's visit shows a visitor in C's outfit (lulu/${cOutfit})`, JSON.stringify({ look, cOutfit, aOutfit }));
  await shot(A, "08-visitor-C");

  // ---- 8b. 发给谁？ (multi-pair phase 2). A has B (primary, 情侣) and C (朋友); C is current (step 7).
  const who2 = (id) => (id === idB ? "B" : id === idC ? "C" : id ? "?" : null);
  const countOf = async (page, pred) => (await got(page)).filter(pred).length;
  const sheetGone = (page) => waitFor(async () => !(await sheetUp(page)), { timeout: 5000 });
  const allOnline = () => waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await allOnline();
  const outB = await outfitOfPage(B), outC = await outfitOfPage(C);
  // 1. 传话 + Enter → the sheet
  await A.click('[role=tab][data-tab="compose"]');
  await A.fill(".compose-text", TEXT.p1);
  await A.press(".compose-text", "Enter");
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-1. A: 传话 + Enter opens 发给谁？ with 2 pairs");
  let rows = await sheetRows(A);
  ok(rows.length === 2 && rows[0].pair === idB && rows[1].pair === idC, "8b-1. rows in pair order [B, C]", JSON.stringify(rows.map((r) => who2(r.pair))));
  ok(rows[0]?.tag === "情侣" && rows[1]?.tag === "朋友", "8b-1. tags [情侣, 朋友]", JSON.stringify(rows.map((r) => r.tag)));
  ok(who2(rows.find((r) => r.selected)?.pair) === "C", "8b-1. C (current) is selected", JSON.stringify(rows.map((r) => r.selected)));
  ok(rows[0]?.outfit === outB && rows[1]?.outfit === outC, "8b-1. each row shows that partner's outfit", JSON.stringify({ rows: rows.map((r) => r.outfit), outB, outC }));
  const thumbs = await waitFor(async () => {
    const bg = await A.$$eval(".sheet:not(.out) .rp-sheet .rp-row .wd-thumb", (els) => els.map((e) => getComputedStyle(e).backgroundImage));
    return bg.length === 2 && bg.every((b) => b && b !== "none") ? bg : null;
  }, { timeout: 5000 });
  ok(!!thumbs, "8b-1. each row has a picture (.wd-thumb with a background-image)");
  ok((await A.$$(".sheet:not(.out) .rp-sheet .rp-dot.on")).length === 2, "8b-1. both pairs shown online (2 × .rp-dot.on)");
  await shot(A, "picker");
  // 2. ↑ Enter (Enter twice: the box is empty by the second one) → B
  await A.keyboard.press("ArrowUp");
  await A.keyboard.press("Enter");
  await A.keyboard.press("Enter");
  ok(await waitFor(() => gotText(B, TEXT.p1), { timeout: 15_000 }), "8b-2. ↑ Enter: B gets the text");
  await sleep(1500);
  ok(await countOf(B, (m) => m.text === TEXT.p1) === 1, "8b-2. B gets it once", String(await countOf(B, (m) => m.text === TEXT.p1)));
  ok(!(await gotText(C, TEXT.p1)), "8b-2. C does not get it");
  ok(!(await sheetUp(A)), "8b-2. the sheet is gone");
  // 3. Esc → nothing, the draft stays
  await A.fill(".compose-text", TEXT.p2);
  await A.press(".compose-text", "Enter");
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-3. the sheet opens again");
  await A.keyboard.press("Escape");
  ok(await sheetGone(A), "8b-3. Esc closes it");
  ok(await A.$eval(".compose-text", (e) => e.value) === TEXT.p2, "8b-3. the draft stays in the box");
  await sleep(2000);
  ok(!(await gotText(B, TEXT.p2)) && !(await gotText(C, TEXT.p2)), "8b-3. nobody gets it");
  await A.fill(".compose-text", "");
  // 4. an intimate sticker (抱抱) to the 朋友 pair C: an ordinary row, sent on a click; then 想你了 → Esc → nothing
  await A.click("button.more");
  const tile = (label) => A.locator(`.all-list .sticker-grid button.sticker[aria-label="发送「${label}」"]`).first();
  await tile("抱抱").click();
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-4. 抱抱 (intimate) opens the sheet");
  const rowC = await A.$eval(`.sheet:not(.out) .rp-row[data-pair="${idC}"]`, (e) => ({ disabled: e.disabled, aria: e.getAttribute("aria-disabled"), tag: e.dataset.tag }));
  ok(!rowC.disabled && rowC.aria == null && rowC.tag === "朋友", "8b-4. row C (朋友) is an ordinary row", JSON.stringify(rowC));
  await A.click(`.sheet:not(.out) .rp-row[data-pair="${idC}"]`);
  ok(await waitFor(async () => (await countOf(C, (m) => m.kind === "sticker" && m.stickerId === "hug")) === 1, { timeout: 15_000 }), "8b-4. a click on row C sends: C gets 抱抱 (hug)");
  ok(!(await got(B)).some((m) => m.stickerId === "hug"), "8b-4. B does not get it");
  await tile("想你了").click();
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-4. 想你了 opens the sheet");
  await A.keyboard.press("Escape");
  ok(await sheetGone(A), "8b-4. Esc closes it");
  await sleep(3000);
  ok(![...await got(B), ...await got(C)].some((m) => m.stickerId === "missyou"), "8b-4. 想你了 → Esc: nothing reaches B or C after 3 s");
  await A.click("button.more");   // 收起
  // 5. the current pair changes under an open sheet: the selection stays; a pair added / removed: the sheet closes
  const pokes = async () => (await countOf(B, (m) => m.kind === "poke")) + (await countOf(C, (m) => m.kind === "poke"));
  const pokes0 = await pokes();
  await A.click("button.mini-act.heart");
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-5. ❤️ opens the sheet");
  await A.evaluate((id) => window.__lulu.pairs.setCurrent(id), idB);
  await sleep(500);
  rows = await sheetRows(A);
  ok(await sheetUp(A) && who2(rows.find((r) => r.selected)?.pair) === "C" && rows.find((r) => r.current === "true")?.pair === idB,
    "8b-5. setCurrent(B) under the open sheet: still open, C still selected", JSON.stringify(rows.map((r) => ({ p: who2(r.pair), sel: r.selected, cur: r.current }))));
  await A.keyboard.press("Escape");
  ok(await sheetGone(A), "8b-5. Esc closes it");
  await A.evaluate((id) => window.__lulu.pairs.setCurrent(id), idC);   // back to C, as steps 9– expect
  const displayD = e2e.generateHostedCode(), sD = e2e.parseHostedCode(displayD);
  SECRETS.push(sD, displayD, e2e.storedHostedCode(sD));
  const idD = (await e2e.derive(sD)).routingId;
  await addPairViaUi(A, displayD, "lulu");
  ok(await waitFor(async () => (await pairsOf(A))?.items?.length === 3), "8b-5. A: a third pair added (fresh code)");
  await A.click('[role=tab][data-tab="compose"]');
  await A.click("button.mini-act.heart");
  ok(await waitFor(async () => (await sheetUp(A)) && (await sheetRows(A)).length === 3, { timeout: 5000 }), "8b-5. ❤️ → the sheet lists 3 pairs");
  await A.evaluate((id) => window.__lulu.pairs.remove(id), idD);
  ok(await sheetGone(A), "8b-5. the third pair removed under the open sheet → it closes");
  ok((await pairsOf(A))?.items?.length === 2 && (await pairsOf(A))?.current === idC, "8b-5. two pairs again, C current");
  await sleep(2500);
  ok(await pokes() === pokes0, "8b-5. nothing was sent (no ❤️ at B or C)");
  // 6. C's visitor on A; A → B goes straight out: A's pet stays home, C's visitor stays, no local meeting
  await waitFor(() => A.evaluate(() => window.__lulu.world.debug.state.visitor === "absent"), { timeout: 40_000 });   // step 8's visitor
  await waitFor(() => C.evaluate(() => window.__lulu.world.debug.state.home === "home"), { timeout: 30_000 });
  await sleep(Math.max(0, cVisitAt + 10_500 - Date.now()));   // C's 去找TA cooldown (10 s) since step 8
  await C.click("#menu-btn");
  await C.click('.menu button.menu-item:has(.menu-label:text-is("去找TA 🏃"))');
  ok(await waitFor(() => A.evaluate((id) => window.__lulu.world.debug.state.visitor !== "absent" && window.__lulu.world.visitorPairId() === id, idC), { timeout: 20_000, step: 150 }),
    "8b-6. C 去找TA: C's visitor is on A");
  const linesFrom = consoleLines.length;
  await A.fill(".compose-text", TEXT.p3);
  await A.press(".compose-text", "Enter");
  await waitFor(() => sheetUp(A), { timeout: 5000 });
  await A.keyboard.press("ArrowUp");
  await A.keyboard.press("Enter");
  ok(await waitFor(() => gotText(B, TEXT.p3), { timeout: 15_000 }), "8b-6. A → B (picked) with C's visitor here: B gets it");
  // read once the send has gone out (B has it): a visit lasts several seconds, so C's visitor is still there unless the send moved it
  const after = await A.evaluate((id) => ({ home: window.__lulu.world.debug.state.home, visitor: window.__lulu.world.debug.state.visitor, fromC: window.__lulu.world.visitorPairId() === id }), idC);
  ok(!(await gotText(C, TEXT.p3)), "8b-6. C does not get it");
  ok(after.home === "home", "8b-6. A's pet stays home", JSON.stringify(after));
  ok(after.visitor !== "absent" && after.fromC, "8b-6. C's visitor is still on A", JSON.stringify(after));
  // positive control: A's world log reaches the console (DEV), so a local meeting would show up there
  ok(consoleLines.some((l) => l.startsWith("小A: [world]")), "8b-6. A's world log is on (the next check can see a local meeting)");
  const meet = consoleLines.slice(linesFrom).filter((l) => l.startsWith("小A:") && /local ?meeting/i.test(l));
  ok(meet.length === 0, "8b-6. no local meeting on A for this send", meet.join(" | "));
  // 7. 去找TA → 「去找谁串门？」 → B: a visitor in A's outfit on B
  const aOut = await outfitOfPage(A);
  await A.click("#menu-btn");
  await A.click('.menu button.menu-item:has(.menu-label:text-is("去找TA 🏃"))');
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-7. A 去找TA opens the sheet");
  const vTitle = await text(A, ".sheet:not(.out) .sheet-title");
  ok(vTitle === "去找谁串门？", "8b-7. its title is 「去找谁串门？」", vTitle);
  await A.click(`.sheet:not(.out) .rp-row[data-pair="${idB}"]`);
  const lookB = await waitFor(() => B.evaluate(() => {
    const v = document.querySelector('.lw-actor[data-kind="visitor"]');
    const d = window.__lulu.world.debug;
    return v && d.state.visitor !== "absent" ? d.visits.visitorLook : null;
  }), { timeout: 20_000 });
  ok(lookB === "lulu/" + aOut, `8b-7. B: a visitor in A's outfit (lulu/${aOut})`, JSON.stringify({ lookB, aOut }));
  // 8. a bubble answer (收到) never asks
  await sendText(C, TEXT.c3);
  let answered = false, sheetSeen = false;
  await waitFor(async () => {
    // the text and the button are read and clicked in one go: the bubble answered is the one whose text was read
    const t = await A.evaluate(() => { const b = document.querySelector(".lw-bubble.show button"); if (!b) return null; const t = document.querySelector(".lw-bubble.show .lw-b-text")?.textContent ?? ""; b.click(); return t; });
    if (t === TEXT.c3) answered = true;
    if (await sheetUp(A)) sheetSeen = true;
    return answered;
  }, { timeout: 45_000, step: 500 });
  if (answered) for (let i = 0; i < 15 && !sheetSeen; i++) { if (await sheetUp(A)) sheetSeen = true; await sleep(100); }
  ok(answered && !sheetSeen, "8b-8. A answers C's text from its bubble: no 发给谁？ sheet", JSON.stringify({ answered, sheetSeen }));
  // 9. 极简 with 2 pairs: the sheet (🍊 / 🎀, no pictures); Esc keeps the draft
  await A.evaluate(() => localStorage.setItem("lulupet.minimal", JSON.stringify({ on: true })));
  await A.reload();
  await A.waitForFunction(() => !!window.__lulu?.minimal && !!window.__lulu.rt, null, { timeout: 20_000 });
  await A.waitForSelector(".mi-text", { timeout: 20_000 });
  await waitFor(() => A.evaluate(() => window.__lulu.rt.list().every((p) => p.st.online)), { timeout: 20_000 });
  await A.fill(".mi-text", TEXT.m1);
  await A.press(".mi-text", "Enter");
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-9. 极简: Enter opens 发给谁？ with 2 pairs");
  const mini = await A.evaluate(() => ({ rows: document.querySelectorAll(".sheet:not(.out) .rp-row").length,
    avatars: document.querySelectorAll(".sheet:not(.out) .rp-avatar").length, thumbs: document.querySelectorAll(".sheet:not(.out) .wd-thumb").length }));
  ok(mini.rows === 2 && mini.avatars === 2 && mini.thumbs === 0, "8b-9. 极简: 2 rows with avatars, no pictures", JSON.stringify(mini));
  await A.keyboard.press("Escape");
  ok(await sheetGone(A), "8b-9. 极简: Esc closes it");
  ok(await A.$eval(".mi-text", (e) => e.value) === TEXT.m1, "8b-9. 极简: the draft stays");
  await sleep(1500);
  ok(!(await gotText(B, TEXT.m1)) && !(await gotText(C, TEXT.m1)), "8b-9. 极简: nobody gets it");
  // 极简 stickers (a name click, then 搜表情 + Enter) with the draft still in the box: the sheet has the keys, so ↑↓
  // Enter answer it (the sticker goes to the picked pair, once) and never send the draft.
  const stickersOf = async (page, id) => countOf(page, (m) => m.kind === "sticker" && m.stickerId === id);
  const pickOther = async (name) => {
    const rows = await sheetRows(A);
    const at = rows.findIndex((r) => r.selected);
    const other = rows[at === 0 ? 1 : 0].pair;
    await A.keyboard.press(at === 0 ? "ArrowDown" : "ArrowUp");
    await A.keyboard.press("Enter");
    ok(await sheetGone(A), `${name}: Enter answers the sheet`);
    return other;
  };
  for (const [how, id, open] of [
    ["8b-9 name click", "night", async () => { await A.click('.mi-chip:text-is("表情")'); await A.click('.mi-name:text-is("晚安")'); }],
    ["8b-9 搜表情 Enter", "morning", async () => { await A.click('.mi-chip:text-is("表情")'); await A.fill(".mi-search input", "早安"); await A.press(".mi-search input", "Enter"); }],
  ]) {
    const before = { B: await stickersOf(B, id), C: await stickersOf(C, id) };
    await open();
    ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), `${how}: 极简 sticker opens 发给谁？`);
    const focusInSheet = await A.evaluate(() => !!document.activeElement?.closest(".sheet .rp-row"));
    ok(focusInSheet, `${how}: the selected row has the keys (not the text box)`);
    const to = await pickOther(how);
    const [want, other] = to === idB ? [B, C] : [C, B];
    const key = to === idB ? "B" : "C", okey = to === idB ? "C" : "B";
    ok(await waitFor(async () => (await stickersOf(want, id)) === before[key] + 1, { timeout: 15_000 }), `${how}: the picked pair (${key}) gets the sticker`);
    await sleep(1500);
    ok(await stickersOf(want, id) === before[key] + 1 && await stickersOf(other, id) === before[okey], `${how}: once, and the other pair (${okey}) gets nothing`);
    ok(!(await gotText(B, TEXT.m1)) && !(await gotText(C, TEXT.m1)), `${how}: the draft was never sent`);
    ok(await A.$eval(".mi-text", (e) => e.value) === TEXT.m1, `${how}: the draft stays in the box`);
  }
  await A.fill(".mi-text", "");
  // 极简 person switcher (phase 3): viewing B shows B's chat while C stays current; the text box names B and 发给谁？
  // preselects B (a send with Enter goes to B only)
  const miHas = (t) => A.$eval(".mi-history", (e, t) => e.textContent.includes(t), t);
  ok(!(await miHas(TEXT.b1)), "8b-9. 极简: C's chat does not show B's text");
  await A.click(`.mi-switcher .hs-pair[data-pair="${idB}"]`);
  ok(await waitFor(() => miHas(TEXT.b1)) && (await pairsOf(A))?.current === idC && await A.evaluate(() => window.__lulu.rt.current().id) === idC,
    "8b-9. 极简: viewing B keeps C current");
  const ph = await A.evaluate((id) => ({ ph: document.querySelector(".mi-text").placeholder, want: `对${window.__lulu.rt.get(id).name()}说… Enter 发送` }), idB);
  ok(ph.ph === ph.want, "8b-9. 极简: the text box names B", JSON.stringify(ph));
  await A.fill(".mi-text", TEXT.m2);
  await A.press(".mi-text", "Enter");
  ok(await waitFor(() => sheetUp(A), { timeout: 5000 }), "8b-9. 极简: Enter opens 发给谁？ while viewing B");
  const viewedRows = await sheetRows(A);
  ok(viewedRows.find((r) => r.selected)?.pair === idB, "8b-9. 极简: the sheet preselects the viewed pair", JSON.stringify(viewedRows.map((r) => ({ b: r.pair === idB, selected: r.selected }))));
  await A.keyboard.press("Enter");
  ok(await sheetGone(A), "8b-9. 极简: Enter answers it");
  ok(await waitFor(() => gotText(B, TEXT.m2), { timeout: 15_000 }), "8b-9. 极简: B gets the text sent while viewing B");
  await sleep(1500);
  ok(!(await gotText(C, TEXT.m2)), "8b-9. 极简: C does not get it");
  // the 「名字：… 去看看」 card is for pairs whose chat is not on screen: B (viewed) gets none, C (current, not shown) does
  const goCards = () => A.$$eval(".mi-notices .mi-card", (cs) => cs.filter((c) => c.textContent.includes("去看看")).map((c) => c.textContent));
  await sendText(B, TEXT.m3);
  ok(await waitFor(() => miHas(TEXT.m3), { timeout: 15_000 }), "8b-9. 极简: B's text shows in B's chat on screen");
  await sleep(500);
  const bCards = await goCards();
  ok(!bCards.some((t) => t.includes(TEXT.m3)), "8b-9. 极简: no 去看看 card for the pair on screen", JSON.stringify(bCards));
  await sendText(C, TEXT.m4);
  ok(await waitFor(async () => (await goCards()).some((t) => t.includes(TEXT.m4)), { timeout: 15_000 }), "8b-9. 极简: C (current, not on screen) gets a 去看看 card");
  ok(!(await miHas(TEXT.m4)), "8b-9. 极简: C's text is not in B's chat");
  await A.evaluate(() => localStorage.setItem("lulupet.minimal", JSON.stringify({ on: false })));
  await A.reload();
  await ready(A);
  await allOnline();

  // A's bubbles are answered by clicking in the page (the stage may sit outside the 760 px viewport in the panel layout)
  const answerBubble = () => A.evaluate(() => { const b = document.querySelector(".lw-bubble.show button"); b?.click(); return !!b; });

  // ---- 8c. 记录 person switcher (multi-pair phase 3)
  await sendText(B, TEXT.h1);
  ok(await waitFor(() => A.evaluate((id) => window.__lulu.pairs.get(id).st.unread.size > 0, idB)), "8c. B's text is unread at A");
  await A.click('[role=tab][data-tab="history"]');
  const sw = () => A.$$eval("#tab-history .history-switcher .hs-pair", (b) => b.map((x) => ({ pair: x.dataset.pair, on: x.getAttribute("aria-pressed") === "true", unread: x.querySelector(".hs-unread")?.textContent ?? "" })));
  const s0 = await sw();
  ok(s0.length === 2 && s0.find((r) => r.on)?.pair === idC && s0.find((r) => r.pair === idB)?.unread !== "", "8c. 2 pairs: the bar shows both, C (current) selected, B with its unread", JSON.stringify(s0.map((r) => ({ on: r.on, unread: r.unread }))));
  const listHas = (t) => A.$eval("#tab-history .history-list", (e, t) => e.textContent.includes(t), t);
  ok(!(await listHas(TEXT.h1)), "8c. C's 记录 does not show B's text");
  await A.click(`#tab-history .hs-pair[data-pair="${idB}"]`);
  ok(await waitFor(() => listHas(TEXT.h1)), "8c. picking B shows B's history");
  ok((await pairsOf(A)).current === idC, "8c. the current pair is still C");
  await sendText(B, TEXT.h2); await A.click('[role=tab][data-tab="history"]');
  ok(await waitFor(() => listHas(TEXT.h2)), "8c. B's new text appears live while viewing B");
  await shot(A, "08c-history-switcher");
  // viewing a pair's 记录 reads that pair's unread (only that pair's; not while 记录 is off screen)
  const unreadOf = (id) => A.evaluate((id) => window.__lulu.pairs.get(id).st.unread.size, id);
  const pillUnread = async (id) => (await sw()).find((r) => r.pair === id)?.unread ?? "";
  ok(await waitFor(async () => (await unreadOf(idB)) === 0, { timeout: 5000 }) && await pillUnread(idB) === "",
    "8c-read. viewing B on screen reads B (picked, and B's live text): no unread, no pill badge", JSON.stringify({ b: await unreadOf(idB) }));
  await A.click(`#tab-history .hs-pair[data-pair="${idC}"]`);
  ok(await waitFor(async () => (await unreadOf(idC)) === 0, { timeout: 5000 }), "8c-read. switching 记录 to C reads C");
  await sendText(B, TEXT.r1);
  ok(await waitFor(async () => (await unreadOf(idB)) > 0, { timeout: 15_000 }), "8c-read. B's text while A views C: B unread");
  await sleep(1500);
  ok(await unreadOf(idB) > 0 && await pillUnread(idB) !== "", "8c-read. B's badge stays while A views C");
  await A.click('[role=tab][data-tab="compose"]');
  await sendText(C, TEXT.r2);
  ok(await waitFor(async () => (await unreadOf(idC)) > 0, { timeout: 15_000 }), "8c-read. C's text while 记录 is not the showing tab: C unread");
  await sleep(1500);
  const cBefore = await unreadOf(idC);
  ok(cBefore > 0, "8c-read. C's unread stays while 记录 is off screen (its view is C)");
  // B's pill picked while 记录 is hidden (the same handler as a click), then 记录 shown on B
  await A.evaluate((id) => document.querySelector(`#tab-history .hs-pair[data-pair="${id}"]`).click(), idB);
  ok(await unreadOf(idB) > 0, "8c-read. B picked while 记录 is hidden: not read yet");
  await A.click('[role=tab][data-tab="history"]');
  ok(await waitFor(async () => (await unreadOf(idB)) === 0, { timeout: 5000 }) && await pillUnread(idB) === "", "8c-read. 记录 shown on B: B's badge clears");
  ok(await unreadOf(idC) === cBefore && await pillUnread(idC) !== "", "8c-read. C's unread is untouched", JSON.stringify({ before: cBefore, now: await unreadOf(idC) }));
  ok(await A.evaluate(() => document.title).then((t) => t.startsWith(`(${cBefore}) `)), "8c-read. the title count follows (C's only)", await A.evaluate(() => document.title));
  const menuNow = await whoMenu(A);
  await closeMenu(A);
  ok(menuNow && menuNow.some((l) => l.includes(`（${cBefore}）`)) && menuNow.filter((l) => /（\d+）/.test(l)).length === 1, "8c-read. 和谁玩: only C keeps a count", JSON.stringify(menuNow?.map((l) => l.replace(/[^（）\d●]/g, ""))));

  // ---- 8d. a second pair's visitor waits for the first (multi-pair phase 3)
  const visitorIs = (id) => A.evaluate((id) => window.__lulu.world.visitorPairId() === id, id);
  const waitingIs = (ids) => A.evaluate((s) => JSON.stringify(window.__lulu.world.debug.state.waiting) === s, JSON.stringify(ids));
  /** A's bubble (shown or waiting) with this text: on the visitor or at home, and its header. */
  const bubbleOf = (t) => A.evaluate((t) => { const b = window.__lulu.world.debug.bubbles.find((x) => x.text === t); return b ? { atHome: !!b.atHome, header: b.header } : null; }, t);
  /** Answers the shown bubble only when it is the one with this text (never another one by accident). */
  const answerIf = (t) => A.evaluate((t) => { const el = document.querySelector(".lw-bubble.show"); const b = el?.textContent.includes(t) && el.querySelector("button"); b?.click?.(); return !!b; }, t);
  // the stage is cleared first (8c's bubbles answered, B's visitor gone), so B's visit below is the only visitor
  ok(await waitFor(async () => !(await answerBubble()) && await A.evaluate(() => window.__lulu.world.debug.state.visitor === "absent"), { timeout: 60_000, step: 700 }),
    "8d. A: earlier bubbles answered, no visitor on the stage");
  await B.evaluate(() => window.__luluAct("visit"));
  ok(await waitFor(() => visitorIs(idB), { timeout: 20_000 }), "8d. B's visitor is on A");
  const acksAt = async (page) => (await got(page)).filter((m) => m.kind === "remind" && m.ackOf).length;
  const acksB0 = await acksAt(B), acksC0 = await acksAt(C);
  await sendText(C, TEXT.q1);
  await C.evaluate(() => window.__luluAct("water"));   // joins C's place in the queue; answered below → the reply goes to C
  ok(await waitFor(() => waitingIs([idC]), { timeout: 10_000 }), "8d. C waits behind B's visitor");
  ok(await waitFor(async () => (await dbState(A, "lulupet-pair-" + idC)).rows?.some((r) => r.kind === "remind"), { timeout: 10_000 })
    && await waitingIs([idC]), "8d. C's 喝水 joins C's entry (still one pair waiting)");
  ok(await visitorIs(idB) && !(await bubbleOf(TEXT.q1)), "8d. B's visitor is still the one on screen (C's text is not said by B's pet)");
  await shot(A, "08d-C-waits");
  // B's visit bubble goes by itself → B's visitor leaves → C's walks in, says C's text
  ok(await waitFor(() => visitorIs(idC), { timeout: 70_000, step: 500 }), "8d. after B's visitor leaves, C's visitor walks in");
  ok(await waitingIs([]), "8d. the queue is empty again");
  const q1b = await waitFor(() => bubbleOf(TEXT.q1), { timeout: 10_000 });
  ok(q1b && !q1b.atHome && q1b.header.includes("噜噜"), "8d. C's text is on C's visitor, under C's name", JSON.stringify(q1b));
  await shot(A, "08d-C-walks-in");
  ok(await waitFor(async () => !(await answerBubble()) && await A.evaluate(() => window.__lulu.world.debug.state.visitor === "absent"), { timeout: 60_000, step: 700 }),
    "8d. C's bubbles answered (收到, 马上), C's visitor gone");
  ok(await waitFor(async () => (await acksAt(C)) > acksC0, { timeout: 15_000 }), "8d. the 喝水 answer reaches C");
  await sleep(1500);
  ok((await acksAt(B)) === acksB0, "8d. and not B");
  // stale: C waits longer than maxWait → its bubble goes home, C's visitor never walks in late
  await A.evaluate(() => { window.__lulu.world.debug.visits.waiting.maxWaitMs = 3000; });
  await sendText(B, TEXT.q3);   // B's visitor stays until this bubble is answered
  ok(await waitFor(() => visitorIs(idB), { timeout: 20_000 }), "8d. B's visitor is on A again (B's text)");
  await sendText(C, TEXT.q2);
  ok(await waitFor(() => waitingIs([idC]), { timeout: 10_000 }), "8d. C waits behind B's visitor again");
  // B's text is left unanswered, so B's visitor stays: C goes home at its limit, not when B's visitor finally leaves
  const home = await waitFor(() => bubbleOf(TEXT.q2), { timeout: 10_000, step: 250 });
  ok(home?.atHome && home.header.includes("噜噜") && await visitorIs(idB) && await waitingIs([]),
    "8d. maxWait → C's bubble at home while B's visitor is still on screen", JSON.stringify({ home }));
  let sawC = false;
  // both bubbles read, in whichever order they show (C's at home may come first): B's visitor then leaves
  const read = await waitFor(async () => {
    if (await visitorIs(idC)) sawC = true;
    await answerIf(TEXT.q2); await answerIf(TEXT.q3);
    return !(await bubbleOf(TEXT.q2)) && !(await bubbleOf(TEXT.q3));
  }, { timeout: 30_000, step: 400 });
  for (let i = 0; i < 8; i++) { if (await visitorIs(idC)) sawC = true; await sleep(400); }
  ok(read && !sawC, "8d. both read; C's visitor never walks in late", JSON.stringify({ read, sawC }));
  await A.evaluate(() => { window.__lulu.world.debug.visits.waiting.maxWaitMs = 120_000; });

  // ---- 9. 设置 → 配对 → B → 解除这个配对 → confirm
  await A.click('[role=tab][data-tab="settings"]');
  await A.click('.pair-row:has(b:text-is("噜妹")) button:text-is("解除这个配对")');
  await A.waitForSelector(".sheet-card .pair-remove");
  await shot(A, "09-remove-B");
  const reloaded = A.waitForEvent("load", { timeout: 20_000 });
  await A.click('.sheet-card .pair-remove button:text-is("解除")');
  await reloaded;
  await ready(A);
  P = await pairsOf(A);
  ok(P?.items?.length === 1 && P.items[0].id === idC && P.current === idC, "9. A: after the reload pairs.items = [C], current C", JSON.stringify({ n: P?.items?.length, first: P?.items?.[0]?.id === idC ? "C" : "?" }));
  ok(await A.evaluate((code) => {
    const raw = localStorage.getItem("lulupet.config"), first = JSON.parse(localStorage.getItem("lulupet.pairs")).items[0];
    return raw === JSON.stringify(first.config) && first.config.pairCode === code && first.config.seat === "lumei";
  }, code2), "9. A: lulupet.config mirrors C");
  const dbMain = await dbState(A, "lulupet", { pairCode: code2, seat: "lumei" });
  ok(dbMain.exists && dbMain.metaOk, "9. A: DB lulupet's meta is C's", JSON.stringify({ exists: dbMain.exists, metaOk: dbMain.metaOk, seat: dbMain.metaSeat }));
  ok(dbMain.rows?.some((r) => r.kind === "sticker") && !dbMain.rows?.some((r) => r.text === TEXT.b1), "9. A: DB lulupet holds C's sticker from step 4 and none of B's messages",
    JSON.stringify(dbMain.rows?.map((r) => r.kind)));
  ok(!(await A.evaluate(async (n) => (await indexedDB.databases()).some((d) => d.name === n), "lulupet-pair-" + idC)), "9. A: the old lulupet-pair-<idC> database is gone");
  const whoB = { pairCode: code1, seat: "lulu" };
  const archB = await dbState(A, "lulupet-pair-" + idB, whoB);
  ok(archB.exists && archB.metaOk && archB.rows?.some((r) => r.text === TEXT.b1), "9. A: B's history is archived in lulupet-pair-<idB> (B's record, B's text)",
    JSON.stringify({ exists: archB.exists, metaOk: archB.metaOk, n: archB.rows?.length }));
  // openHistory's archive by name (the 记录 tab's path for a primary added again): copied into a database that is not
  // B's; a missing archive is not created by looking for it. Scratch databases, deleted again.
  const adopt = await A.evaluate(async ({ who, archive }) => {
    const { openHistory, deleteHistory } = await import("/js/net/history-db.js");
    const h = await openHistory(who, { name: "lulupet-e2e-scratch", archive });
    const texts = (await h.page()).map((m) => m.text ?? null);
    const meta = h.meta;
    h.close();
    const none = await openHistory(who, { name: "lulupet-e2e-scratch2", archive: "lulupet-pair-e2e-missing" });
    const empty = (await none.page()).length === 0;
    none.close();
    const created = (await indexedDB.databases()).some((d) => d.name === "lulupet-pair-e2e-missing");
    await deleteHistory(indexedDB, "lulupet-e2e-scratch");
    await deleteHistory(indexedDB, "lulupet-e2e-scratch2");
    return { texts, metaOk: meta.pairCode === who.pairCode && meta.seat === who.seat, empty, created };
  }, { who: whoB, archive: "lulupet-pair-" + idB });
  ok(adopt.texts.includes(TEXT.b1) && adopt.metaOk && adopt.empty && !adopt.created,
    "9. openHistory({archive: name}) copies B's archive (rows + meta) in; a missing archive gives an empty history and is not created", JSON.stringify(adopt));
  await shot(A, "09-after-promotion");

  // ---- 11. single pair again: as before, and the promoted pair works after the reload
  labels = await menuLabels(A);
  await closeMenu(A);
  ok(!labels.includes("和谁玩"), "11. A: one pair again → no 和谁玩", JSON.stringify(labels));
  ok(await A.evaluate(() => document.querySelector("#tab-history .history-switcher")?.hidden === true), "11. one pair: no switcher");
  const held2 = await A.evaluate(async () => (await navigator.locks.query()).held.map((l) => l.name));
  ok(held2.includes("lulupet-channel") && !held2.some((n) => n.startsWith("lulupet-channel:")), "11. A: C now holds the primary lock lulupet-channel", JSON.stringify(held2));
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await sendText(C, TEXT.c2);
  ok(await waitFor(async () => (await dbState(A, "lulupet")).rows?.some((r) => r.text === TEXT.c2), { timeout: 15_000 }), "11. C → A after the promotion (in lulupet)");
  // one pair: a message while that pair's visitor is here merges as before (never waits)
  ok(await waitFor(() => A.evaluate((id) => window.__lulu.world.visitorPairId() === id, idC), { timeout: 20_000 }), "11. C's visitor is on A");
  await sendText(C, TEXT.q4);
  ok(await waitFor(async () => (await dbState(A, "lulupet")).rows?.some((r) => r.text === TEXT.q4), { timeout: 15_000 }), "11. C's second text arrives");
  const waiting11 = await A.evaluate(() => window.__lulu.world.debug.state.waiting);
  // (a live text meets the visitor again first: its bubble joins the queue when that meeting ends, a few seconds)
  const onVisitor11 = await waitFor(() => A.evaluate((t) => !!window.__lulu.world.debug.bubbles.find((b) => b.text === t && !b.atHome), TEXT.q4), { timeout: 10_000 });
  ok(waiting11.length === 0 && onVisitor11, "11. one pair: C's text while C's visitor is here does not wait (on C's visitor)", JSON.stringify({ waiting11, onVisitor11 }));
  await sendText(A, TEXT.a3);
  ok(!(await waitFor(() => sheetUp(A), { timeout: 1500, step: 100 })), "11. A: one pair → 传话 sends at once (no 发给谁？ sheet)");
  ok(await waitFor(() => gotText(C, TEXT.a3), { timeout: 15_000 }), "11. A → C after the promotion");
  ok(!(await gotText(B, TEXT.a3)), "11. B gets nothing from A any more");

  // ---- 12. a reply to a removed pair is dropped (never reaches the current pair)
  await addPairViaUi(A, display1, "lulu");
  ok(await waitFor(async () => (await pairsOf(A))?.items?.length === 2), "12. A: B re-added as a second (extra) pair");
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await waitFor(() => B.evaluate(() => window.__lulu.state.online), { timeout: 20_000 });
  // the re-added B uses its archived database (same id): opened as B's live history, the old text is still there
  const reB = await A.evaluate(async (id) => {
    const p = window.__lulu.pairs.get(id);
    const h = await window.__lulu.pairs.history(p);
    return { dbName: p.dbName, texts: (await h.page({ limit: 1000 })).map((m) => m.text ?? null) };
  }, idB);
  ok(reB.dbName === "lulupet-pair-" + idB && reB.texts.includes(TEXT.b1), "12. A: B added again finds its archived history (lulupet-pair-<idB>, B's text from step 5)",
    JSON.stringify({ db: reB.dbName === "lulupet-pair-" + idB, n: reB.texts.length }));
  // 13. a second tab of A's profile (same storage; window.open copies the seeded flag) shows 「在别的标签页打开」 and
  // waits for the primary's lock only: it never queues for B's (an extra) — checked again after B is removed below
  const lockState = () => A.evaluate(async () => { const q = await navigator.locks.query(); return { held: q.held.map((l) => l.name), pending: q.pending.map((l) => l.name) }; });
  const [A2] = await Promise.all([A.context().waitForEvent("page"), A.evaluate(() => { window.open(location.href, "_blank"); })]);
  A2.on("pageerror", (e) => pageErrors.push(`小A2: ${e}`));
  A2.on("console", (m) => { consoleLines.push(`小A2: ${m.text()}`); });
  await A2.waitForFunction(() => !!window.__lulu?.pairs, null, { timeout: 20_000 });
  ok(await waitFor(() => A2.evaluate(() => window.__lulu.pairs.primary()?.channel.state === "elsewhere"), { timeout: 10_000 }), "13. A2: a second tab shows 「在别的标签页打开」");
  await sleep(1500);
  let locks = await lockState();
  ok(locks.pending.includes("lulupet-channel") && !locks.pending.some((n) => n.startsWith("lulupet-channel:")),
    "13. A2 waits for the primary's lock only, never for an extra pair's", JSON.stringify({ pending: locks.pending.map((n) => n.replace(idB, "<idB>").replace(idC, "<idC>")) }));
  await A2.evaluate(() => { window.__notReloaded = true; });
  // C's earlier bubbles wait for a click (收到 …): answered now, so only B's reminder is up and C's baseline is settled
  ok(await waitFor(async () => !(await answerBubble()) && await A.evaluate(() => window.__lulu.world.debug.state.visitor === "absent"), { timeout: 40_000, step: 700 }),
    "12. A: C's waiting bubbles answered, C's visitor gone home");
  await sleep(2000);
  await B.evaluate(() => window.__luluAct("water"));
  const remindBtn = await waitFor(async () => (await A.$(".lw-bubble.show button")) && (await text(A, ".lw-bubble.show .lw-b-head")).includes("噜妹"), { timeout: 20_000 });
  ok(remindBtn, "12. A: B's 喝水 reminder bubble (with buttons) is up", await text(A, ".lw-bubble"));
  await shot(A, "12-remind-from-B");
  const beforeC = (await got(C)).length;
  // 8c (removal): 记录 views B (an extra pair) when B is removed live (no reload) → it falls back to the current, C
  await A.click('[role=tab][data-tab="history"]');
  await A.click(`#tab-history .hs-pair[data-pair="${idB}"]`);
  const histHas = (t) => A.$eval("#tab-history .history-list", (e, t) => e.textContent.includes(t), t);
  ok(await waitFor(() => histHas(TEXT.b1)), "8c/12. A's 记录 views B (B's archived text)");
  await A.click('[role=tab][data-tab="settings"]');
  await A.click('.pair-row:has(b:text-is("噜妹")) button:text-is("解除这个配对")');
  await A.click('.sheet-card .pair-remove button:text-is("解除")');
  ok(await waitFor(async () => (await pairsOf(A))?.items?.length === 1), "12. A: B removed again (an extra pair: no reload)");
  await A.click('[role=tab][data-tab="history"]');
  ok(await waitFor(async () => await histHas(TEXT.c2) && !(await histHas(TEXT.b1))
    && await A.evaluate(() => document.querySelector("#tab-history .history-switcher")?.hidden === true)),
  "8c/12. removing the viewed pair → 记录 shows the current (C's text, none of B's), no bar with one pair");
  // 马上 / 等会儿 on B's reminder: B is gone, so nothing may be sent (never to C). The bubble must still be up and be
  // answered, else this check would test nothing.
  const btn = (await text(A, ".lw-bubble.show .lw-b-head")).includes("噜妹") && await answerBubble();
  ok(btn, "12. A: the removed pair's reminder bubble is still up and gets answered", await text(A, ".lw-bubble"));
  await sleep(4000);
  const afterC = await got(C);
  ok(afterC.length === beforeC && !afterC.slice(beforeC).some((m) => m.kind === "remind"), "12. A answers the removed pair's reminder from its bubble: nothing reaches C (current)",
    JSON.stringify(afterC.slice(beforeC)));
  ok(!(await got(B)).some((m) => m.kind === "remind" && m.ackOf), "12. and no reply reaches B (removed)");

  // 13. the second tab saw the list change (storage event) and reloaded; nobody holds or waits for B's lock, and B's
  // database was not recreated
  ok(await waitFor(() => A2.evaluate(() => !window.__notReloaded && !!window.__lulu?.pairs).catch(() => false), { timeout: 15_000 }),
    "13. A2 reloaded when A removed B (its pair list was stale)");
  await sleep(2000);
  locks = await lockState();
  ok(![...locks.held, ...locks.pending].some((n) => n === "lulupet-channel:" + idB), "13. no tab holds or waits for the removed B's lock",
    JSON.stringify({ held: locks.held.map((n) => n.replace(idB, "<idB>")), pending: locks.pending.map((n) => n.replace(idB, "<idB>")) }));
  const keptB = await dbState(A, "lulupet-pair-" + idB, whoB);
  ok(keptB.exists && keptB.metaOk && keptB.rows?.some((r) => r.text === TEXT.b1), "13. B's database lulupet-pair-<idB> is kept (archived, still B's record)",
    JSON.stringify({ exists: keptB.exists, metaOk: keptB.metaOk }));
  ok((await pairsOf(A2))?.items?.length === 1, "13. A2 now sees one pair");
  await A2.close();

  // ---- 14. 清除本机设置 with two pairs: every pair's chat history goes with the settings
  await addPairViaUi(A, display1, "lulu");
  ok(await waitFor(async () => (await pairsOf(A))?.items?.length === 2), "14. A: B added again (an extra pair)");
  await waitFor(() => A.evaluate(() => window.__lulu.pairs.list().every((p) => p.st.online)), { timeout: 20_000 });
  await sendText(B, TEXT.b2);
  ok(await waitFor(async () => (await dbState(A, "lulupet-pair-" + idB)).rows?.some((r) => r.text === TEXT.b2), { timeout: 15_000 }), "14. A: B's text is in lulupet-pair-<idB>");
  ok((await dbState(A, "lulupet-pair-" + idB)).rows?.some((r) => r.text === TEXT.b1), "14. A: B's older text (archived since step 9) is still there");
  await A.click('[role=tab][data-tab="settings"]');
  await A.click('button:text-is("改连接设置…")');
  await A.waitForSelector('.sheet-card button:text-is("清除本机设置")');
  const cleared = A.waitForEvent("load", { timeout: 20_000 });
  await A.click('.sheet-card button:text-is("清除本机设置")');   // the confirm dialog is accepted (page.on("dialog"))
  await cleared;
  await A.waitForSelector("#setup-view:not([hidden])", { timeout: 20_000 }).catch(() => {});
  const left = await A.evaluate(async () => ({
    dbs: (await indexedDB.databases()).map((d) => d.name).filter((n) => n === "lulupet" || n.startsWith("lulupet-pair-")),
    keys: Object.keys(localStorage).filter((k) => k === "lulupet.config" || k.startsWith("lulupet.pair.")),
    pairs: JSON.parse(localStorage.getItem("lulupet.pairs") ?? "null")?.items?.length ?? 0,   // the reload's boot writes an empty list
  }));
  ok(left.dbs.length === 0 && left.keys.length === 0 && left.pairs === 0, "14. A after 清除本机设置: no chat history database (lulupet, lulupet-pair-*) and no pair settings left",
    JSON.stringify({ dbs: left.dbs.map((n) => n.replace(idB, "<idB>").replace(idC, "<idC>")), keys: left.keys.map((k) => k.replace(idB, "<idB>")), pairs: left.pairs }));

  // ---- 10. no page errors, no code in any console line
  ok(pageErrors.length === 0, "10. no page errors", pageErrors.slice(0, 6).join(" | "));
  const leaks = consoleLines.filter((l) => SECRETS.some((x) => l.includes(x)));
  ok(leaks.length === 0, `10. no console line (${consoleLines.length} seen) contains either code`, `${leaks.length} line(s)`);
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
