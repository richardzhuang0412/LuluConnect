// GitHub issue #7 「鼠标拖拽后，桌宠会变大」 (Windows, fractional display scaling): dragging the pet moves the window with
// position-only window.moveTo; the main process used to fill in the size from getBounds() and setBounds() it back. At
// 125% / 150% Chromium converts DIP <-> physical pixels with enclosing rounding in both directions, so the size read back
// is 1-2 DIP bigger than the one set, depending on where the window is — every drag step grew the window.
// windows/pet-bounds.js keeps the intended size instead. The model below is Chromium's ScreenWin conversion
// (gfx::ScaleToEnclosingRect for DIPToScreenRect and ScreenToDIPRect).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIN = resolve(HERE, "../../windows");
const require = createRequire(import.meta.url);
const { createBoundsKeeper, TOLERANCE } = require(join(WIN, "pet-bounds.js"));

const enclosing = (r, s) => {
  const x0 = Math.floor(r.x * s + 1e-9), y0 = Math.floor(r.y * s + 1e-9);
  const x1 = Math.ceil((r.x + r.width) * s - 1e-9), y1 = Math.ceil((r.y + r.height) * s - 1e-9);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};
/** A window on a display at `scale`: setBounds takes DIP, stores physical px; getBounds converts back. */
function fakeWindow(scale, b) {
  let px = enclosing(b, scale);
  return {
    getBounds: () => enclosing(px, 1 / scale),
    setBounds(d) { px = enclosing(d, scale); },
  };
}
/** The main process's desktop:setBounds handler as it was before the fix. */
function oldHandler(win, bounds) {
  const cur = win.getBounds();
  win.setBounds({
    x: Number.isFinite(bounds.x) ? Math.round(bounds.x) : cur.x,
    y: Number.isFinite(bounds.y) ? Math.round(bounds.y) : cur.y,
    width: Number.isFinite(bounds.width) && bounds.width > 40 ? Math.round(bounds.width) : cur.width,
    height: Number.isFinite(bounds.height) && bounds.height > 40 ? Math.round(bounds.height) : cur.height,
  });
}
/** Drag: the renderer's dragWindow sends moveTo(from + delta) for each pointermove. */
function drag(win, handle, steps = 300) {
  const from = win.getBounds();
  for (let i = 1; i <= steps; i++) handle(win, { x: from.x + i, y: from.y - Math.round(i / 3) });
  return win.getBounds();
}

test("model: the old read-modify-write grows the window while dragging at 125% / 150% (the bug)", () => {
  for (const scale of [1.25, 1.5, 1.75]) {
    const win = fakeWindow(scale, { x: 1500, y: 700, width: 220, height: 250 });
    const end = drag(win, oldHandler);
    assert.ok(end.width > 220 + 40 || end.height > 250 + 40, `${scale}: grew to ${end.width}x${end.height}`);
  }
});

test("dragging keeps the pet window's size at any scale (issue #7)", () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25]) {
    const keeper = createBoundsKeeper();
    const win = fakeWindow(scale, { x: 1500, y: 700, width: 220, height: 250 });
    const handle = (w, req) => w.setBounds(keeper.resolve(w.getBounds(), req));
    handle(win, { width: 220, height: 250 });   // petmode.js place(): resizeTo + moveTo
    let worst = 0;
    const from = win.getBounds();
    for (let i = 1; i <= 600; i++) {
      handle(win, { x: from.x + i, y: from.y - Math.round(i / 3) });
      const b = win.getBounds();
      worst = Math.max(worst, Math.abs(b.width - 220), Math.abs(b.height - 250));
    }
    assert.ok(worst <= 2, `${scale}: size stays within rounding (off by ${worst})`);
    assert.deepEqual(keeper.size, { width: 220, height: 250 });
  }
});

test("at 100% (and on Linux, where get == set) the handler does exactly what it did before", () => {
  const keeper = createBoundsKeeper();
  const cur = { x: 10, y: 20, width: 300, height: 280 };
  assert.deepEqual(keeper.resolve(cur, { x: 50.4, y: 60.6 }), { x: 50, y: 61, width: 300, height: 280 });
  assert.deepEqual(keeper.resolve(cur, { width: 320.2, height: 30 }), { x: 10, y: 20, width: 320, height: 280 }, "a too small height is ignored");
  assert.deepEqual(keeper.resolve(cur, {}), { x: 10, y: 20, width: 300, height: 280 });
  assert.deepEqual(keeper.resolve(cur, { x: NaN, y: Infinity, width: 400, height: 300 }), { x: 10, y: 20, width: 400, height: 300 });
});

test("a size changed elsewhere (user drags the border, DPI change) is taken over, not undone", () => {
  const keeper = createBoundsKeeper();
  keeper.resolve({ x: 0, y: 0, width: 420, height: 600 }, { width: 420, height: 600 });
  // rounding drift: put back
  assert.deepEqual(keeper.resolve({ x: 0, y: 0, width: 422, height: 601 }, { x: 5, y: 5 }), { x: 5, y: 5, width: 420, height: 600 });
  // a real resize: kept, and remembered from now on
  assert.deepEqual(keeper.resolve({ x: 0, y: 0, width: 420 + TOLERANCE + 30, height: 640 }, { x: 6, y: 6 }), { x: 6, y: 6, width: 454, height: 640 });
  assert.deepEqual(keeper.size, { width: 454, height: 640 });
});

test("main.js: every pet-window setBounds goes through the keeper", () => {
  const src = readFileSync(join(WIN, "main.js"), "utf8");
  assert.match(src, /require\("\.\/pet-bounds"\)/);
  assert.equal(src.match(/mainWin\.setBounds\(/g).length, 1, "the only mainWin.setBounds is the one in setMainBounds");
  assert.match(src, /mainWin\.setBounds\(petBounds\.resolve\(mainWin\.getBounds\(\), bounds\)\)/);
  const handler = src.slice(src.indexOf('ipcMain.on("desktop:setBounds"'), src.indexOf('ipcMain.on("desktop:getBoundsSync"'));
  assert.match(handler, /setMainBounds\(/);
  assert.doesNotMatch(handler, /cur\.width|cur\.height/, "the size is not read back and written again");
});

test("「放回右下角」 only moves the window (no size read back and written again)", () => {
  const early = readFileSync(join(WIN, "renderer/desktop-early.js"), "utf8");
  const block = early.slice(early.indexOf('payload.type === "placeCorner"'), early.indexOf('payload.type === "prefsChanged"'));
  assert.match(block, /api\.setBounds\(\{ x, y \}\)/);
});
