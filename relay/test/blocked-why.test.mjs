// v0.36.2: why a request was (or would have been) refused — (label, reason, Origin host) sample, docs/upgrade-compat.md §49.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sqliteAdapter } from "../node/server.mjs";
import { StatsCollector, StatsStore, sealBatch, sanitizeOrigin, describeRequest, recordRequest, WHY_PER_DAY } from "../core/stats.js";
import { blockDecision, isBrowserLabel } from "../core/official.js";

const NOON = Date.parse("2026-12-10T04:00:00Z");
const ROOM = "https://relay.test/pairs/AAAAAAAAAAAAAAAA/messages.json";
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

/** What the Worker does for one room request: decide, then count (mode "report" → wouldblock, "1" → blocked). */
async function hit(c, headers, env, { url = ROOM, method = "GET" } = {}) {
  const request = new Request(url, { method, headers });
  const d = await blockDecision(request.headers, new URL(url), env);
  const why = d.block ? { reason: d.reason, origin: isBrowserLabel(d.label) ? sanitizeOrigin(d.origin) : "-" } : null;
  const enforce = d.block && d.mode === "enforce";
  recordRequest(c, await describeRequest(request), enforce ? 403 : 200, { why, blocked: enforce, wouldBlock: !!why && !enforce, at: NOON });
}
const run = async (env, reqs) => {
  const c = new StatsCollector({ now: () => NOON });
  const st = new StatsStore(sqliteAdapter(), { now: () => NOON });
  for (const h of reqs) await hit(c, h, env);
  await st.ingest(await sealBatch(c.take()), NOON);
  return st.day("2026-12-10");
};
const REPORT = { BLOCK_UNOFFICIAL_CLIENTS: "report" };

test("a browser with a foreign origin is recorded with its host only", async () => {
  const d = await run(REPORT, [
    { "user-agent": BROWSER, origin: "https://My-Pet.web.app" },
    { "user-agent": BROWSER, origin: "https://my-pet.web.app" },
  ]);
  assert.deepEqual(d.blockedWhy, [{ label: "web", reason: "origin", origin: "https://my-pet.web.app", n: 2, kinds: { "rest.r.messages": 2 } }]);
  assert.equal(d.hours[12].x["pairs|web|rest.r.messages|wouldblock"], 2);
});

test("an official origin is not recorded; mode off records nothing; enforce records as blocked", async () => {
  assert.deepEqual((await run(REPORT, [{ "user-agent": BROWSER, origin: "https://app.richzlulupet.com" }])).blockedWhy, []);
  assert.deepEqual((await run({ BLOCK_UNOFFICIAL_CLIENTS: "0" }, [{ "user-agent": BROWSER, origin: "https://x.example" }])).blockedWhy, []);
  assert.deepEqual((await run({}, [{ "user-agent": BROWSER, origin: "https://x.example" }])).blockedWhy, []);
  const d = await run({ BLOCK_UNOFFICIAL_CLIENTS: "1" }, [{ "user-agent": BROWSER, origin: "https://x.example" }]);
  assert.equal(d.blockedWhy[0].origin, "https://x.example");
  assert.equal(d.hours[12].x["pairs|web|rest.r.messages|blocked"], 1);
});

test("null and missing origins; non-browser labels store no origin", async () => {
  const d = await run(REPORT, [
    { "user-agent": BROWSER, origin: "null" },
    { "user-agent": BROWSER },
    { "user-agent": "curl/8.1", origin: "https://secret.example" },
    { "user-agent": "Googlebot/2.1" },
    { "user-agent": "Mystery/7" },
    { "user-agent": "Mozilla/5.0 (Windows NT 10.0) lulupet-windows/0.28.1 Chrome/140 Electron/38.2.0 Safari/537.36", origin: "https://evil.example" },
  ]);
  const k = (e) => `${e.label}|${e.reason}|${e.origin}`;
  assert.deepEqual(d.blockedWhy.map(k).sort(), [
    "bot|bot|-", "script curl|script|-", "unknown|unknown-client|-", "web|no-origin|(none)", "web|null-origin|null", "windows 0.28.1|origin|-",
  ].sort());
  assert.ok(!JSON.stringify(d.blockedWhy).includes("secret.example"));
});

