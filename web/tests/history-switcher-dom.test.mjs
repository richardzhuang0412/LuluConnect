// 记录 person switcher pills (js/ui/history-switcher.js): updated in place, so a focused pill keeps the keyboard focus
// when a message / read receipt re-renders the bar; rebuilt only when the set or order of pairs changes. A tiny DOM.
import { test } from "node:test";
import assert from "node:assert/strict";

class Node {}
class Text extends Node { constructor(t) { super(); this.data = String(t); } get textContent() { return this.data; } }
class El extends Node {
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.childNodes = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.classList = { add() {} }; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  click() { for (const fn of this.listeners.click ?? []) fn({}); }
  append(...n) { this.childNodes.push(...n); }
  replaceChildren(...n) { this.childNodes = []; this.append(...n); }
  get children() { return this.childNodes.filter((c) => c instanceof El); }
  get textContent() { return this.childNodes.map((c) => c.textContent ?? "").join(""); }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => new Text(t) };

const { createHistorySwitcher } = await import("../js/ui/history-switcher.js");
const row = (id, name, extra = {}) => ({ id, name, unread: 0, selected: false, current: false, ...extra });

test("history switcher: a group of pressed buttons (not a tablist)", () => {
  const s = createHistorySwitcher({ onPick() {} });
  assert.equal(s.el.getAttribute("role"), "group");
});

test("history switcher: pills update in place (focus kept); the set of pairs changing rebuilds them", () => {
  const picked = [];
  const s = createHistorySwitcher({ onPick: (id) => picked.push(id) });
  s.render([row("a", "小A", { selected: true, current: true }), row("b", "小B")]);
  const [a, b] = s.el.children;
  assert.equal(s.el.hidden, false);
  assert.equal(b.getAttribute("aria-pressed"), "false");
  assert.equal(a.getAttribute("title"), "现在和TA玩");
  // a message from b arrives: unread on b; then b is viewed
  s.render([row("a", "小A", { selected: true, current: true }), row("b", "小B", { unread: 2 })]);
  assert.equal(s.el.children[1], b, "the same button (a focused pill stays focused)");
  assert.equal(b.textContent, "小B2");
  b.click();
  assert.deepEqual(picked, ["b"]);
  s.render([row("a", "小A", { current: true }), row("b", "小B", { selected: true })]);
  assert.deepEqual(s.el.children, [a, b]);
  assert.equal(b.getAttribute("aria-pressed"), "true");
  assert.equal(b.textContent, "小B");
  b.click();
  assert.deepEqual(picked, ["b"], "the selected pill picks nothing (its latest row counts)");
  a.click();
  assert.deepEqual(picked, ["b", "a"]);
  // 改备注 / current moves: still in place
  s.render([row("a", "阿A"), row("b", "小B", { selected: true, current: true })]);
  assert.deepEqual(s.el.children, [a, b]);
  assert.equal(a.textContent, "阿A");
  assert.equal(a.getAttribute("title"), null);
  assert.equal(b.getAttribute("title"), "现在和TA玩");
  // a pair added: the bar is rebuilt (the existing pills are reused)
  s.render([row("a", "阿A"), row("b", "小B", { selected: true }), row("c", "小C")]);
  assert.equal(s.el.children.length, 3);
  assert.equal(s.el.children[0], a);
  // one pair left: hidden
  s.render([]);
  assert.equal(s.el.hidden, true);
  assert.equal(s.el.children.length, 0);
});
