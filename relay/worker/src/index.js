// 噜噜中转 on Cloudflare: a stateless Worker in front, one SQLite-backed Durable Object per routing id behind it.
//
// Plain requests (GET / PUT / PATCH / POST / DELETE) are forwarded to the pair's Durable Object, which runs
// relay/core with its own SQLite database. Groups (/groups/<id>/…, docs/group-protocol.md) get one Durable Object
// per group too, named "g:<id>" so a group and a pair can never share an object.
//
// Streams: clients speak SSE (unchanged protocol). Holding an SSE response inside the Durable Object would keep it
// awake — billed by wall-clock GB-s — for as long as anyone has the app open. So the Worker holds the SSE response
// (Workers bill CPU time, not wall-clock) and connects to the Durable Object with a WebSocket that the object
// accepts through the Hibernation API: between messages the object can be evicted and costs nothing. The object
// sends ["put", {path, data}] / ["patch", …] frames; the Worker turns them into SSE events and adds keep-alives.
// (DESIGN §4.4; the hibernation billing of a Worker-held socket is the one thing to confirm on a real account.)
//
// v0.27 「连接方式升级」 (core/socket.js, docs/upgrade-compat.md §30): `GET /pairs/<id>/ws` (and /groups/) with
// `Upgrade: websocket` is passed straight through to the Durable Object, which accepts the client's socket with the
// Hibernation API. Then the Worker is out of the way: one Worker request per connection, each frame the client sends
// is 1/20 of a Durable Object request, frames to the client are free, and `{"op":"ping"}` is answered by the runtime
// (setWebSocketAutoResponse) without waking the object. Writes, reads and subscriptions all go over the socket;
// presence written over a socket is kept in the socket's attachment and reaches SQLite at most every 10 minutes.
//
// §38 statistics (core/stats.js, relay/README.md "Statistics"): only when the STATS binding and the STATS_TOKEN secret
// are both there. Each isolate counts its requests in memory (no ids stored, no IPs, no content) and sends them to the
// one RelayStats Durable Object at most once a minute, with ctx.waitUntil (an evicted isolate loses ≤ 1 minute of
// counts). Socket frames are only seen by the room's object: each socket counts its own frames in its attachment and
// sends them when it closes or every few hours. GET /_relay/stats?day=YYYY-MM-DD | ?days=N with
// `Authorization: Bearer <STATS_TOKEN>`; anything else there is the ordinary 404.
//
// v0.30.3 edge cache (edge-cache.js, docs/upgrade-compat.md §42): a ≤ 0.25 client's REST GET of `pairs/<id>/tools/…`
// is answered from this colo's Cache API for 20 s when the same read was just made; any REST write to that pair's
// tools marks the room so the next read goes to the object. Every other client and request: unchanged.

import { createRelay, SqlStore, HOSTED_ID, PAIR_CODE, RETRY_AFTER_S, THROTTLE_HEADER } from "../../core/relay.js";
import { socketRoute, admitSocket, refusal, newSocketState, onFrame, onSocketGone, PING, PONG } from "../../core/socket.js";
import {
  StatsStore, sealBatch, uaSample, sanitizeOrigin, describeRequest, recordRequest, clientOfRequest, tokenMatches, bearer, prehash, STATS_PATH, TZ_OFFSET_MS, dayOf,
} from "../../core/stats.js";
import { FeedbackStore, feedbackRoute, publicFeedback, FEEDBACK_CORS, FEEDBACK_LIMITS } from "../../core/feedback.js";
import { THROTTLE_MEMO_MS, throttle, collector, oldMarks, hotReads, appQuota } from "./isolate.js";
import { PushSender, vapidFromEnv } from "../../core/push.js";
import { PUSH_KEY_PATH } from "../../core/relay.js";
import { restRoute } from "../../core/stats.js";
import { isCutoffClient, cutoffOn, noticeBody, NOTICE_PATH, OldMarker, OLD_HEADER, MARK_HEADER, OLD_PERSIST_MS, OLD_SEATS, oldSeatOf } from "../../core/cutoff.js";
import { blockDecision, blockMode, isBrowserLabel, TEST_HEADER, BLOCK_BODY } from "../../core/official.js";
import { APP_HEADER, APP_PARAM, approvedApp, appLabel, overQuotaBody, secondsToReset, stripKeyParam } from "../../core/apps.js";
import { edgeCache, edgeWindow, edgeHotWindow, isOldClient, toolsPath, touchesTools, edgeLookup, edgeStore, edgeMarkWrite } from "./edge-cache.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, PATCH, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, If-Match, X-Firebase-ETag, X-LuluPet-App-Key",
  "Access-Control-Expose-Headers": "ETag, Retry-After",   // v0.25.1: pages read Retry-After (core/retry.js); without this a browser hides it
  "Access-Control-Max-Age": "86400",   // v0.25.1 (was 600): Chromium keeps a preflight ≤ 2 h, Firefox ≤ 24 h
};
const SSE_HEADERS = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", ...CORS };
// v0.25.1: 40 s (was 25 s). The Worker holds every SSE stream for hours and the Free plan counts CPU per request; a
// keep-alive costs a few µs, but fewer is better. Clients reconnect after 90 s of silence: two keep-alives still fit.
const KEEPALIVE_MS = 40_000;
const DAY_MS = 86_400_000;

