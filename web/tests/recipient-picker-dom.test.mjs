// 发给谁？ in the window the send came from (js/ui/recipient-picker.js pickRecipient({doc}) / sheetHost): a send from
// the 置顶小窗 (Document PiP) opens the sheet in the PiP document, its keys answer there, and closing the PiP answers
// null. A tiny two-document DOM, as pairs-section.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";

class Node {}
class Text extends Node { constructor(t) { super(); this.data = String(t); } get textContent() { return this.data; } }
class Target extends Node {
  constructor() { super(); this.listeners = {}; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] ?? []).filter((f) => f !== fn); }
  fire(t, ev = {}) {
    const e = { key: ev.key, repeat: false, target: this, preventDefault() {}, stopPropagation() {}, ...ev };
    for (const fn of [...(this.listeners[t] ?? [])]) fn(e);
    return e;
  }
}
class El extends Target {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase(); this.childNodes = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.style = {};
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c), toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)), _set: cls };
  }
  set className(v) { this.classList._set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c)); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  append(...n) { for (const c of n) { const x = c instanceof Node ? c : new Text(c); if (x instanceof El) x.parent = this; this.childNodes.push(x); } }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  remove() { if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((c) => c !== this); this.parent = null; }
  focus() { let d = this; while (d.parent) d = d.parent; if (d.doc) d.doc.activeElement = this; }
  get children() { return this.childNodes.filter((c) => c instanceof El); }
  set textContent(v) { this.childNodes = [new Text(v)]; }
  get textContent() { return this.childNodes.map((c) => c.textContent ?? "").join(""); }
  replaceWith(n) { const p = this.parent; const i = p.childNodes.indexOf(this); n.parent = p; p.childNodes[i] = n; this.parent = null; }
  scrollIntoView(o) { scrolled.push([this.dataset.pair, o]); }
  closest(sel) { for (let n = this; n instanceof El; n = n.parent) if (n.matches(sel)) return n; return null; }
  matches(sel) {
    const attr = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel);
    if (attr) return this.attrs[attr[1]] === attr[2];
    return sel.split(".").filter(Boolean).every((c) => this.classList.contains(c)) && sel.startsWith(".")
      || sel.toUpperCase() === this.tagName;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.childNodes) if (c instanceof El) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
function makeDoc({ focused = false, hidden = false } = {}) {
  const doc = new Target();
  doc.view = new Target();
  doc.defaultView = doc.view;
  doc.body = new El("body");
  doc.body.doc = doc;
  doc.activeElement = doc.body;
  doc.hidden = hidden;
  doc.hasFocus = () => focused;
  doc.createElement = (t) => new El(t);
  doc.createTextNode = (t) => new Text(t);
  return doc;
}
const scrolled = [];
globalThis.Node = Node;
const main = makeDoc();
globalThis.document = main;
globalThis.location = new URL("http://localhost/");
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };

const { pickRecipient, sheetHost } = await import("../js/ui/recipient-picker.js");
const { openSheet, closeSheet } = await import("../js/ui/sheets.js");

const rows = [
  { id: "b", name: "噜妹", character: "lumei", outfit: "classic", online: true, tag: "情侣", current: true },
  { id: "c", name: "小C", character: "lulu", outfit: "sailor", online: false, tag: "朋友", current: false },
];
const sheetIn = (doc) => doc.body.querySelectorAll(".rp-sheet").at(-1);   // the newest (a closed one fades out for 160 ms)
const open = (doc) => pickRecipient({ title: "发给谁？", rows, pictures: false, doc });

test("sheetHost: the PiP when the send came from it, else where sheets open anyway", () => {
  assert.equal(sheetHost(null, main), null, "no PiP");
  assert.equal(sheetHost(main, main), null, "?dev=pip: the simulated PiP is the page itself");
  const pip = makeDoc({ focused: true });
  assert.equal(sheetHost(pip, main), pip, "the PiP has the focus (its ❤️ / 传话 was used)");
  assert.equal(sheetHost(makeDoc(), main), null, "the PiP is open but the send came from the page");
  const hiddenMain = makeDoc({ hidden: true }), pip2 = makeDoc();
  assert.equal(sheetHost(pip2, hiddenMain), pip2, "the page behind is hidden: the PiP is all there is to see");
});

test("pickRecipient({doc}): the sheet opens in the PiP document; Esc there answers null", { timeout: 2000 }, async () => {
  const pip = makeDoc({ focused: true });
  const live = open(pip);
  assert.ok(sheetIn(pip), "in the PiP");
  assert.ok(!sheetIn(main), "not in the main page");
  assert.equal(pip.activeElement.dataset.pair, "b", "the current row has the keys");
  pip.fire("keydown", { key: "Escape" });
  assert.equal(await live.done, null);
});

