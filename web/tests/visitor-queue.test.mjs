// Visitor queue rules (multi-pair phase 3): a second pair's visitor waits behind the one on screen. Pure; port of the Mac VisitorQueue (ms here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { VisitorQueue, VISITOR_MAX_WAIT_MS, VISITOR_QUEUE_CAP, queuesBehindVisitor } from "../js/core/visitor-queue.js";

test("visitor-queue: FIFO by pair, a pair's later message joins, cap 3 → overflow", () => {
  const q = new VisitorQueue({ maxWaitMs: 120_000, cap: 3 });
  assert.deepEqual([q.offer("b1", "b", 0), q.offer("b2", "b", 10_000), q.offer("c1", "c", 20_000), q.offer("d1", "d", 30_000), q.offer("e1", "e", 40_000)],
    ["queued", "joined", "queued", "queued", "overflow"]);
  assert.deepEqual(q.pairs, ["b", "c", "d"]);
  assert.deepEqual(q.next(50_000), { admit: { pair: "b", items: ["b1", "b2"] }, late: [] });
  assert.deepEqual(q.next(145_000), { admit: { pair: "d", items: ["d1"] }, late: ["c1"] });   // stale → late
});

test("visitor-queue: drop / removeAll hand back items", () => {
  const q = new VisitorQueue();
  assert.ok(q.isEmpty);
  q.offer("x1", "x", 0); q.offer("y1", "y", 0);
  assert.deepEqual(q.drop("x"), ["x1"]);
  assert.deepEqual(q.pairs, ["y"]);
  assert.deepEqual(q.drop("nobody"), []);
  assert.deepEqual(q.removeAll(), ["y1"]);
  assert.ok(q.isEmpty);
  assert.deepEqual(q.next(0), { admit: null, late: [] });
});

test("visitor-queue: removeWhere withdraws matching items; an entry left empty goes, the others keep their place", () => {
  const q = new VisitorQueue();
  q.offer("b1", "b", 0); q.offer("c1", "c", 1); q.offer("b2", "b", 2); q.offer("d1", "d", 3);
  assert.deepEqual(q.removeWhere((x) => x === "c1" || x === "b2"), ["b2", "c1"], "in waiting order");
  assert.deepEqual(q.pairs, ["b", "d"], "c had only c1: its entry goes");
  assert.deepEqual(q.removeWhere(() => false), []);
  assert.deepEqual(q.next(10), { admit: { pair: "b", items: ["b1"] }, late: [] });
  assert.deepEqual(q.next(10), { admit: { pair: "d", items: ["d1"] }, late: [] });
});

test("visitor-queue: constants and queuesBehindVisitor (no pair → false)", () => {
  assert.equal(VISITOR_MAX_WAIT_MS, 120_000); assert.equal(VISITOR_QUEUE_CAP, 3);
  assert.ok(queuesBehindVisitor({ local: false, visitorPresent: true, incoming: "c", visitor: "b" }));
  for (const x of [{ incoming: "b", visitor: "b" }, { local: true, incoming: "c", visitor: "b" }, { visitorPresent: false, incoming: "c", visitor: null },
    { incoming: null, visitor: "b" },
    // F3: a via-less (card / single-pair) visitor has no pair, so followers merge as today
    { incoming: "c", visitor: null }]) assert.ok(!queuesBehindVisitor({ local: false, visitorPresent: true, ...x }), JSON.stringify(x));
});

test("visitor-queue: nextDeadline is the oldest entry's; takeStale takes every stale entry, the fresh keep their order", () => {
  const q = new VisitorQueue({ maxWaitMs: 1000 });
  assert.equal(q.nextDeadline(), null, "empty: no deadline");
  q.offer("b1", "b", 100); q.offer("c1", "c", 500); q.offer("b2", "b", 900); q.offer("d1", "d", 1400);
  assert.equal(q.nextDeadline(), 1100);
  assert.deepEqual(q.takeStale(1100), [], "exactly at the limit is not stale (same > as next)");
  assert.deepEqual(q.takeStale(1501), ["b1", "b2", "c1"]);
  assert.deepEqual(q.pairs, ["d"]);
  assert.equal(q.nextDeadline(), 2400);
  q.maxWaitMs = 50;                                           // a limit changed at run time is read when asked
  assert.equal(q.nextDeadline(), 1450);
});