const json = (status, body, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS, ...extra },
});

/**
 * 429 storms stay in the Worker. When the room's Durable Object answers that its request bucket ("room") or write
 * bucket ("writes") is empty (core/relay.js THROTTLE_HEADER), this isolate answers the same kind of request for that
 * room itself for THROTTLE_MEMO_MS — same status, body and Retry-After — instead of waking the object for every
 * retry of a client that does not honour Retry-After (Windows / web ≤ 0.25.x retry on their own timers). The buckets
 * themselves stay in the object, so the limits are unchanged; only a refusal the object just gave is repeated, for
 * 2 s (the request bucket refills 20 tokens in that time, the write bucket 8: an empty bucket stays nearly empty
 * while the flood goes on, and a room that calms down is served by the object again 2 s later). Per isolate only.
 */
// THROTTLE_MEMO_MS and the map live in isolate.js (workerd: the main module may only export functions and classes).
const WRITES = new Set(["PUT", "PATCH", "POST", "DELETE"]);

/** The 429 this isolate repeats for `room`, or null. */
export function throttledAnswer(room, method, now = Date.now()) {
  for (const scope of WRITES.has(method) ? ["room", "writes"] : ["room"]) {
    const until = throttle.get(`${room} ${scope}`);
    if (until === undefined) continue;
    if (until > now) {
      return json(429, { error: "Too many requests" }, { "Retry-After": String(RETRY_AFTER_S), [THROTTLE_HEADER]: scope });
    }
    throttle.delete(`${room} ${scope}`);
  }
  return null;
}

/** Remembers a "room" / "writes" refusal of the object (other answers pass untouched). */
export function noteThrottle(room, res, now = Date.now()) {
  const scope = res.status === 429 ? res.headers.get(THROTTLE_HEADER) : null;
  if (scope !== "room" && scope !== "writes") return;
  if (throttle.size >= 10_000) for (const [k, until] of throttle) if (until <= now) throttle.delete(k);
  if (throttle.size >= 10_000) throttle.clear();   // a flood of distinct rooms: forget, never grow without bound
  throttle.set(`${room} ${scope}`, now + THROTTLE_MEMO_MS);
}

/** §38: statistics are on when the RelayStats binding and the token to read them are both configured. */
export function statsOn(env) { return !!(env?.STATS && env?.STATS_TOKEN); }
const statsStub = (env) => env.STATS.get(env.STATS.idFromName("stats"));

/** Seals a raw batch (ids → hashes) and hands it to the RelayStats object. Never throws (lost counts only). */
export async function sendStats(env, raw, snap = null) {
  let totals = null;
  try {
    const batch = await sealBatch(raw);
    if (!batch) return;
    const res = await statsStub(env).fetch("https://stats.internal/ingest", { method: "POST", body: JSON.stringify(batch) });
    // §50: an ingest with `app …` labels is answered with the day's totals per app (the daily quota, core/apps.js)
    if (res.status === 200) { const a = await res.json(); if (a.day === snap?.day) totals = a.apps; }
  } catch { /* statistics never break the relay */ }
  if (snap) appQuota.settle(snap, totals);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === STATS_PATH) return statsEndpoint(request, env, url);
    if (request.method !== "OPTIONS" && feedbackRoute(url.pathname) !== null) return feedbackEndpoint(request, env, url);
    if (!statsOn(env)) return (await route(request, env, url, ctx)).res;
    const seen = await describeRequest(request, url);
    const state = {};
    const out = await route(request, env, url, ctx, state);
    if (env.STATS_FLUSH_S !== undefined) collector.flushMs = Number(env.STATS_FLUSH_S) * 1000;   // tests
    if (state.app) Object.assign(seen, { client: appLabel(state.app.id), ua: null, tag: null });   // §50: counted under the app's own label
    recordRequest(collector, seen, out.status, { why: state.why ?? null, blocked: out.blocked, overQuota: out.overQuota, cutoff: out.cutoff, wouldBlock: !!state.would, throttle: out.throttle, memo: out.memo, edge: out.edge, country: request.cf?.country ?? null });
    if (collector.due() || (state.app && appQuota.needsSync(dayOf(Date.now())))) {   // an app's first request of the day asks for the totals at once
      const p = sendStats(env, collector.take(), appQuota.snapshot(dayOf(Date.now())));
      try { ctx.waitUntil(p); } catch { /* no ctx (tests) */ }
    }
    return out.res;
  },
};

