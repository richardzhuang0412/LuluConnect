// v0.30.3 edge cache for old clients' tools reads (docs/upgrade-compat.md §42 「边缘缓存」, relay/README.md).
//
// Why: Windows / Linux ≤ 0.25 have no backoff; one such device was seen doing ~1,500 REST `GET …/tools/…` an hour
// (≈ 22 % of all relay traffic), every one a Worker request + a Durable Object request. Here the Worker answers a
// repeated identical read itself, from the Workers Cache API, for EDGE_CACHE_S seconds.
//
// Rules (all enforced in this file, unit-tested in relay/test/edgecache.test.mjs, end to end in worker/test):
//   - Only REST GETs of `pairs/<id>/tools/…` (never SSE, never groups, never another section), only 200 answers, and
//     only for a client identified as ≤ 0.25 (core/stats.js clientOfRequest: the client's tag or its User-Agent →
//     "windows 0.25.2" / "linux 0.25.0" / "mac 0.25.x"). Every other client is served by the Durable Object exactly as
//     before: a newer client never sees a cached answer, so it always reads its own writes (REST or socket).
//   - The key is this relay's origin + a reserved prefix + the whole request path (room id included) and query, plus
//     whether X-Firebase-ETag was asked for: two rooms, two paths or two queries never share an entry. The body is the
//     Durable Object's answer byte for byte (sealed ciphertext in hosted mode); headers are restored on the way out
//     (Content-Type, Cache-Control: no-store, CORS, ETag), so clients see the same response.
//   - Invalidation: the Cache API is per data centre (colo) and cannot be purged everywhere from a Worker. So every REST
//     write to a pair's tools (or its root) leaves a "written at" mark for that room in this colo's cache *before* its
//     answer goes back, and an entry stored from a read that started before the mark is a miss. An old client writes
//     over REST only (≤ 0.25 has no socket) and reaches the same colo it reads from, so it reads its own writes at once.
//   - Staleness bound (what is left): a write from another colo or over a socket (the partner's newer client) reaches
//     an old client's reads at most EDGE_CACHE_S seconds later. Old clients poll the tools every 60 s at best (the
//     reminder bubble's check-ins; settings every 10 min), so 20 s is under a third of their own polling interval.
//
// Why 20 s: the loop that motivated this reads every ~2.4 s; 20 s turns ~1,500 Durable Object requests an hour into
// ≤ 180 (−88 %); 30 s would save only 4 more points (−92 %) for 50 % more staleness. EDGE_CACHE_S (env, seconds,
// 0 = off) overrides it without a code change.

/** Default window, seconds. */
export const EDGE_CACHE_S = 20;
/** The write mark outlives any entry stored from a read that started before it (window + a slow object). */
const MARK_EXTRA_S = 60;
/** Reserved paths of this relay's origin (never routed: the Worker answers 404 for anything that is not a room). */
const ENTRY = "/_relay/edge/r";
const MARK = "/_relay/edge/w";
const AT = "x-relay-edge-at";
const CC = "x-relay-edge-cc";
/** Headers of the object's answer a client can see (everything core/relay.js json() sets). */
const KEEP = ["content-type", "cache-control", "etag", "access-control-allow-origin", "access-control-allow-methods",
  "access-control-allow-headers", "access-control-expose-headers", "access-control-max-age"];

/** The window in seconds for this deployment (env.EDGE_CACHE_S, default EDGE_CACHE_S; 0 or junk below 0 = off). */
export function edgeWindow(env) {
  const v = env?.EDGE_CACHE_S === undefined || env?.EDGE_CACHE_S === "" ? EDGE_CACHE_S : Number(env.EDGE_CACHE_S);
  return Number.isFinite(v) && v > 0 ? Math.min(v, 60) : 0;
}

/** The Cache API of this colo, or null (Node tests, a runtime without it). */
export function edgeCache() {
  try { return globalThis.caches?.default ?? null; } catch { return null; }
}

/** A client label (core/stats.js) that is ≤ 0.25 — the clients without backoff. Mac before v0.29.1 says only its
 * build number ("mac b1234"): not recognised, served as before. */
export function isOldClient(label) {
  const m = /^(windows|linux|mac) (\d+)\.(\d+)\.(\d+)$/.exec(String(label ?? ""));
  return !!m && Number(m[2]) === 0 && Number(m[3]) <= 25;
}

/** Whether a REST request of `root`/`segs` reads (GET) or writes the part of a pair the cache holds. */
export const toolsPath = (root, segs) => root === "pairs" && segs[0] === "tools";
/** Writes that change what a tools read returns: tools/… itself, or the whole pair (PATCH / PUT / DELETE of the root). */
export const touchesTools = (root, segs) => root === "pairs" && (segs.length === 0 || segs[0] === "tools");

const entryKey = (url, request) =>
  `${url.origin}${ENTRY}/${request.headers.get("x-firebase-etag") === "true" ? "e1" : "e0"}${url.pathname}${url.search}`;
const markKey = (url, room) => `${url.origin}${MARK}/${room}`;

/** The cached answer of an old client's tools read, or null. `now` = ms. */
export async function edgeLookup(cache, url, request, room, windowS, now = Date.now()) {
  if (!cache || !windowS) return null;
  let hit;
  try { hit = await cache.match(entryKey(url, request)); } catch { return null; }
  if (!hit) return null;
  const at = Number(hit.headers.get(AT));
  if (!Number.isFinite(at) || now - at >= windowS * 1000 || now < at - 5_000) return null;
  let mark = null;
  try { mark = await cache.match(markKey(url, room)); } catch { return null; }
  if (mark) {
    let w;
    try { w = Number(await mark.text()); } catch { return null; }
    if (!Number.isFinite(w) || w >= at) return null;   // written (in this colo) after that read started
  }
  const headers = new Headers();
  for (const h of KEEP) if (hit.headers.has(h)) headers.set(h, hit.headers.get(h));
  headers.set("cache-control", hit.headers.get(CC) ?? "no-store");
  return new Response(hit.body, { status: 200, headers });
}

/** Stores a 200 answer of a read that started at `at` (call with a clone; run in ctx.waitUntil). Never throws. */
export async function edgeStore(cache, url, request, res, windowS, at) {
  if (!cache || !windowS || res.status !== 200) return;
  try {
    const headers = new Headers();
    for (const h of KEEP) if (res.headers.has(h)) headers.set(h, res.headers.get(h));
    headers.set(CC, res.headers.get("cache-control") ?? "no-store");
    headers.set("cache-control", `max-age=${windowS}`);
    headers.set(AT, String(at));
    await cache.put(entryKey(url, request), new Response(await res.arrayBuffer(), { status: 200, headers }));
  } catch { /* the cache is an optimisation only */ }
}

/** A write to `room`'s tools in this colo, finished at `now`: entries stored from reads that started earlier miss. */
export async function edgeMarkWrite(cache, url, room, windowS, now = Date.now()) {
  if (!cache || !windowS) return;
  try {
    await cache.put(markKey(url, room), new Response(String(now), {
      headers: { "content-type": "text/plain", "cache-control": `max-age=${windowS + MARK_EXTRA_S}` },
    }));
  } catch { /* see above */ }
}
