// windows/storage-flush.js + its wiring in the desktop client (Windows / Linux Electron): localStorage (the pet's
// position, lulupet.petWindow) is written to disk soon after the window stops moving, right away after 「放回右下角」, and
// again before quitting / at session end — Chromium otherwise holds the write back for 5 s up to about a minute, and a
// logout that ends the process abruptly lost it (Fedora KDE test, design/linux-fedora/README.md).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Module from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const WIN = join(ROOT, "windows");
const require = createRequire(import.meta.url);
const { createStorageFlusher, SETTLE_MS, FOLLOW_UP_MS } = require(join(WIN, "storage-flush.js"));

function fakeTimers() {
  let t = 0, seq = 0;
  const q = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; q.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id) => { q.delete(id); },
    advance(ms) {
      t += ms;
      for (const [id, e] of [...q].sort((a, b) => a[1].at - b[1].at)) if (e.at <= t) { q.delete(id); e.fn(); }
    },
    get size() { return q.size; },
  };
}

test("soon(): one flush after the window stops moving (a drag = many moves = one write)", () => {
  const ft = fakeTimers();
  let n = 0;
  const f = createStorageFlusher({ flush: () => n++, setTimeout: ft.setTimeout, clearTimeout: ft.clearTimeout });
  for (let i = 0; i < 20; i++) { f.soon(); ft.advance(50); }
  assert.equal(n, 0, "still moving: nothing written yet");
  assert.equal(ft.size, 1, "only one timer pending");
  assert.ok(f.pending);
  ft.advance(SETTLE_MS);
  assert.equal(n, 1);
  assert.equal(f.pending, false);
  ft.advance(10 * SETTLE_MS);
  assert.equal(n, 1, "no extra writes when nothing moves");
});

test("settle time leaves room for the renderer's own 300 ms remember() after a drag", () => {
  assert.ok(SETTLE_MS > 300 && SETTLE_MS <= 3000, `${SETTLE_MS}`);
});

test("now(): flushes at once, then once more shortly after (the renderer's write may still be on its way)", () => {
  const ft = fakeTimers();
  let n = 0;
  const f = createStorageFlusher({ flush: () => n++, setTimeout: ft.setTimeout, clearTimeout: ft.clearTimeout });
  f.now();
  assert.equal(n, 1, "right away");
  ft.advance(FOLLOW_UP_MS);
  assert.equal(n, 2, "follow-up");
  ft.advance(10 * SETTLE_MS);
  assert.equal(n, 2, "and that's all");
  assert.ok(FOLLOW_UP_MS >= 100 && FOLLOW_UP_MS < SETTLE_MS);
});

test("now() keeps a pending soon() instead of adding a second timer (放回右下角 = a move, then the flush request)", () => {
  const ft = fakeTimers();
  let n = 0;
  const f = createStorageFlusher({ flush: () => n++, setTimeout: ft.setTimeout, clearTimeout: ft.clearTimeout });
  f.soon();                 // setBounds moved the window …
  f.now();                  // … then the renderer asks to flush right after localStorage.setItem
  assert.equal(n, 1);
  assert.equal(ft.size, 1);
  ft.advance(SETTLE_MS);
  assert.equal(n, 2, "the trailing flush still happens");
  ft.advance(10 * SETTLE_MS);
  assert.equal(n, 2);
});

test("a failing flush is logged, never thrown (quit / IPC paths must not break)", () => {
  const logs = [];
  const f = createStorageFlusher({ flush: () => { throw new Error("boom"); }, log: (m) => logs.push(m), setTimeout, clearTimeout });
  assert.doesNotThrow(() => f.now());
  assert.match(logs[0], /boom/);
});

// ---- wiring in windows/main.js (loaded under a stand-in for `electron`) ----

const rec = { appOn: new Map(), ipcOn: new Map(), flushes: 0 };
let userData;
before(() => {
  userData = mkdtempSync(join(tmpdir(), "lulupet-flush-"));
  const electron = {
    app: {
      isPackaged: false, setName() {}, setPath() {}, getPath: () => userData, requestSingleInstanceLock: () => true,
      on: (ev, fn) => rec.appOn.set(ev, fn), whenReady: () => new Promise(() => {}), quit() {}, exit() {}, getVersion: () => "0.0.0",
      setAppUserModelId() {}, setLoginItemSettings() {}, getLoginItemSettings: () => ({}),
    },
    BrowserWindow: class { static fromWebContents() { return null; } },
    Tray: class {}, Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    globalShortcut: { register() {}, unregisterAll() {} },
    ipcMain: { on: (n, fn) => rec.ipcOn.set(n, fn), handle() {} },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
    shell: { openExternal() {} }, powerMonitor: { getSystemIdleTime: () => 0 }, dialog: { showErrorBox() {} },
    session: { defaultSession: { flushStorageData: () => { rec.flushes++; } } },
    clipboard: { writeText() {} }, Notification: class { static isSupported() { return false; } },
  };
  const orig = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : orig.call(this, request, ...rest); };
  try { require(join(WIN, "main.js")); } finally { Module._load = orig; }
});
after(() => { if (userData) rmSync(userData, { recursive: true, force: true }); });

test("main.js: before-quit (SIGTERM ends up here too), session-end and the renderer's request all flush right away", () => {
  for (const ev of ["before-quit", "session-end"]) {
    const n = rec.flushes;
    assert.ok(rec.appOn.get(ev), `app.on("${ev}")`);
    rec.appOn.get(ev)();
    assert.equal(rec.flushes, n + 1, ev);
  }
  const n = rec.flushes;
  rec.ipcOn.get("desktop:flushStorage")({});
  assert.equal(rec.flushes, n + 1, "desktop:flushStorage");
});

test("main.js: the pet window flushes once it has stopped moving; 放回右下角 asks for a flush after saving", () => {
  const main = readFileSync(join(WIN, "main.js"), "utf8");
  assert.match(main, /win\.on\("move", \(\) => storageFlush\.soon\(\)\)/);
  assert.match(readFileSync(join(WIN, "preload.js"), "utf8"), /flushStorage\(\) \{\s*ipcRenderer\.send\("desktop:flushStorage"\);/);
  const early = readFileSync(join(WIN, "renderer", "desktop-early.js"), "utf8");
  const block = early.slice(early.indexOf('payload.type === "placeCorner"'), early.indexOf('payload.type === "prefsChanged"'));
  const save = block.indexOf('localStorage.setItem("lulupet.petWindow"');
  const flush = block.indexOf("api.flushStorage");
  assert.ok(save > 0 && flush > save, "flush after the position is written");
});