test("pickRecipient({doc}): Enter in the PiP sends to the selected row; the next sheet opens in the main page again", { timeout: 2000 }, async () => {
  const pip = makeDoc({ focused: true });
  const live = open(pip);
  const card = sheetIn(pip);
  card.fire("keydown", { key: "ArrowDown" });
  card.fire("keydown", { key: "Enter" });
  assert.equal(await live.done, "c");
  openSheet({ icon: "🧰", title: "待设置", body: [] });
  assert.equal(main.body.childNodes.length, 1, "an ordinary sheet still opens in the main page");
  closeSheet();
});

test("pickRecipient({doc}): the PiP closing with the sheet open answers null", { timeout: 2000 }, async () => {
  const pip = makeDoc({ focused: true });
  const live = open(pip);
  pip.view.fire("pagehide");
  assert.equal(await live.done, null);
});

// ---- final review fixes: keys only from rows, blank presses keep the keys, rows patched in place, selection in view ----

test("Enter on the focused ✕ does not send: it is left to ✕, which answers null", { timeout: 2000 }, async () => {
  const live = open(main);
  const card = sheetIn(main);
  const x = card.querySelector(".sheet-close");
  const e = card.fire("keydown", { key: "Enter", target: x, preventDefault() { this.prevented = true; } });
  assert.ok(!e.prevented, "Enter on ✕ keeps its default (✕'s click)");
  x.fire("click");   // what the browser does with that Enter
  assert.equal(await live.done, null, "cancelled, nothing sent");
});

test("Enter on a row still sends to the selected row", { timeout: 2000 }, async () => {
  const live = open(main);
  const card = sheetIn(main);
  const row = card.querySelector('[aria-selected="true"]');
  card.fire("keydown", { key: "Enter", target: row });
  assert.equal(await live.done, "b");
});

test("a press on a blank part of the card keeps the keys on the selected row", { timeout: 2000 }, async () => {
  const live = open(main);
  const card = sheetIn(main);
  const hint = card.querySelector(".rp-hint");
  const down = card.fire("mousedown", { target: hint, preventDefault() { this.prevented = true; } });
  assert.ok(down.prevented, "the press does not move focus off the row");
  main.activeElement = main.body;   // (as if focus had dropped anyway)
  card.fire("click", { target: hint });
  assert.equal(main.activeElement.dataset.pair, "b", "the selected row has the keys again");
  const onRow = card.fire("mousedown", { target: card.querySelector(".rp-row"), preventDefault() { this.prevented = true; } });
  assert.ok(!onRow.prevented, "a press on a row is left alone");
  card.fire("keydown", { key: "Escape" });
  main.fire("keydown", { key: "Escape" });
  assert.equal(await live.done, null);
});

test("a presence refresh patches the rows in place (a click in progress still lands) and leaves the keys", { timeout: 2000 }, async () => {
  const live = open(main);
  const card = sheetIn(main);
  const before = card.querySelectorAll(".rp-row");
  card.fire("keydown", { key: "ArrowDown", target: before[0] });
  const x = card.querySelector(".sheet-close");
  x.focus();
  live.update(rows.map((r) => (r.id === "c" ? { ...r, online: true, name: "小C2" } : r)));
  const after = card.querySelectorAll(".rp-row");
  assert.equal(after[0], before[0], "same row element");
  assert.equal(after[1], before[1], "same row element");
  assert.ok(after[1].querySelector(".rp-dot").classList.contains("on"), "presence shown");
  assert.equal(after[1].querySelector(".rp-name").textContent, "小C2");
  assert.equal(after[1].getAttribute("aria-selected"), "true", "the selection kept");
  assert.equal(main.activeElement, x, "the refresh did not move the keys");
  before[1].fire("click");
  assert.equal(await live.done, "c");
});

test("the selected row is scrolled into view when the sheet opens and on ↑↓ (a small window shows only a few rows)", { timeout: 2000 }, async () => {
  scrolled.length = 0;
  const live = open(main);
  const card = sheetIn(main);
  assert.deepEqual(scrolled.at(-1), ["b", { block: "nearest" }], "the preselected row on open");
  card.fire("keydown", { key: "ArrowDown" });
  assert.deepEqual(scrolled.at(-1), ["c", { block: "nearest" }], "the newly selected row");
  card.fire("keydown", { key: "Enter" });
  assert.equal(await live.done, "c");
});
