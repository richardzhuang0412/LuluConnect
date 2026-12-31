// Native dialogs and 始终置顶 (windows/dialogs.js + windows/main.js): the pet, the panel and the lounge step down from
// always-on-top while any native dialog is open (they used to cover it), and always come back: after a rejection, only
// after the last of several overlapping dialogs, and with the setting as it is when the dialog closes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Module from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIN = resolve(HERE, "../../windows");
const require = createRequire(import.meta.url);
const { createDialogs } = require(join(WIN, "dialogs.js"));

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

// ---- the helper ----

test("helper: steps down before the dialog opens, comes back after it closes, passes arguments and result through", async () => {
  const log = [];
  const d = deferred();
  const dialogs = createDialogs({ showMessageBox: (...a) => { log.push(["dialog", ...a]); return d.promise; } }, () => log.push(["change", dialogs.isOpen()]));
  assert.equal(dialogs.isOpen(), false);
  const p = dialogs.showMessageBox({ message: "x" });
  assert.deepEqual(log, [["change", true], ["dialog", { message: "x" }]]);
  d.resolve({ response: 1 });
  assert.deepEqual(await p, { response: 1 });
  assert.deepEqual(log.at(-1), ["change", false]);
});

test("helper: a rejected dialog and one that throws both come back, and the error still reaches the caller", async () => {
  const seen = [];
  const dialogs = createDialogs({
    showMessageBox: async () => { throw new Error("rejected"); },
    showErrorBox: () => { throw new Error("thrown"); },
  }, () => seen.push(dialogs.isOpen()));
  await assert.rejects(dialogs.showMessageBox({}), /rejected/);
  assert.throws(() => dialogs.showErrorBox("a", "b"), /thrown/);
  assert.deepEqual(seen, [true, false, true, false]);
});

test("helper: two overlapping dialogs: back only after the last one, whichever closes first", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const ds = [deferred(), deferred()], seen = [];
    let i = 0;
    const dialogs = createDialogs({ showMessageBox: () => ds[i++].promise }, () => seen.push(dialogs.isOpen()));
    const ps = [dialogs.showMessageBox({}), dialogs.showMessageBox({})];
    ds[order[0]].resolve({ response: 0 }); await ps[order[0]];
    assert.equal(dialogs.isOpen(), true);
    ds[order[1]].reject(new Error("x")); await assert.rejects(ps[order[1]]);
    assert.equal(dialogs.isOpen(), false);
    assert.deepEqual(seen, [true, false], "told only about the first opening and the last closing");
  }
});

// ---- main.js: what the windows really get ----

const rec = { ipcOn: new Map(), ipcHandle: new Map(), boxes: [] };
class FakeBrowserWindow {
  constructor(opts) {
    this.opts = opts; this.top = !!opts.alwaysOnTop; this.ev = {}; this.wc = {};
    this.webContents = { on: (n, fn) => { this.wc[n] = fn; }, setWindowOpenHandler: (fn) => { this.open = fn; }, send() {} };
  }
  static fromWebContents() { return null; }
  on(n, fn) { this.ev[n] = fn; } once(n, fn) { this.ev[n] = fn; }
  setAlwaysOnTop(on, level) { this.top = on; this.level = level; this.sent = (this.sent ?? 0) + 1; }
  isAlwaysOnTop() { return this.top; }
  isDestroyed() { return false; } isVisible() { return true; } isMinimized() { return false; }
  loadURL() {} removeMenu() {} setMenuBarVisibility() {} setIgnoreMouseEvents() {} setSkipTaskbar() {} setShape() {}
  show() {} showInactive() {} focus() {} setBounds() {} getBounds() { return { x: 0, y: 0, width: 220, height: 250 }; }
}
let userData, main;
const page = { senderFrame: { url: "" }, sender: {} };
const setTop = (on) => rec.ipcHandle.get("desktop:setPrefs")(page, { alwaysOnTop: on });
const box = () => { const p = main.dialogs.showMessageBox({}); return { p, ...rec.boxes.at(-1) }; };