test("a web tag on a script UA is a browser label: its origin is recorded", async () => {
  const d = await run(REPORT, [{ "user-agent": "curl/8.1", "x-lulupet-client": "web-0.36.0", origin: "https://other.example:8443/path?q=1" }]);
  assert.deepEqual(d.blockedWhy.map((e) => [e.label, e.reason, e.origin]), [["web 0.36.0", "origin", "https://other.example:8443"]]);
});

test("at most WHY_PER_DAY distinct entries per day; known ones keep counting", async () => {
  const reqs = [];
  for (let i = 0; i < WHY_PER_DAY + 10; i++) reqs.push({ "user-agent": BROWSER, origin: `https://site${i}.example` });
  reqs.push({ "user-agent": BROWSER, origin: "https://site0.example" });
  const d = await run(REPORT, reqs);
  assert.equal(d.blockedWhy.length, WHY_PER_DAY);
  assert.equal(d.blockedWhy.find((e) => e.origin === "https://site0.example").n, 2);
});

test("sanitizeOrigin: normal hosts survive, tokens go, ports and paths are trimmed", () => {
  for (const ok of ["https://app.richzlulupet.com", "https://lulupet-pet-hosting-12345.web.app", "http://localhost:5173", "http://127.0.0.1:3000", "http://192.168.1.20:8080", "https://my-project--pr12-abc123xy.web.app", "http://[::1]:3000"]) {
    assert.equal(sanitizeOrigin(ok), ok);
  }
  assert.equal(sanitizeOrigin("HTTPS://Foo.Example:443/a/b?c=d"), "https://foo.example");
  assert.equal(sanitizeOrigin("http://foo.example:80"), "http://foo.example");
  assert.equal(sanitizeOrigin("https://user:pw" + "@" + "foo.example/x"), "https://foo.example");
  assert.equal(sanitizeOrigin("https://deadbeefdeadbeef0123.example.com"), "https://~.example.com");
  assert.equal(sanitizeOrigin("https://Ab3dEf6hIj9kLm2nOp5qRs8.example.com"), "https://~.example.com");
  assert.equal(sanitizeOrigin(null), "(none)");
  assert.equal(sanitizeOrigin("null"), "null");
  assert.equal(sanitizeOrigin("garbage"), "~");
  assert.ok(sanitizeOrigin("https://" + "a".repeat(200) + ".example").length <= 80);
  assert.equal(sanitizeOrigin(sanitizeOrigin("https://foo.example:8443/x")), "https://foo.example:8443");
});

test("a forged batch cannot smuggle ids or junk into the sample", async () => {
  const st = new StatsStore(sqliteAdapter(), { now: () => NOON });
  await st.ingest({ v: 1, hours: [], rooms: {}, devices: {}, sources: {}, uas: {}, why: {
    "2026-12-10": [["web", "origin", "https://deadbeefdeadbeef0123.example/room/xyz", 3, { "rest.r.messages": 3 }], ["web", "Bad Reason!", "-", 1, {}], ["web", "origin", "https://ok.example", -5, {}]],
  } }, NOON);
  assert.deepEqual(st.day("2026-12-10").blockedWhy.map((e) => [e.reason, e.origin, e.n]), [["origin", "https://~.example", 3], ["other", "-", 1]]);
});

test("daily report: 「会被拦 / 被拦的请求从哪来」 table", async () => {
  const { blockedWhyLines } = await import("../../scripts/relay_daily_report.mjs");
  assert.deepEqual(blockedWhyLines([], 10), []);
  assert.deepEqual(blockedWhyLines(undefined, 10), []);
  const text = blockedWhyLines([{ label: "web", reason: "origin", origin: "https://my-pet.web.app", n: 3485, kinds: { "rest.r.presence": 3000, "rest.w.presence": 485 } }], 10000).join("\n");
  assert.match(text, /### 会被拦 \/ 被拦的请求从哪来/);
  assert.match(text, /\| web \| .*（origin） \| `https:\/\/my-pet\.web\.app` \| 3[,.]?485 \|/);
  assert.match(text, /rest\.r\.presence 3000/);
});
