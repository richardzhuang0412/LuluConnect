// The 设置 tab with 2+ pairs (js/ui/settings-tab.js + pairs-section.js): when the current pair changes elsewhere (🍊 和谁玩,
// the tray), render() moves 「当前」; a field being typed in keeps its text and caret until focus leaves the tab.
import { test } from "node:test";
import "./zh.mjs";
import assert from "node:assert/strict";

class Node {}
class Text extends Node {
  constructor(t) { super(); this.textContent = String(t); }
}
class El extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], attrs: {}, dataset: {}, style: {}, listeners: {}, value: "", type: "", scrollTop: 0, ownerDocument: globalThis.document });
    const cls = this.cls = new Set();
    this.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c),
      toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
  }
  set className(v) { this.cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.cls.add(c)); }
  get className() { return [...this.cls].join(" "); }
  setAttribute(k, v) { if (k === "value" || k === "type") this[k] = v; else this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  dispatch(t, e = {}) { for (const fn of this.listeners[t] ?? []) fn({ currentTarget: this, target: this, ...e }); }
  append(...n) { for (const c of n) this.childNodes.push(c instanceof Node ? c : new Text(c)); }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes = v ? [new Text(v)] : []; }
  all() { return this.childNodes.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
  contains(n) { return n === this || this.all().includes(n); }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => new Text(t), querySelector: () => null, addEventListener() {}, baseURI: "http://x/", activeElement: null, hidden: false };
globalThis.location = { search: "", href: "http://x/", hostname: "x", origin: "http://x", reload() {} };
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };

const { createSettingsTab } = await import("../js/ui/settings-tab.js");
const { pairsSection } = await import("../js/ui/pairs-section.js");
const { h } = await import("../js/ui/dom.js");

function tab() {
  const pairs = ["甲", "乙"].map((name, i) => ({ id: "id" + i, primary: i === 0, item: { alias: name }, st: { partner: null }, name: () => name,
    config: { databaseURL: `https://demo-${i}.firebaseio.com`, pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", seat: "lulu" } }));
  let current = pairs[0], draft = "";
  const rt = { list: () => pairs, current: () => current };
  const settings = createSettingsTab({ config: pairs[0].config, me: "lulu", minimal: true, seatInfo: () => ({ character: "lulu", mode: "couple", place: null }),
    todoCount: () => 0, version: () => "v0", openTodos() {}, openChangelog() {}, canPlaceWindow: () => false, canChooseLayout: () => false,
    pairsSection: (rerender) => pairsSection({ rt, rerender, openSheet() {} }),
    groupSection: () => h("section", h("input.set-input", { type: "text", value: draft, oninput: (e) => { draft = e.target.value; } })) });
  settings.show();
  const marked = () => settings.el.all().filter((e) => e.cls.has("pair-row")).map((r) => / · 当前/.test(r.textContent));
  return { settings, marked, field: () => settings.el.all().find((e) => e.tagName === "INPUT" && e.cls.has("set-input")), pick: (i) => { current = pairs[i]; settings.render(); } };
}

test("render() after a switch moves 「当前」 to the new current pair", () => {
  const t = tab();
  assert.deepEqual(t.marked(), [true, false]);
  t.pick(1);
  assert.deepEqual(t.marked(), [false, true]);
});

test("a switch while typing in 设置: the field stays, the mark moves once focus leaves, and the text is still there", () => {
  const t = tab();
  const input = t.field();
  globalThis.document.activeElement = input;
  input.value = "写了一半";
  input.dispatch("input");
  t.pick(1);
  assert.equal(t.field(), input, "not rebuilt under the caret");
  assert.deepEqual(t.marked(), [true, false]);
  globalThis.document.activeElement = null;
  t.settings.el.dispatch("focusout", { relatedTarget: null });
  assert.deepEqual(t.marked(), [false, true]);
  assert.equal(t.field().value, "写了一半");
});