/**
 * The relay proper: → {res, status (what the statistics count: the object's answer, 101 for an accepted socket),
 * throttle (X-Relay-Throttle of the object's 429), memo (this isolate repeated a 429), edge (answered from the edge
 * cache)}.
 */
async function route(request, env, url, ctx, state = {}) {
  // §50: an approved app's key may ride in ?k= (a socket / EventSource cannot set a header): it is read below, and neither it nor the
  // header ever reaches a Durable Object (the forwarded URL has no k, the forwarded headers no key).
  const keyedUrl = url.searchParams.has(APP_PARAM) ? url : null;
  const fwdUrl = keyedUrl ? new URL(url.pathname + stripKeyParam(url.search), url) : url;
  const done = (res, status = res.status, extra = {}) => ({ res, status, throttle: null, memo: false, edge: false, blocked: false, overQuota: false, cutoff: false, ...extra });
  if (request.method === "OPTIONS") return done(new Response(null, { status: 204, headers: CORS }));
  if (url.pathname === "/" || url.pathname === "/_relay/health") return done(json(200, { ok: true, service: "lulupet-relay" }));
  if (url.pathname === PUSH_KEY_PATH) {
    // v0.30 (§40): answered here, without waking any Durable Object; 404 while the VAPID secrets are not installed
    const vapid = vapidFromEnv(env);
    return done(vapid ? json(200, { publicKey: vapid.publicKey }, { "Cache-Control": "public, max-age=3600" }) : json(404, { error: "Not found" }));
  }
  if (url.pathname === NOTICE_PATH && (request.method === "GET" || request.method === "HEAD")) {
    // 停用旧版本 (core/cutoff.js): a public notice for new clients; answered here, no Durable Object, cacheable
    return done(json(200, noticeBody(env), { "Cache-Control": "public, max-age=3600" }));
  }
  const m = /^\/(pairs|groups)\/([^/]+?)(?:\.json$|\/)/.exec(url.pathname);
  const ids = m?.[1] === "groups" || env.RELAY_MODE !== "compat" ? HOSTED_ID : PAIR_CODE;
  const sock = socketRoute(url.pathname);
  if (sock) {
    // v0.27: a client socket. Checked here so a bad one never costs a Durable Object request.
    if ((request.headers.get("upgrade") ?? "").toLowerCase() !== "websocket") return done(json(426, { error: "Upgrade Required" }));
    if (!ids.test(sock.id)) return done(refuseSocket({ status: 404 }), 404);
  } else if (!m || !ids.test(m[2])) return done(json(404, { error: "Not found" }));
  // 只供官方客户端 (core/official.js), OFF unless BLOCK_UNOFFICIAL_CLIENTS is set: a room request of a client that does not
  // identify as official gets 403 and never reaches a Durable Object. After the id check, like the cutoff below.
  // §50 an approved app (valid, unrevoked X-LuluPet-App-Key / ?k=) is let through here, within its daily quota; a revoked or unknown
  // key is as good as none. Nothing else is bypassed: the cutoff below, the object's rate limits and room rules all still apply.
  // (mode "0": the whole feature is off, a key is ignored and nothing is capped; "report" and "1" honour it, quota included)
  const app = (m || sock) && blockMode(env) !== "off" ? await approvedApp(request.headers, url, env) : null;
  if (app) {
    state.app = app;
    const today = dayOf(Date.now());
    if (appQuota.over(app, today)) {
      return done(json(429, overQuotaBody(app), { "Retry-After": String(secondsToReset()) }), 429, { overQuota: true });
    }
    appQuota.note(app.id, today);
  } else if (m || sock) {
    const d = await blockDecision(request.headers, url, env);   // mode "report": served as usual, only counted ("wouldblock")
    // v0.36.2 why (for the statistics only): reason code, and the Origin's host of a browser-labelled request
    if (d.block) state.why = { reason: d.reason, origin: isBrowserLabel(d.label) ? sanitizeOrigin(d.origin) : "-" };
    if (d.block && d.mode === "enforce") return done(json(403, BLOCK_BODY), 403, { blocked: true });
    if (d.block) state.would = true;
  }
  // 停用旧版本 (core/cutoff.js), OFF unless REJECT_OLD_CLIENTS is set: a room request of a client positively identified
  // as ≤ 0.25 gets 403 (old clients show 「数据库规则拒绝访问」, not a network blip). Unknown clients are never refused.
  // After the id check above, so a made-up id with an old User-Agent never reaches a Durable Object.
  const old = !!(m || sock) && isCutoffClient(clientOfRequest(request.headers, url));
  // the seat an old client is proven to hold: only by a write to its own seat's nodes (REST, pairs; core/cutoff.js oldSeatOf)
  const oldSeat = old && !sock ? oldSeatOf(m[1], request.method, restRoute(url.pathname)?.segs) : null;
  if (old && cutoffOn(env)) {
    // The 403 never reaches the object, so the seat's 「老版本来过」 mark (core/cutoff.js OldMarker) is renewed from here, at
    // most once an hour per room per isolate (a retrying old client must not cost a Durable Object request each time):
    // without it the mark would freeze at the cutoff and the partner's warning would vanish 3 days later while still blocked.
    if (oldSeat) markRoomOld(env, m[2], oldSeat, ctx);
    return done(json(403, { error: "This version is no longer supported. Please update LuluPet." }), 403, { cutoff: true });
  }
  const stub = env.PAIRS.get(env.PAIRS.idFromName(m[1] === "groups" ? `g:${m[2]}` : m[2]));
  if (sock) {
    let res;
    try {
      const headers = new Headers(request.headers);
      headers.set("x-relay-ip", request.headers.get("cf-connecting-ip") ?? "?");
      headers.delete(TEST_HEADER);
      headers.delete(APP_HEADER);
      oldHeader(headers, null);
      if (statsOn(env) && request.cf?.country) headers.set("x-relay-country", request.cf.country);   // §38: frames' country
      // §38 (v0.29.1): the frames' client as the Worker sees it (tag or User-Agent), so the object needs neither
      if (statsOn(env)) headers.set("x-relay-client", app ? appLabel(app.id) : clientOfRequest(request.headers, url));
      res = await stub.fetch(forward(request, fwdUrl, headers));
    } catch (e) {
      res = unavailable(e);
    }
    if (res.status === 101) return done(res);
    return done(refuseSocket({ status: res.status, retryAfter: Number(res.headers.get("retry-after")) || null }), res.status, { throttle: res.headers.get(THROTTLE_HEADER) });
  }
  const room = `${m[1]}/${m[2]}`;
  const method = request.method.toUpperCase();
  const sse = method === "GET" && (request.headers.get("accept") ?? "").includes("text/event-stream");
  // v0.30.3 edge cache (edge-cache.js): only an old client's REST read of a pair's tools; writes to them mark the room
  const segs = restRoute(url.pathname)?.segs ?? null;
  const baseS = segs ? edgeWindow(env) : 0;
  const windowS = baseS ? edgeHotWindow(env) : 0;   // how long an entry lives in the cache (the longest window)
  const cache = windowS ? edgeCache() : null;
  const cacheable = !!cache && method === "GET" && !sse && toolsPath(m[1], segs) && isOldClient(clientOfRequest(request.headers, url));
  const marks = !!cache && WRITES.has(method) && touchesTools(m[1], segs);
  if (cacheable) {
    // v0.35.2: a device reading far faster than a healthy ≤ 0.25 client is answered from entries up to the hot window old
    const hot = hotReads.note(`${request.headers.get("cf-connecting-ip") ?? "?"}|${room}`);
    const hit = await edgeLookup(cache, fwdUrl, request, room, hot ? windowS : baseS);
    if (hit) return done(hit, 200, { edge: true });
  }
  const memo = throttledAnswer(room, method);
  if (memo) return done(memo, 429, { memo: true });
  const headers = new Headers(request.headers);
  headers.set("x-relay-ip", request.headers.get("cf-connecting-ip") ?? "?");
  headers.delete(TEST_HEADER);
  headers.delete(APP_HEADER);
  if (app && statsOn(env)) headers.set("x-relay-client", appLabel(app.id));
  oldHeader(headers, oldSeat);
  try {
    if (sse) {
      headers.set("Upgrade", "websocket");
      const res = await stub.fetch(new Request(fwdUrl.href, { headers }));
      noteThrottle(room, res);
      return done(sseOverSocket(res), res.status === 101 ? 200 : res.status, { throttle: res.headers.get(THROTTLE_HEADER) });
    }
    const startedAt = Date.now();
    const res = await stub.fetch(forward(request, fwdUrl, headers));
    noteThrottle(room, res);
    // the mark is in place before the writer gets its answer, so its next read (same colo) is fresh
    if (marks) await edgeMarkWrite(cache, fwdUrl, room, windowS);
    if (cacheable && res.status === 200) {
      const p = edgeStore(cache, fwdUrl, request, res.clone(), windowS, startedAt);
      try { ctx.waitUntil(p); } catch { await p; }
    }
    return done(res, res.status, { throttle: res.headers.get(THROTTLE_HEADER) });
  } catch (e) {
    return done(unavailable(e));
  }
}

