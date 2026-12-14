// Windows / Linux tray 「和谁玩」: windows/main.js under a stand-in for `electron` (same harness as linux-desktop.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Module from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const ipcOn = new Map();
let home, main;

before(() => {
  home = mkdtempSync(join(tmpdir(), "lulupet-winpairs-home-"));
  process.env.XDG_CONFIG_HOME = join(home, ".config");
  delete process.env.APPIMAGE;
  process.argv.push("--ozone-platform=x11");
  Object.defineProperty(process, "platform", { value: "linux" });
  process.resourcesPath = ROOT;
  class FakeBrowserWindow {
    constructor() { this.webContents = { on() {}, setWindowOpenHandler() {}, send() {} }; }
    static fromWebContents() { return null; }
    on() {} once() {} loadURL() {} removeMenu() {} setMenuBarVisibility() {} setAlwaysOnTop() {} isDestroyed() { return false; }
  }
  const electron = {
    app: { isPackaged: true, setName() {}, getPath: (k) => (k === "home" ? home : join(home, ".config")), setPath() {}, setDesktopName() {},
      commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}),
      quit() {}, exit() {}, getVersion: () => "0.0.0", setAppUserModelId() {}, setLoginItemSettings() {}, getLoginItemSettings: () => ({}) },
    BrowserWindow: FakeBrowserWindow,
    Tray: class { setContextMenu() {} setToolTip() {} on() {} },
    Menu: { buildFromTemplate: (t) => ({ t }), setApplicationMenu() {} },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    globalShortcut: { register() {}, unregisterAll() {} },
    ipcMain: { on: (n, fn) => ipcOn.set(n, fn), handle() {} },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }), getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    shell: { openExternal() {} }, powerMonitor: { getSystemIdleTime: () => 0 }, dialog: { showErrorBox() {} },
    session: { defaultSession: {} }, clipboard: { writeText() {} },
  };
  const orig = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : orig.call(this, request, ...rest); };
  try { main = require(join(ROOT, "windows", "main.js")); } finally { Module._load = orig; }
});
after(() => { if (home) rmSync(home, { recursive: true, force: true }); });

const update = (info) => ipcOn.get("desktop:updateTray")({}, info);
const labels = () => main.trayTemplate().map((i) => i.label ?? "-");
const P = (n, o = {}) => ({ id: `pairid${n}abcd`, name: `P${n}`, online: false, unread: 0, current: false, ...o });

test("trayTemplate: 0 / 1 pair → no 和谁玩 (template equal to today's)", () => {
  update({ partnerLine: "", unread: 0, solo: false });
  const base = main.trayTemplate().map((i) => i.label ?? "-");
  assert.ok(!base.includes("👥 和谁玩"));
  update({ partnerLine: "", unread: 0, solo: false, pairs: [] });
  assert.deepEqual(labels(), base);
  update({ partnerLine: "", unread: 0, solo: false, pairs: [P(1, { current: true })] });
  assert.deepEqual(labels(), base);
  update({ partnerLine: "", unread: 0, solo: false, pairs: [{ id: "primary", name: "x", current: true }, P(2)] });
  assert.deepEqual(labels(), base, "the in-memory fallback id 'primary' is dropped, leaving 1 pair");
});

test("trayTemplate: solo never shows 和谁玩 even with pairs", () => {
  update({ partnerLine: "", unread: 0, solo: true, pairs: [P(1), P(2)] });
  assert.ok(!labels().includes("👥 和谁玩"));
});

test("trayTemplate: 3 pairs → 和谁玩 after the status label, 3 radios, current checked, 添加配对…", () => {
  update({ partnerLine: "", unread: 0, solo: false, pairs: [P(1), P(2, { online: true, unread: 3, current: true }), P(3)] });
  const t = main.trayTemplate();
  assert.equal(t[1].label, "👥 和谁玩");
  const sub = t[1].submenu;
  assert.deepEqual(sub.slice(0, 3).map((i) => [i.label, i.type, i.checked]), [["P1", "radio", false], ["P2 ●（3）", "radio", true], ["P3", "radio", false]]);
  assert.equal(sub[3].type, "separator");
  assert.equal(sub[4].label, "添加配对…");
  assert.equal(typeof sub[0].click, "function");
});

