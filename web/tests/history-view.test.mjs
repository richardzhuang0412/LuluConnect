// History person switcher rules (multi-pair phase 3): which pair the 记录 window shows. Pure; the viewed pair is memory only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { showsSwitcher, switcherRows, initialViewed, viewedAfter, cardPair, historyOnScreen, readOnView } from "../js/core/history-view.js";

test("history-view: switcher only with 2+ pairs; rows mark viewed and current", () => {
  assert.ok(!showsSwitcher(1) && showsSwitcher(2));
  assert.deepEqual(switcherRows([{ id: "a", name: "A", unread: 0 }], { viewed: "a", current: "a" }), []);
  assert.deepEqual(switcherRows([{ id: "a", name: "A", unread: 2 }, { id: "b", name: "B", unread: 0 }], { viewed: "b", current: "a" }),
    [{ id: "a", name: "A", unread: 2, selected: false, current: true }, { id: "b", name: "B", unread: 0, selected: true, current: false }]);
});

test("history-view: opens on the requested pair, else current, else first", () => {
  const ids = ["a", "b", "c"];
  assert.equal(initialViewed({ requested: "c", current: "a", ids }), "c");
  assert.equal(initialViewed({ requested: "gone", current: "b", ids }), "b");
  assert.equal(initialViewed({ requested: null, current: null, ids }), "a");
  assert.equal(initialViewed({ requested: null, current: null, ids: [] }), null);
});

test("history-view: viewed removed → current", () => {
  assert.equal(viewedAfter({ viewed: "c", current: "a", ids: ["a", "b", "c"] }), "c");
  assert.equal(viewedAfter({ viewed: "c", current: "a", ids: ["a", "b"] }), "a");
});

test("history-view: a card of one pair opens that pair, mixed / unknown → current", () => {
  const m = (p) => ({ via: p ? { pairId: p } : undefined });
  assert.equal(cardPair([m("b"), m("b")], "a"), "b");
  assert.equal(cardPair([m("b"), m("c")], "a"), "a");
  assert.equal(cardPair([m(null), m("b")], "a"), "a");
  assert.equal(cardPair([], "a"), "a");
});

test("history-view: 记录 is on screen only as the showing tab, panel up, window visible and focused", () => {
  const on = { tab: "history", panelUp: true, visible: true, focused: true };
  assert.ok(historyOnScreen(on));
  assert.ok(!historyOnScreen({ ...on, tab: "compose" }));
  assert.ok(!historyOnScreen({ ...on, panelUp: false }));
  assert.ok(!historyOnScreen({ ...on, visible: false }));
  assert.ok(!historyOnScreen({ ...on, focused: false }));
});

test("history-view: viewing reads the viewed pair's unread only, oldest first; nothing off screen", () => {
  const unread = [{ key: "b2", pairId: "b", ts: 20 }, { key: "c1", pairId: "c", ts: 5 }, { key: "b1", pairId: "b", ts: 10 }, { key: "x", pairId: null, ts: 1 }];
  assert.deepEqual(readOnView(unread, { viewed: "b", onScreen: true }), ["b1", "b2"]);
  assert.deepEqual(readOnView(unread, { viewed: "c", onScreen: true }), ["c1"]);
  assert.deepEqual(readOnView(unread, { viewed: "b", onScreen: false }), []);
  assert.deepEqual(readOnView(unread, { viewed: null, onScreen: true }), []);   // a removed pair's messages never match
  assert.deepEqual(readOnView([], { viewed: "b", onScreen: true }), []);
});