/** The request as the Durable Object gets it: `headers`, and the URL without the app key (§50). */
function forward(request, fwdUrl, headers) {
  const r = new Request(request, { headers });
  return fwdUrl.href === request.url ? r : new Request(fwdUrl.href, r);
}

/** x-relay-old is the Worker's alone: whatever a client sent is dropped, then set to the seat a ≤ 0.25 client wrote (core/cutoff.js). */
function oldHeader(headers, seat) {
  headers.delete(OLD_HEADER);
  headers.delete(MARK_HEADER);
  if (seat) headers.set(OLD_HEADER, seat);
}

/** Tells the pair's object that a ≤ 0.25 client was seen on `seat` (the switch is on: its request is refused here). ≤ 1 per room and seat per hour. */
function markRoomOld(env, id, seat, ctx) {
  const key = `${id} ${seat}`;
  const now = Date.now();
  if ((oldMarks.get(key) ?? 0) + OLD_PERSIST_MS > now) return;
  if (oldMarks.size >= 10_000) for (const [k, t] of oldMarks) if (t + OLD_PERSIST_MS <= now) oldMarks.delete(k);
  if (oldMarks.size >= 10_000) oldMarks.clear();
  oldMarks.set(key, now);
  const p = (async () => {
    try {
      await env.PAIRS.get(env.PAIRS.idFromName(id)).fetch(new Request(`https://room.internal/pairs/${id}/oldclient.json`,
        { method: "POST", headers: { [OLD_HEADER]: seat, [MARK_HEADER]: "1" } }));
    } catch { /* the mark is best effort */ }
  })();
  try { ctx.waitUntil(p); } catch { /* no ctx (tests): it still runs */ }
}