test("cleanTrayPairs drops bad ids / long names, caps 5", () => {
  const c = main.cleanTrayPairs;
  assert.equal(c("x"), null);
  assert.equal(c(null), null);
  const out = c([
    { id: "abcdefgh1", name: "n".repeat(50), online: 1, unread: 500, current: "yes" },
    { id: "short", name: "a" }, { id: "UPPERCASE1", name: "a" }, { id: "primary", name: "a" }, { id: "../etc/passwd1", name: "a" },
    { id: "abcdefgh2", name: 5 }, null, "str",
    { id: "abcdefgh3", name: "ok", unread: -4.7 }, { id: "abcdefgh4", name: "ok", unread: 2.9 },
    { id: "abcdefgh5", name: "e" }, { id: "abcdefgh6", name: "f" }, { id: "abcdefgh7", name: "g" },
  ]);
  assert.equal(out.length, 5);
  assert.deepEqual(out[0], { id: "abcdefgh1", name: "n".repeat(20), online: true, unread: 99, current: true });
  assert.equal(out[1].unread, 0);
  assert.equal(out[2].unread, 2);
  assert.ok(out.every((p) => /^[a-z0-9]{8,40}$/.test(p.id)));
  assert.equal(c(Array.from({ length: 20 }, (_, i) => P(i))).length, 5);
});

test("desktop:updateTray stores only cleaned pairs", () => {
  update({ partnerLine: "", unread: 0, solo: false, pairs: [P(1), P(2), { id: "<script>", name: "x" }] });
  assert.equal(main.trayTemplate()[1].submenu.filter((i) => i.type === "radio").length, 2);
});

// Windows / Linux seat.js (windows/renderer/desktop-seat.js, swapped in for web/js/core/seat.js) with several pairs: the
// local 设置 → 我 identity and the Mac check belong to the primary pair; another pair publishes the mode it was added with.
test("desktop seat.js: an extra pair never publishes the Windows-local mode, and never feeds the primary's Mac check", async () => {
  const { readFileSync, cpSync, copyFileSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const OVERRIDES = JSON.parse(readFileSync(join(ROOT, "windows", "overrides.json"), "utf8"));
  const tmp = mkdtempSync(join(tmpdir(), "lulupet-winseat-"));
  const realStorage = globalThis.localStorage, realFetch = globalThis.fetch;
  try {
    for (const d of ["core", "net"]) cpSync(join(ROOT, "web", "js", d), join(tmp, "js", d), { recursive: true });
    copyFileSync(join(ROOT, "windows", "renderer", OVERRIDES["/js/core/seat.js"]), join(tmp, "js/core/seat.js"));
    const m = new Map(Object.entries({
      "lulupet.config": JSON.stringify({ databaseURL: "https://lulu-test.firebaseio.com", pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", seat: "lulu" }),
      "lulupet.winIdentity": JSON.stringify({ character: "lulu", mode: "couple" }),
    }));
    globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    globalThis.fetch = async () => new Response("null", { status: 200, headers: { "content-type": "application/json" } });   // no devices: no Mac
    const seat = await import(pathToFileURL(join(tmp, "js/core/seat.js")).href);
    const web = { device: "web-other", mode: "friend", lastSeen: Date.now() };
    // the primary on a Windows-only seat: once checked (no Mac), the local 设置 → 我 mode wins, as before
    seat.adoptIdentity(web, "lulu", {}, { character: "lulu" });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(seat.adoptIdentity(web, "lulu", {}, { character: "lulu" }).mode, "couple", "primary: Windows-local mode");
    // a friend pair added from this profile: its own mode, never the Windows-local 情侣
    assert.equal(seat.adoptIdentity(null, "lulu", {}, { character: "lulu", mode: "friend", extra: true }).mode, "friend");
    assert.equal(seat.adoptIdentity({ device: "web-x", lastSeen: 1 }, "lumei", {}, { character: "lulu", mode: "friend", extra: true }).mode, "friend");
    // a Mac on my seat in that other pair does not mark the primary's seat as "Mac on seat"
    seat.adoptIdentity({ device: "6F1C0D2A-0000-4000-8000-00000000AAAA", lastSeen: Date.now(), mode: "couple" }, "lulu", {}, { mode: "friend", extra: true });
    assert.equal(seat.seatRowText("噜噜"), "噜噜座", "the primary's seat still has no Mac");
    assert.equal(seat.adoptIdentity(web, "lulu", {}, { character: "lulu" }).mode, "couple", "primary: still the Windows-local mode");
    assert.equal(m.get("lulupet.winSeatMac"), undefined);
  } finally {
    globalThis.localStorage = realStorage;
    globalThis.fetch = realFetch;
    rmSync(tmp, { recursive: true, force: true });
  }
});
