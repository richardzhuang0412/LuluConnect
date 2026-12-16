// The notice watcher: only asks while a hosted pair exists, keeps the last good answer, a 404 clears it, junk / network errors change nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCutoffNotice, NOTICE_KEY } from "../js/net/cutoff-notice.js";

const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k), m }; };
const reply = (status, body) => async (url, init) => { reply.calls.push({ url, init }); return { status, ok: status >= 200 && status < 300, json: async () => body }; };
reply.calls = [];
const GOOD = { minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false };

test("asks <relay>/notice.json with a bare GET, stores the answer, reports the change once", async () => {
  reply.calls.length = 0;
  const store = memory(), seen = [];
  const w = createCutoffNotice({ fetchFn: reply(200, GOOD), base: () => "http://127.0.0.1:9", store, onChange: (n) => seen.push(n) });
  assert.equal(w.notice(), null);
  const n = await w.refresh();
  assert.equal(reply.calls[0].url, "http://127.0.0.1:9/notice.json");
  assert.equal(reply.calls[0].init.credentials, "omit");
  assert.deepEqual(n.min, [0, 26, 0]);
  assert.deepEqual(store.m.get(NOTICE_KEY), GOOD);
  await w.refresh();
  assert.equal(seen.length, 1, "the same answer is no change");
  // a new start without network knows it from storage
  const w2 = createCutoffNotice({ fetchFn: async () => { throw new Error("offline"); }, base: () => "http://127.0.0.1:9", store });
  assert.equal(w2.notice().cutoff, "2026-12-29");
  await w2.refresh();
  assert.equal(w2.notice().cutoff, "2026-12-29", "an error keeps it");
});

test("junk keeps the last good one; 404 clears it; no hosted pair → never asks", async () => {
  reply.calls.length = 0;
  const store = memory();
  let hosted = false;
  const w = createCutoffNotice({ fetchFn: reply(200, GOOD), base: () => "http://127.0.0.1:9", wanted: () => hosted, store });
  await w.refresh();
  assert.equal(reply.calls.length, 0);
  assert.equal(w.notice(), null);
  hosted = true;
  await w.refresh();
  assert.ok(w.notice());
  await createCutoffNotice({ fetchFn: reply(200, { minVersion: "x" }), base: () => "http://127.0.0.1:9", store }).refresh();
  assert.ok(createCutoffNotice({ fetchFn: reply(500, null), base: () => "http://127.0.0.1:9", store }).notice(), "500 / junk leave the stored one");
  const gone = createCutoffNotice({ fetchFn: reply(404, null), base: () => "http://127.0.0.1:9", store });
  assert.ok(gone.notice());
  await gone.refresh();
  assert.equal(gone.notice(), null);
  assert.equal(store.m.has(NOTICE_KEY), false);
});

test("start() reads now and then on the timer; stop() ends it", async () => {
  reply.calls.length = 0;
  const ticks = [];
  const w = createCutoffNotice({ fetchFn: reply(200, GOOD), base: () => "http://127.0.0.1:9", store: memory(),
    setTimer: (f, ms) => { ticks.push(ms); return 7; }, clearTimer: (t) => ticks.push(`clear ${t}`) });
  w.start(); w.start();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(ticks, [6 * 3600_000]);
  assert.equal(reply.calls.length, 1);
  w.stop();
  assert.deepEqual(ticks, [6 * 3600_000, "clear 7"]);
});