/**
 * §38 / §51 「意见反馈」 (core/feedback.js): the public POSTs (send, thread, followup) from any client, rate-limited in
 * RelayStats by HMAC(daily salt, SHA-256(IP)) — the IP itself never leaves this Worker; everything else (list, show,
 * reply, delete) with the stats token. Without statistics configured, or without the token: the ordinary 404.
 */
async function feedbackEndpoint(request, env, url) {
  const id = feedbackRoute(url.pathname);
  if (!statsOn(env)) return json(404, { error: "Not found" });
  const pass = async (res, extra = {}) => new Response(res.body, {
    status: res.status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra, ...pick(res.headers, ["retry-after"]) },
  });
  const open = publicFeedback(request.method, id);
  const cors = open ? { ...FEEDBACK_CORS } : {};
  const tooBig = () => new Response('{"error":"too large"}', { status: 413, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } });
  try {
    if (!open && !(await tokenMatches(bearer(request.headers.get("authorization")), env.STATS_TOKEN))) return json(404, { error: "Not found" });
    if (!["GET", "POST", "DELETE"].includes(request.method)) return json(404, { error: "Not found" });
    const init = { method: request.method, headers: {} };
    if (request.method === "POST") {
      if (Number(request.headers.get("content-length") ?? 0) > FEEDBACK_LIMITS.maxBody) return tooBig();
      init.body = await request.text();
      if (new TextEncoder().encode(init.body).length > FEEDBACK_LIMITS.maxBody) return tooBig();
      init.headers["content-type"] = "application/json";
      const ip = open ? request.headers.get("cf-connecting-ip") : null;
      if (ip) init.headers["x-relay-sender"] = await prehash("ip", ip);
      if (open && request.cf?.country) init.headers["x-relay-country"] = request.cf.country;
    }
    const path = id ? `/feedback/${id}` : "/feedback";
    return pass(await statsStub(env).fetch(`https://stats.internal${path}${url.search}`, init), cors);
  } catch (e) {
    return unavailable(e);
  }
}
const pick = (headers, names) => Object.fromEntries(names.filter((n) => headers.get(n)).map((n) => [n, headers.get(n)]));

/**
 * §38: GET /_relay/stats?day=YYYY-MM-DD (hourly) | ?days=N[&until=YYYY-MM-DD] (daily totals), Asia/Shanghai days.
 * Without statistics, without the right bearer token, or with another method: the same 404 as any unknown path.
 */