before(() => {
  userData = mkdtempSync(join(tmpdir(), "lulupet-win-dialogs-"));
  const wa = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const electron = {
    app: {
      isPackaged: false, setName() {}, setPath() {}, getPath: () => userData, requestSingleInstanceLock: () => true,
      on() {}, whenReady: () => new Promise(() => {}), quit() {}, exit() {}, getVersion: () => "0.0.0", setAppUserModelId() {},
      setLoginItemSettings() {}, getLoginItemSettings: () => ({}),
    },
    BrowserWindow: FakeBrowserWindow,
    Tray: class { setContextMenu() {} setToolTip() {} on() {} },
    Menu: { buildFromTemplate: (t) => ({ t }), setApplicationMenu() {} },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    globalShortcut: { register() {}, unregisterAll() {} },
    ipcMain: { on: (n, fn) => rec.ipcOn.set(n, fn), handle: (n, fn) => rec.ipcHandle.set(n, fn) },
    screen: { getPrimaryDisplay: () => wa, getDisplayMatching: () => wa, getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    shell: { openExternal() {}, readShortcutLink() {}, writeShortcutLink() {} },
    powerMonitor: { getSystemIdleTime: () => 0 },
    dialog: { showErrorBox() {}, showMessageBox: () => { const d = deferred(); rec.boxes.push(d); return d.promise; } },
    session: { defaultSession: {} },
    clipboard: { writeText() {} },
  };
  const orig = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : orig.call(this, request, ...rest); };
  try { main = require(join(WIN, "main.js")); } finally { Module._load = orig; }
});
after(() => { if (userData) rmSync(userData, { recursive: true, force: true }); });

test("main.js: pet, panel and lounge step down for a dialog and return (also after a rejection, also when overlapping)", async () => {
  const pet = main.createMainWindow();
  const panel = new FakeBrowserWindow({});
  pet.wc["did-create-window"](panel);
  const lounge = main.createLoungeWindow();
  const tops = () => [pet.top, panel.top, lounge.top];
  assert.deepEqual(tops(), [true, true, true]);
  const a = box();
  assert.deepEqual(tops(), [false, false, false]);
  const b = box();
  a.reject(new Error("x")); await assert.rejects(a.p);
  assert.deepEqual(tops(), [false, false, false], "the second dialog is still open");
  b.resolve({ response: 0 }); await b.p;
  assert.deepEqual(tops(), [true, true, true]);
  assert.equal(pet.level, "screen-saver");
});

test("main.js: 始终置顶 toggled while a dialog is open: nothing jumps over the dialog, the new choice counts once it closes", async () => {
  const pet = main.createMainWindow();
  let d = box();
  const sent = pet.sent;
  setTop(false); assert.equal(pet.top, false);
  setTop(true); assert.equal(pet.top, false, "on again, but not over the open dialog");
  assert.equal(pet.sent, sent, "'not on top' is not sent again: GNOME raises the window for it, over the dialog (seen in the VM)");
  d.resolve({}); await d.p;
  assert.equal(pet.top, true);
  d = box();
  setTop(false);
  d.resolve({}); await d.p;
  assert.equal(pet.top, false, "turned off meanwhile: stays off");
  setTop(true); assert.equal(pet.top, true);
});

test("main.js: windows opened while a dialog is open start below it and go on top afterwards", async () => {
  const d = box();
  const pet = main.createMainWindow();
  const panel = new FakeBrowserWindow(pet.open({ url: "", frameName: "lulu-panel", features: "" }).overrideBrowserWindowOptions);
  pet.wc["did-create-window"](panel);
  assert.deepEqual([pet.top, panel.top], [false, false]);
  d.resolve({}); await d.p;
  assert.deepEqual([pet.top, panel.top], [true, true]);
});

test("main.js: leaving / entering the setup card while a dialog is open keeps the rule", async () => {
  const pet = main.createMainWindow();
  const mode = (m) => rec.ipcOn.get("desktop:setWindowMode")(page, m);
  mode("setup");
  const d = box();
  mode("pet"); assert.equal(pet.top, false);
  d.resolve({}); await d.p;
  assert.equal(pet.top, true);
  mode("setup");
  const e = box(); e.resolve({}); await e.p;
  assert.equal(pet.top, false, "the setup card is never on top");
  mode("pet");
});

test("main.js: every dialog goes through the helper, except the second-instance notice (that process has no windows)", () => {
  const src = readFileSync(join(WIN, "main.js"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.deepEqual([...src.matchAll(/(?<![\w.])dialog\.(\w+)/g)].map((m) => m[1]), ["showMessageBoxSync"]);
  assert.match(src, /createUpdater\(\{\s*net, dialog: dialogs,/);
});
