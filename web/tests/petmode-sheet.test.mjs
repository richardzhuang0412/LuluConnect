// 发给谁？ in 桌宠模式 (js/ui/petmode.js hostSheet, multi-pair phase 2): the sheet opens in the panel window. An open
// panel is left as it is (its tab, its size); only the small 传话 window grows so the sheet's rows fit, and shrinks back
// after the answer. No panel up → the small 传话 window opens, grown. A fake window / popup, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";

const el = () => ({ classList: { toggle() {}, add() {}, remove() {} }, append() {}, insertBefore() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {}, dataset: {}, style: {} });
globalThis.document = { createElement: () => el(), createTextNode: () => ({}), body: el(), addEventListener() {} };
globalThis.Node = class {};
globalThis.location = new URL("http://localhost/");
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

function makePopup(log) {
  const doc = { title: "", documentElement: {}, head: el(), body: el(), createElement: () => el(), addEventListener() {} };
  return {
    closed: false, document: doc, outerWidth: 0, outerHeight: 0, innerWidth: 0, innerHeight: 0, screenX: 0, screenY: 600,
    focus() { log.push("focus"); }, close() { this.closed = true; },
    listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; },
    closeByHand() { this.closed = true; this.listeners.pagehide?.(); },   // the OS ✕: the page goes, no answer
    resizeTo(w, hh) { this.outerWidth = this.innerWidth = w; this.outerHeight = this.innerHeight = hh; log.push(`resize ${w}x${hh}`); },
    moveTo() {},
  };
}
const opened = [];
let popupsBlocked = false;
globalThis.window = {
  outerWidth: 220, innerWidth: 220, outerHeight: 250, innerHeight: 250, screenX: 1000, screenY: 600,
  screen: { availWidth: 1440, availHeight: 900 },
  open(_u, _n, features) {
    if (popupsBlocked) return null;
    const log = [];
    const w = makePopup(log);
    const m = /width=(\d+),height=(\d+)/.exec(features);
    w.resizeTo(+m[1], +m[2]);
    opened.push({ w, log, features });
    return w;
  },
  resizeTo() {}, moveTo() {}, addEventListener() {},
};

const { createPetMode } = await import("../js/ui/petmode.js");
const { COMPACT, COMPACT_ALL, PANEL } = await import("../js/ui/petwindow-math.js");

function make() {
  const tabs = [];
  const pm = createPetMode({
    world: { on() {}, setDragWindow() {} }, panel: { parentNode: el(), nextSibling: null },
    compose: { focus() {}, setCompact() {}, isExpanded: () => false }, selectTab: (t) => tabs.push(t),
    backdrop: { attach() {} }, scale: () => 1, setDocHost() {},
  });
  return { pm, tabs };
}
const size = (w) => `${w.innerWidth}x${w.innerHeight}`;

test("no panel up: the small 传话 window opens, tall enough for the rows; it closes after the answer", () => {
  opened.length = 0;
  const { pm, tabs } = make();
  const done = pm.hostSheet();
  assert.equal(opened.length, 1);
  const { w } = opened[0];
  assert.equal(size(w), `${COMPACT_ALL.width}x${COMPACT_ALL.height}`, "not the 214-px 传话 strip");
  assert.deepEqual(tabs, ["compose"]);
  done();
  assert.equal(w.closed, true, "it was opened only for the question");
  done();
  assert.equal(opened.length, 1, "a second done() changes nothing");
});

test("the full panel is open (any tab): it stays as it is — no tab switch, no resize", () => {
  opened.length = 0;
  const { pm, tabs } = make();
  pm.openPanel("settings");
  const { w, log } = opened[0];
  assert.equal(size(w), `${PANEL.width}x${PANEL.height}`);
  tabs.length = 0; log.length = 0;
  const done = pm.hostSheet();
  assert.equal(opened.length, 1, "no new window");
  assert.deepEqual(tabs, [], "still on 设置");
  assert.ok(!log.some((l) => l.startsWith("resize")), "not shrunk to the 传话 strip");
  assert.ok(log.includes("focus"), "the panel window gets the keys");
  done();
  assert.equal(size(w), `${PANEL.width}x${PANEL.height}`);
});

test("the small 传话 window is open: it grows for the sheet and shrinks back; a replacing sheet keeps it grown", () => {
  opened.length = 0;
  const { pm } = make();
  pm.openPanel("compose", { compact: true });
  const { w } = opened[0];
  assert.equal(size(w), `${COMPACT.width}x${COMPACT.height}`);
  const first = pm.hostSheet();
  assert.equal(size(w), `${COMPACT_ALL.width}x${COMPACT_ALL.height}`);
  const second = pm.hostSheet();   // a second send replaces the first sheet
  first();
  assert.equal(size(w), `${COMPACT_ALL.width}x${COMPACT_ALL.height}`, "the second sheet is still up");
  second();
  assert.equal(size(w), `${COMPACT.width}x${COMPACT.height}`);
});

test("no panel up: the small window opened for 发给谁？ closes after the answer", () => {
  opened.length = 0;
  const { pm } = make();
  const unhost = pm.hostSheet();
  assert.equal(opened.length, 1);
  const second = pm.hostSheet();   // a replacing sheet keeps the window up until the last one is answered
  unhost();
  assert.equal(opened.at(-1).w.closed, false);
  second();
  assert.equal(opened.at(-1).w.closed, true);
});

test("a popup already open before 发给谁？ is still open after the answer", () => {
  opened.length = 0;
  const { pm } = make();
  pm.openPanel("compose", { compact: true });
  const unhost = pm.hostSheet();
  assert.equal(opened.length, 1, "no new window");
  unhost();
  assert.equal(opened.at(-1).w.closed, false);
});

test("the question's window closed by hand: a panel the user opens later is not closed by a later answer", () => {
  opened.length = 0;
  const { pm } = make();
  const unhost = pm.hostSheet();
  const first = opened.at(-1).w;
  first.closeByHand();   // ✕ instead of answering
  unhost();              // the sheet goes with it
  pm.openPanel("compose");   // the user opens the panel (double-click)
  assert.equal(opened.length, 2);
  const mine = opened.at(-1).w;
  const again = pm.hostSheet();   // ❤️ / a reminder from the pet: 发给谁？ in that window
  assert.equal(opened.length, 2, "no new window");
  again();
  assert.equal(mine.closed, false, "the user's own window stays");
});

test("popups blocked (the panel under the pet): folded away and opened again by hand, the answer leaves it up", () => {
  opened.length = 0;
  popupsBlocked = true;
  try {
    const { pm } = make();
    const unhost = pm.hostSheet();   // falls back to the inline panel
    assert.equal(opened.length, 0);
    assert.equal(pm.panelOpen(), true);
    pm.togglePanel();   // the user folds it away …
    pm.togglePanel();   // … and opens it again: now it is the user's own panel
    assert.equal(pm.panelOpen(), true);
    unhost();
    assert.equal(pm.panelOpen(), true, "the user's panel stays up");
    pm.closeInline();
  } finally { popupsBlocked = false; }
});