async function statsEndpoint(request, env, url) {
  if (!statsOn(env) || request.method !== "GET" || !(await tokenMatches(bearer(request.headers.get("authorization")), env.STATS_TOKEN))) {
    return json(404, { error: "Not found" });
  }
  const raw = collector.take();
  if (raw) await sendStats(env, raw);   // this isolate's last minute too
  let res;
  try {
    res = await statsStub(env).fetch(`https://stats.internal/query${url.search}`);
  } catch (e) {
    return unavailable(e);
  }
  return new Response(res.body, { status: res.status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

/**
 * v0.25.1: the Durable Object threw (over a free-tier limit — rows written, duration —, overloaded, being reset).
 * A 503 with Retry-After instead of a bare 500: clients ≥ 0.25.1 then wait (all their loops, core/retry.js) instead of
 * retrying at once. A daily limit only resets at 00:00 UTC, so those wait longer.
 */
export function unavailable(e) {
  const msg = String(e?.message ?? e ?? "");
  const daily = /exceeded|limit|quota/i.test(msg);
  const retryAfter = daily ? 1800 : 60;
  return new Response(JSON.stringify({ error: daily ? "Relay over its daily limit" : "Relay busy" }), {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(retryAfter), ...CORS },
  });
}

/**
 * v0.27: a socket the relay does not take (unknown room, busy, over a limit, the object failed). A browser cannot read
 * the status of a refused upgrade, so the socket is accepted and closed at once with 4000 + status (core/socket.js).
 */
export function refuseSocket(answer) {
  const { code, reason } = refusal(answer);
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

/** Durable Object answer (101 + WebSocket, or an error) → SSE response held by the Worker. */
function sseOverSocket(res) {
  const ws = res.webSocket;
  if (!ws) return res;   // 4xx from the object (too many streams, bad query, …): pass it on as it is
  ws.accept();
  const enc = new TextEncoder();
  let timer;
  const body = new ReadableStream({
    start(controller) {
      const send = (event, data) => {
        try { controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* closed */ }
      };
      const end = () => {
        clearInterval(timer);
        try { controller.close(); } catch { /* closed */ }
      };
      ws.addEventListener("message", (e) => {
        const [event, data] = JSON.parse(e.data);
        send(event, data);
      });
      ws.addEventListener("close", end);
      ws.addEventListener("error", end);
      timer = setInterval(() => send("keep-alive", null), KEEPALIVE_MS);
    },
    cancel() {
      clearInterval(timer);
      try { ws.close(1000, "client gone"); } catch { /* closed */ }
    },
  });
  return new Response(body, { status: 200, headers: SSE_HEADERS });
}

/**
 * The network the push sender uses. `PUSH_FAKE_ORIGIN` (local tests only: must be http://127.0.0.1:<port>) sends every
 * push to that origin instead of the push service, same path (worker/test: a fake push service that decrypts).
 */
export function pushFetch(env) {
  const fake = typeof env?.PUSH_FAKE_ORIGIN === "string" && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(env.PUSH_FAKE_ORIGIN) ? env.PUSH_FAKE_ORIGIN : null;
  if (!fake) return (url, init) => fetch(url, init);
  return (url, init) => { const u = new URL(url); return fetch(fake + u.pathname + u.search, { ...init, headers: { ...init.headers, "x-push-host": u.host } }); };
}

/** One pair or one group (the class name stays PairRelay: renaming a Durable Object class needs a migration). Its
 * SQLite database holds only that room's rows. */
export class PairRelay {
  constructor(ctx, env) {
    this.ctx = ctx;
    // v0.27: `{"op":"ping"}` is answered by the runtime itself: a hibernated object is not woken and not billed.
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG)); } catch { /* older runtime */ }
    const sql = ctx.storage.sql;
    const adapter = {
      all: (q, ...args) => sql.exec(q, ...args).toArray(),
      run: (q, ...args) => { sql.exec(q, ...args); },
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    // 停用旧版本: when a ≤ 0.25 client was last seen here — memory, persisted at most hourly (core/cutoff.js OldMarker)
    this.old = new OldMarker({ load: () => ctx.storage.get("oldSeen"), save: (o) => { ctx.storage.put("oldSeen", o); } });   // read lazily
    this.relay = createRelay({
      oldClientSeenAt: () => this.old.seen(),
      store: new SqlStore(adapter),
      mode: env.RELAY_MODE === "compat" ? "compat" : "hosted",
      externalSinks: () => this.socketSinks(),
      sockets: () => this.clientSockets(),
      // one object per room: the per-address new-room limit cannot be counted here (use a WAF rate limiting rule)
      limits: { newPairsPerHourPerIp: Number.POSITIVE_INFINITY },
      // §38: a socket's frame counters, sent when it closes or every few hours (core/socket.js)
      statsSink: statsOn(env) ? (raw) => { const p = sendStats(env, raw); try { ctx.waitUntil(p); } catch { /* still runs */ } } : null,
    });
    this.statsOn = statsOn(env);
    // v0.30 (§40): Web Push to the recipient's browsers, sent from this object in ctx.waitUntil (only with the VAPID
    // secrets installed: scripts/relay_push_setup.sh)
    const vapid = vapidFromEnv(env);
    if (vapid) {
      PushSender.attach(this.relay, {
        vapid, fetch: pushFetch(env),
        waitUntil: (p) => { try { ctx.waitUntil(p); } catch { /* still runs */ } },
        statsSink: this.statsOn ? (raw) => { const p = sendStats(env, raw); try { ctx.waitUntil(p); } catch { /* still runs */ } } : null,
      });
    }
  }

  /** The Worker's SSE bridges (attachments without `ws: 1`). */
  socketSinks() {
    return this.liveSockets().filter((ws) => this.handleOf(ws) === null).map((ws) => {
      const a = ws.deserializeAttachment() ?? {};
      return {
        segs: a.segs ?? [], q: a.q ?? null,
        send: (event, data) => { try { ws.send(JSON.stringify([event, data])); } catch { /* gone */ } },
        at: a.at ?? 0,   // attachments from before this field count as the oldest
        close: (reason = "pair deleted") => { try { ws.close(1000, reason); } catch { /* gone */ } },
      };
    });
  }

  /**
   * v0.27: a client socket's handle for core/socket.js; its state is the attachment (kept across hibernation). One
   * handle per socket per wake-up of the object, so every change of the state goes through the same object.
   */
  handleOf(ws) {
    this.handles ??= new WeakMap();
    if (this.handles.has(ws)) return this.handles.get(ws);
    const a = ws.deserializeAttachment();
    const h = a?.ws === 1 ? {
      ws, state: a,
      save: () => { try { ws.serializeAttachment(h.state); } catch { /* closed */ } },
      send: (text) => { try { ws.send(text); } catch { /* gone */ } },
      close: (code, reason) => { try { ws.close(code, reason); } catch { /* gone */ } },
      // when the runtime last answered this socket's `{"op":"ping"}` (web clients; the Mac's protocol pings are not told)
      pingAt: () => this.ctx.getWebSocketAutoResponseTimestamp?.(ws)?.getTime() ?? 0,
    } : null;
    this.handles.set(ws, h);
    return h;
  }
  clientSockets() {
    return this.liveSockets().map((ws) => this.handleOf(ws)).filter((h) => h !== null && !h.gone);
  }
  /**
   * The object's sockets that are still open. A socket whose peer went away without a close handshake (the Worker
   * holding an old client's SSE stream was evicted, a network error) can still be listed as CLOSING / CLOSED for a
   * while; it must not count against maxStreams, or old SSE clients of that room get "Too many streams" (429).
   */
  liveSockets() {
    return this.ctx.getWebSockets().filter((ws) => !(ws.readyState >= 2));
  }
  ridOf(state) { return state.root === "groups" ? `g:${state.id}` : state.id; }

  async fetch(request) {
    // only the Worker sets these (it drops any a client sent): a ≤ 0.25 client was seen in this room
    if (OLD_SEATS.includes(request.headers.get(OLD_HEADER))) {
      await this.old.mark(request.headers.get(OLD_HEADER));
      if (request.headers.get(MARK_HEADER) === "1") return new Response(null, { status: 204 });
    }
    const route = socketRoute(new URL(request.url).pathname);
    if (route && (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket") {
      const ok = admitSocket(this.relay, route);
      if (!ok.rid) {
        return new Response(JSON.stringify({ error: ok.error }), {
          status: ok.status,
        headers: { ...(ok.retryAfter ? { "Retry-After": String(ok.retryAfter) } : {}), ...(ok.scope ? { [THROTTLE_HEADER]: ok.scope } : {}) },
        });
      }
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(newSocketState({
        ...route, ip: request.headers.get("x-relay-ip") ?? "?", now: Date.now(),
        client: this.statsOn ? (request.headers.get("x-relay-client") || clientOfRequest(request.headers, new URL(request.url))) : null, country: request.headers.get("x-relay-country"),
        ...(this.statsOn ? uaSample(request.headers, new URL(request.url)) : {}),
      }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.headers.get("Upgrade") === "websocket") {
      const s = this.relay.checkStreamRequest(request);
      if (s.error) return s.error;
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ segs: s.segs, q: s.q, at: Date.now() });
      server.send(JSON.stringify(["put", { path: "/", data: s.snapshot }]));
      return new Response(null, { status: 101, webSocket: client });
    }
    const res = await this.relay.fetch(request, { ip: request.headers.get("x-relay-ip") ?? "?" });
    if (request.method !== "GET" && res.ok) await this.armAlarm();
    return res;
  }

  // SSE bridges: the Worker never sends on them, only closes them. Client sockets (v0.27): frames.
  async webSocketMessage(ws, message) {
    const h = this.handleOf(ws);
    if (!h || h.gone) return;
    const r = await onFrame(this.relay, this.ridOf(h.state), h, message);
    if (r?.close) { this.gone(ws); h.close(r.close.code, r.close.reason); }
    else if (r?.wrote) await this.armAlarm();
  }
  webSocketClose(ws, code) {
    this.gone(ws);
    try { ws.close(code === 1005 ? 1000 : code, "closed"); } catch { /* already closed */ }
  }
  webSocketError(ws) {
    this.gone(ws);
    try { ws.close(1011, "error"); } catch { /* already closed */ }
  }
  /** A client socket is gone: its held presence is stored (core/socket.js onSocketGone). */
  gone(ws) {
    const h = this.handleOf(ws);
    if (!h || h.gone) return;
    h.gone = true;
    onSocketGone(this.relay, this.ridOf(h.state), h);
    h.save();
  }

  /** Daily housekeeping of this pair (idle TTL, message retention) — DESIGN §4.3. */
  // v0.25.1: checked once per wake-up of the object, not on every write (each getAlarm is a storage read).
  async armAlarm() {
    if (this.alarmArmed) return;
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
    this.alarmArmed = true;
  }
  async alarm() {
    this.relay.housekeep(Date.now());
    if (this.relay.store.allPairs(1).length) {
      await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
      this.alarmArmed = true;
    } else {
      await this.ctx.storage.deleteAll();
      this.alarmArmed = false;
    }
  }
}

/**
 * §38: the relay's statistics (core/stats.js StatsStore): one object ("stats") for the whole relay, its own SQLite.
 * POST /ingest a sealed batch (from the Worker isolates and the rooms' sockets); GET /query?… for /_relay/stats. Its
 * alarm runs once a day just after midnight (Asia/Shanghai) and deletes day hashes and salts older than two days.
 */
export class RelayStats {
  constructor(ctx) {
    this.ctx = ctx;
    const sql = ctx.storage.sql;
    const adapter = {
      all: (q, ...args) => sql.exec(q, ...args).toArray(),
      run: (q, ...args) => { sql.exec(q, ...args); },
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    this.store = new StatsStore(adapter);
    this.feedback = new FeedbackStore(adapter, { keyOf: (d) => this.store.keyOf(d) });   // 「意见反馈」, same salt
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/ingest") {
      let r;
      try {
        r = await this.store.ingest(await request.json());
      } catch {
        return new Response(null, { status: 400 });
      }
      await this.armAlarm();
      // §50: a batch with `app …` labels is answered with the day's totals per app (the Worker's daily quota); else 204 as before
      if (r?.apps) return new Response(JSON.stringify(r.apps), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(null, { status: 204 });
    }
    const route = feedbackRoute(`/_relay${url.pathname}`);
    if (route !== null) {
      const a = await this.feedback.handle(request.method, route, {
        body: request.method === "POST" ? await request.text() : "", params: url.searchParams,
        sender: request.headers.get("x-relay-sender"), country: request.headers.get("x-relay-country"),
      });
      if (!a) return new Response('{"error":"Not found"}', { status: 404 });
      // a thread check also leaves a rate row: the same nightly purge takes it
      if (request.method === "POST" && a.status < 300) await this.armAlarm();
      return new Response(JSON.stringify(a.body), { status: a.status, headers: a.headers });
    }
    if (request.method === "GET" && url.pathname === "/query") {
      const { status, body } = this.store.query(url.searchParams);
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    return new Response(null, { status: 404 });
  }
  /** Checked once per wake-up of the object (like PairRelay.armAlarm). */
  async armAlarm() {
    if (this.alarmArmed) return;
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(nextPurgeAt(Date.now()));
    this.alarmArmed = true;
  }
  async alarm() {
    this.store.purge(Date.now());
    this.feedback.purge(Date.now());
    if (this.store.pending() || this.feedback.pending()) await this.ctx.storage.setAlarm(nextPurgeAt(Date.now()));
    else this.alarmArmed = false;
  }
}

/** 00:05 of the next Asia/Shanghai day. */
export function nextPurgeAt(now) {
  const local = now + TZ_OFFSET_MS;
  const midnight = local - (local % DAY_MS) + DAY_MS - TZ_OFFSET_MS;
  return midnight + 5 * 60_000;
}
