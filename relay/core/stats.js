// 噜噜中转 daily statistics (docs/upgrade-compat.md §38, relay/README.md "Statistics"): aggregates only.
//
// What is counted, per Asia/Shanghai day and hour (UTC+8, no DST): requests and socket frames by room kind (pairs /
// groups), client (platform + version from the User-Agent), what they do (kindOf below), status class and country
// (Cloudflare's cf.country, two letters). Distinct rooms and devices per day are counted as HMAC(daily salt,
// SHA-256(id)) truncated to 8 bytes; the salt is random per day and deleted, with that day's hashes, two days later
// (only the counts are kept, for 90 days). No content (it is end-to-end sealed anyway), no IP addresses, no paths, no
// raw ids are ever stored; a routing id or device id never even reaches the stats store (sealBatch pre-hashes them).
//
// Pieces (transport-agnostic; Node ≥ 22 and Cloudflare Workers both have WebCrypto):
//   clientOf(ua)            User-Agent → "mac b1234" | "windows 0.28.1" | "linux 0.28.1" | "ios app" | "android app" |
//                           "web" | "web mobile" | "bot" | "script <tool>" | "unknown …"
//   clientOfRequest(h, url) the client's own tag (X-LuluPet-Client header / `?c=`, v0.29.1: "mac 0.29.1", "web 0.29.1",
//                           …) when there is a valid one, else clientOf(User-Agent)
//   kindOf(transport, method, segs, root)   → "rest.w.presence", "ws.r.messages", "sse.messages", …
//   StatsCollector          in-memory counters of one process / isolate; take() → a raw batch (ids in clear, memory only)
//   tallyFrame / socketBatch  per-socket counters kept in the socket's state (the Durable Object's attachment, so they
//                           survive hibernation without a timer); flushed when the socket closes or every few hours
//   sealBatch(raw)          → the batch the store accepts: every id replaced by SHA-256 (namespaced, 16 bytes)
//   StatsStore              SQLite (node:sqlite or a Durable Object's ctx.storage.sql): ingest / day / days / purge
//   tokenMatches(a, b)      constant-time bearer-token check of GET /_relay/stats
//
// Per-source volume (v0.30.3): a "source" = one client label in one room (≈ one device: a pair has two seats, and the
// two devices of a pair almost never run the same version). Its daily request + frame count and what it mostly does are
// kept as HMAC(daily salt, SHA-256("s:" room|client)) — the same daily salt as rooms and devices, deleted two days later,
// so a source cannot be followed from one day to the next. What leaves the store: a per-day summary (how many sources,
// median, p90, a histogram) and the top SOURCES_TOP by volume with their client label, main operations and the first 8
// hex digits of that day's hash (never a room id, a device id or an IP). Once a day's salt is gone only the summary
// stays, without the hashes.

/** Stats days are Asia/Shanghai days (fixed UTC+8: China has no DST). */
export const TZ = "Asia/Shanghai";
export const TZ_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;
/** Day hashes and their salt are deleted this many days after the day (day D is purged when today ≥ D + 2). */
export const SALT_KEEP_DAYS = 2;
/** Counters and distinct counts are kept this many days. */
export const KEEP_DAYS = 90;
/** A process / isolate sends its counters at most this often (or sooner after FLUSH_EVENTS events). */
export const FLUSH_MS = 60_000;
export const FLUSH_EVENTS = 5_000;
/** A socket sends its counters when it closes, or when it has counted this many hours (≈ every 4–5 h when busy). */
export const SOCKET_FLUSH_HOURS = 4;
export const SOCKET_FLUSH_CHARS = 2_000;
/** Bounds (a flood of strange User-Agents or ids must not grow memory or rows without limit). */
const MAX_KEYS_PER_HOUR = 2_000;
const MAX_IDS_PER_DAY = 100_000;
/** Per-source counters: at most this many sources per day per collector / per ingest, kinds per source. */
const MAX_SOURCES_PER_DAY = 20_000;
const MAX_KINDS_PER_SOURCE = 24;
/** How many of the busiest sources a day's summary lists. */
export const SOURCES_TOP = 10;
const MAX_LABEL = 40;
/** v0.36.1 unknown-client sample: raw User-Agents of requests labelled "unknown …" (see uaSample). */
export const UA_MAX_LEN = 200;
export const UA_PER_DAY = 20;
const UA_KEEP_DAYS = 14;
/** v0.36.2 why-blocked sample (stats_why): ≤ WHY_PER_DAY distinct (label, reason, origin) per day, kept WHY_KEEP_DAYS days. */
export const WHY_PER_DAY = 30;
const WHY_KEEP_DAYS = 14;
export const ORIGIN_MAX_LEN = 80;
const MAX_TAGS_PER_UA = 4;

export const STATS_PATH = "/_relay/stats";

/** {day: "YYYY-MM-DD", hour: 0…23} of a time in Asia/Shanghai. */
export function dayHour(ms) {
  const d = new Date(ms + TZ_OFFSET_MS);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}
export const dayOf = (ms) => dayHour(ms).day;
/** "YYYY-MM-DD" ± n days. */
export function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}
const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// ---- what a request is ----

/**
 * The client of a request, from its User-Agent (clientOfRequest prefers the client's own tag):
 *   Mac app       URLSession's default "LuluPet/<CFBundleVersion> CFNetwork/… Darwin/…": the build number (git commit
 *                 count, scripts/build_app.sh) → "mac b<N>"; scripts/relay_daily_report.mjs maps it to a version
 *   Windows/Linux Electron's default "… <name>/<app version> Chrome/… Electron/…" (app version = VERSION, written into
 *                 the packaged package.json by scripts/windows_installers.sh / linux_installers.sh)
 *   Android app   WebView ("; wv)")             iOS app  WKWebView (iPhone / iPad without "Safari/")
 *   browsers      "web" (desktop) / "web mobile"
 *   a "LuluPet-<Platform>/<x.y.z>" token anywhere → that platform and version
 *   not an app    "bot" (crawlers, scanners, headless browsers), "script <curl|node|python|go|java|…>" (HTTP libraries,
 *                 command-line tools), "unknown cfnetwork" (another Apple program), "unknown empty" (no User-Agent),
 *                 "unknown" (anything else). Before v0.29.1 all of these were one "other" (old days keep that label).
 */
export function clientOf(ua) {
  ua = String(ua ?? "").trim();
  let m = /^LuluPet\/(\d{1,7})\s+CFNetwork\//.exec(ua);
  if (m) return `mac b${m[1]}`;
  if (/^LuluPet[/ ]/.test(ua) && /CFNetwork\//.test(ua)) return "mac dev";
  m = /\bLuluPet-(Mac|Windows|Linux|Android|iOS|Web)\/(\d{1,4}\.\d{1,4}\.\d{1,4})\b/.exec(ua);   // case matters: Electron's "lulupet-windows/…" is the package name
  if (m) return tagLabel(m[1].toLowerCase(), m[2], ua);
  if (/\bElectron\//.test(ua)) {
    const os = /\(Windows/.test(ua) ? "windows" : /Linux|X11|CrOS/.test(ua) ? "linux" : /Macintosh/.test(ua) ? "electron-mac" : "electron";
    m = /\/(\d{1,3}\.\d{1,3}\.\d{1,3})(?:[-+][\w.]{1,20})?\s+Chrome\/\S+\s+Electron\//.exec(ua);
    return m ? `${os} ${m[1]}` : os;
  }
  if (!ua) return "unknown empty";
  // The app WebViews first: a device model like "CUBOT P50" or "Robot X" contains "bot" and must not make the app a "bot".
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return "android app";
  if (/AppleWebKit\//.test(ua) && !/Safari\//.test(ua) && /\b(iPhone|iPad|iPod)\b|Macintosh/.test(ua) && !/Chrome|CriOS|FxiOS|Headless/.test(ua)) return "ios app";
  if (BOT_UA.test(ua)) return "bot";
  if (/^Mozilla\/5\.0/.test(ua)) return /Mobile|Android|iPhone|iPad|iPod/.test(ua) ? "web mobile" : "web";
  for (const [name, re] of SCRIPT_UA) if (re.test(ua)) return `script ${name}`;
  if (/CFNetwork\//.test(ua)) return "unknown cfnetwork";
  return "unknown";
}
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|scanner|zgrab|masscan|nmap|censys|expanse|nuclei|Headless|PhantomJS|facebookexternalhit/i;
const SCRIPT_UA = [
  ["curl", /^curl\//i], ["wget", /^Wget\//i], ["node", /^(node|undici|node-fetch|axios|got)\b/i],
  ["python", /python|aiohttp|httpx|urllib/i], ["go", /^Go-http-client\//], ["java", /^(okhttp|Java\/|Apache-HttpClient|Dalvik\/)/i],
  ["deno", /^Deno\//], ["bun", /^Bun\//], ["postman", /PostmanRuntime|insomnia/i], ["powershell", /PowerShell/i],
];

/** v0.29.1: platform of a client's own tag → label (the same labels clientOf gives, plus the version). */
const TAG_PLATFORMS = { mac: "mac", windows: "windows", linux: "linux", android: "android app", ios: "ios app", web: "web" };
function tagLabel(platform, version, ua) {
  const p = TAG_PLATFORMS[platform];
  if (!p) return null;
  const label = p === "web" && /Mobile|Android|iPhone|iPad|iPod/.test(String(ua ?? "")) ? "web mobile" : p;
  return `${label} ${version}`;
}

/** The header a non-browser client (the Mac app) names itself with: "X-LuluPet-Client: mac/0.29.1". */
export const CLIENT_HEADER = "x-lulupet-client";
/**
 * …and the query parameter a page names itself with when it opens a socket (`/pairs/<id>/ws?c=web-0.29.1`): a browser
 * cannot put a header on a WebSocket, and a custom header on fetch() would cost a CORS preflight. Relays ignore query
 * parameters they do not know (core/relay.js parseQuery), so a new client on an older relay is not bothered by it.
 */
export const CLIENT_PARAM = "c";

/** "mac/0.29.1", "web-0.29.1", "android-0.29.1" … → label; null when it is not such a tag (platform + version only). */
export function clientTag(tag, ua = null) {
  const m = /^(mac|windows|linux|android|ios|web)[-/](\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(String(tag ?? "").trim().toLowerCase());
  return m ? tagLabel(m[1], m[2], ua) : null;
}

/**
 * The client of an HTTP request or socket upgrade: the client's own valid tag (CLIENT_HEADER, else `?c=`), else
 * clientOf(User-Agent). `headers` = Headers or anything with get(name); `url` = a URL (or null).
 */
export function clientOfRequest(headers, url = null) {
  const ua = headers?.get?.("user-agent") ?? null;
  return clientTag(headers?.get?.(CLIENT_HEADER), ua) ?? clientTag(url?.searchParams?.get(CLIENT_PARAM), ua) ?? clientOf(ua);
}

/**
 * A raw User-Agent made safe to keep: control characters out, anything that looks like an email, a URL, a long hex
 * string (hash, UUID, device id) or a token (a run of ≥ 20 base64-ish characters) replaced by "~", cut to UA_MAX_LEN.
 * Stripped again after the cut so a token cut in half is not left behind.
 */
export function sanitizeUa(ua) {
  const strip = (t) => t
    .replace(/[^\S ]+|[\u0000-\u001f\u007f]/g, " ")
    .replace(/[^\s@]*@[^\s@]*/g, "~")                          // email (or anything with an @)
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, "~")             // URL
    .replace(/\bwww\.\S+/gi, "~")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "~")   // UUID
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b/gi, "~")        // long hex
    .replace(/[A-Za-z0-9_+=\/-]{20,}/g, "~");                  // token-like run
  return strip(strip(String(ua ?? "").slice(0, 1000)).slice(0, UA_MAX_LEN)).replace(/\s+/g, " ").trim().slice(0, UA_MAX_LEN) || "(empty)";
}

/** Our own client tags are "<platform>-<x.y.z>" (clientTag). What a request sent as `?c=` / header, for the sample:
 * "none", the tag when it is short and only [a-z0-9._/-] (a valid-looking id), else "other" (it could carry anything). */
export function sanitizeTag(tag) {
  const t = String(tag ?? "").trim().toLowerCase();
  if (!t || t === "none") return "none";
  return /^[a-z]{2,10}[-/]\d{1,4}(\.\d{1,4}){0,2}$/.test(t) ? t : "other";
}

/** {ua, tag} of a request for the unknown-client sample (both already sanitized). */
export function uaSample(headers, url = null) {
  const ua = sanitizeUa(headers?.get?.("user-agent") ?? "");
  return { ua, tag: sanitizeTag(headers?.get?.(CLIENT_HEADER) ?? url?.searchParams?.get(CLIENT_PARAM) ?? "") };
}
/**
 * The Origin of a browser request for the why-blocked sample: scheme + host (+ a non-default port), lowercase, ≤ 80 chars,
 * no path / userinfo; token-like host labels (long hex, 20+ letters-and-digits without a hyphen) become "~". Missing → "(none)",
 * "null" → "null". Idempotent (a stored value goes through it again on ingest).
 */
export function sanitizeOrigin(raw) {
  const o = String(raw ?? "").trim().toLowerCase();
  if (!o || o === "(none)") return "(none)";
  if (o === "null") return "null";
  if (o === "-") return "-";
  const m = /^([a-z][a-z0-9+.-]{0,19}):\/\/(?:[^/?#@\s]*@)?(\[[0-9a-f:.]+\]|[^/?#:\s]*)(?::(\d{1,5}))?(?:[/?#]|$)/.exec(o);
  if (!m) return "~";
  const [, scheme, host, port] = m;
  const label = (l) => (/^(?=[0-9a-f]*\d)[0-9a-f]{12,}$/.test(l) || /^[a-z0-9_+=]{24,}$/.test(l) || (/^[a-z0-9_+=]{20,}$/.test(l) && /\d/.test(l)) ? "~" : l);
  const h = host.startsWith("[") ? host : host.split(".").map(label).join(".").replace(/[^a-z0-9.\-~]/g, "");
  const p = port && !((scheme === "http" && port === "80") || (scheme === "https" && port === "443")) ? `:${port}` : "";
  return `${scheme}://${h || "~"}${p}`.slice(0, ORIGIN_MAX_LEN);
}
const isUnknown = (client) => String(client).startsWith("unknown");

/** "mac b1234" → "mac"; "windows 0.28.1" → "windows"; "web mobile" → "web". */
export function platformOf(client) {
  const p = String(client).split(" ")[0];
  return ["mac", "windows", "linux", "ios", "android", "web"].includes(p) ? p : "other";
}

const SECTIONS = new Set(["messages", "presence", "read", "devices", "push", "tools", "meta", "members"]);

/**
 * What a request or frame does: "<transport>.<r|w|sub>.<section>" (transport rest | sse | ws), plus
 * "ws.open", "ws.unsub", "ws.ping", "ws.bad", "preflight", "health", "invalid". Special sections: "room" (a group's
 * presence/<slot>/room, the 客厅 position), "wipe" (DELETE of a whole room), "root" (shallow GET of the room).
 */
export function kindOf(transport, method, segs = [], root = "pairs") {
  const sec = segs.length === 0 ? "root" : SECTIONS.has(segs[0]) ? segs[0] : "other";
  if (transport === "sse") return `sse.${sec}`;
  if (method === "SUB") return `${transport}.sub.${sec}`;
  if (method === "GET" || method === "HEAD") return `${transport}.r.${sec}`;
  if (sec === "root") return `${transport}.w.${method === "DELETE" ? "wipe" : "root"}`;
  if (root === "groups" && sec === "presence" && segs[2] === "room") return `${transport}.w.room`;
  return `${transport}.w.${sec}`;
}

/** (v0.36.1: a request refused as 「不是官方客户端」 by core/official.js is counted as status "blocked", not "4xx"; in the observe-only mode "report" a served request that WOULD have been refused
 * is counted as "wouldblock" instead of its own status. A ≤ 0.25 client refused by core/cutoff.js is counted as "cutoff"
 * (after 0.38.0; "4xx" before): no active room, still a source, so its retries stay visible.)
 * Status class: "2xx" (101 counts as success), "2xxedge" (v0.30.3: a ≤ 0.25 client's tools read answered from the
 * Worker's edge cache, worker/src/edge-cache.js, without the Durable Object), "3xx", "4xx", "429", "429room" /
 * "429writes" (the room's request / write bucket, core/relay.js THROTTLE_HEADER), "429streams" / "429subs" (the room's
 * stream cap / one socket's subscription cap), "429memo" (repeated by the Worker
 * without waking the object), "5xx". */
export function statusClass(status, throttle = null, memo = false, edge = false) {
  if (status === 429) return memo ? "429memo" : ["room", "writes", "streams", "subs"].includes(throttle) ? `429${throttle}` : "429";
  if (status === 101 || (status >= 200 && status < 300)) return edge ? "2xxedge" : "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  return "5xx";
}

/** Path of a REST request → {root, id, segs} (no id check: the relay does that), or null. */
export function restRoute(pathname) {
  const m = /^\/(pairs|groups)\/([^/.]+)(?:\.json$|\/(.*)\.json$)/.exec(pathname);
  if (!m) return null;
  let segs;
  try { segs = (m[3] ?? "").split("/").filter(Boolean).map(decodeURIComponent); } catch { return null; }
  return { root: m[1], id: m[2], segs };
}

/** The outer `device` of a presence body (JSON text), or null. Only this field is read. */
export function deviceOf(body) {
  try {
    const v = typeof body === "string" ? JSON.parse(body) : body;
    const d = v && typeof v === "object" ? v.device : null;
    return typeof d === "string" && d.length > 0 && d.length <= 64 ? d : null;
  } catch { return null; }
}

/** Whether a request writes a presence node that can carry `device` (presence/<seat> itself, PUT or PATCH). */
export const isPresenceWrite = (method, segs) => (method === "PUT" || method === "PATCH") && segs[0] === "presence" && segs.length === 2;

const SOCKET_ROUTE = /^\/(pairs|groups)\/([^/]+)\/ws$/;

/**
 * What an HTTP request to the relay is, for the statistics (Worker and Node server alike): {section, client, kind,
 * room, device, source}. Reads the body only of a presence write, and of that only `device`. `source` = the room the
 * request is about, for the per-source volume (also on a preflight, which has no `room`).
 */
export async function describeRequest(request, url = new URL(request.url)) {
  const client = clientOfRequest(request.headers, url);
  const method = request.method.toUpperCase();
  const base = { section: "-", client, room: null, device: null, source: null };
  if (isUnknown(client)) Object.assign(base, uaSample(request.headers, url));
  if (method === "OPTIONS") {
    const r = restRoute(url.pathname), w = SOCKET_ROUTE.exec(url.pathname);
    return { ...base, kind: "preflight", source: r ? `${r.root}/${r.id}` : w ? `${w[1]}/${w[2]}` : null };
  }
  if (url.pathname === "/" || url.pathname === "/_relay/health") return { ...base, kind: "health" };
  const ws = SOCKET_ROUTE.exec(url.pathname);
  if (ws) return { ...base, section: ws[1], kind: "ws.open", room: `${ws[1]}/${ws[2]}`, source: `${ws[1]}/${ws[2]}` };
  const r = restRoute(url.pathname);
  if (!r) return { ...base, kind: "invalid" };
  const sse = method === "GET" && (request.headers.get("accept") ?? "").includes("text/event-stream");
  let device = null;
  if (isPresenceWrite(method, r.segs)) {
    try { device = deviceOf(await request.clone().text()); } catch { device = null; }
  }
  const room = `${r.root}/${r.id}`;
  return { ...base, section: r.root, kind: kindOf(sse ? "sse" : "rest", method, r.segs, r.root), room, device, source: room };
}

/**
 * Counts a described request once its answer is known. Rooms only when the relay knew the id; devices on success;
 * sources (per-source volume) unless the id was unknown (404: scanners must not make a source per guess).
 */
export function recordRequest(collector, d, status, { why = null, blocked = false, overQuota = false, cutoff = false, wouldBlock = false, throttle = null, memo = false, edge = false, country = null, at } = {}) {
  if (!collector || !d) return;
  const cls = blocked ? "blocked" : overQuota ? "overquota" : cutoff ? "cutoff" : wouldBlock && status < 400 ? "wouldblock" : statusClass(status, throttle, memo, edge);
  collector.add({
    section: d.section, client: d.client, kind: d.kind, status: cls, country, at,
    room: !blocked && !overQuota && !cutoff && status !== 404 && status < 500 ? d.room : null,   // a refused request is no active room / source
    device: cls === "2xx" ? d.device : null,
    source: !blocked && !overQuota && status !== 404 ? d.source ?? d.room ?? null : null,
    ua: d.ua ?? null, tag: d.tag ?? null,
    why: why && (cls === "blocked" || cls === "wouldblock") ? why : null,
  });
}

// ---- counting ----

const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const clean = (s) => String(s ?? "").replace(/[|\u0000-\u001f]/g, "").slice(0, MAX_LABEL) || "-";

/**
 * Counters of one process (Node) or one Worker isolate. Nothing here is persistent: an isolate that is evicted loses
 * what it had not sent yet (≤ FLUSH_MS of its requests).
 */
export class StatsCollector {
  constructor({ now = () => Date.now(), flushMs = FLUSH_MS, flushEvents = FLUSH_EVENTS } = {}) {
    this.now = now;
    this.flushMs = flushMs;
    this.flushEvents = flushEvents;
    this.reset();
    this.sent = new Map();   // day → Set of "r <room>" / "d <device>" already sent by this collector (memory only)
  }
  reset() {
    this.hours = new Map();  // "day|hour" → {x: {}, cc: {}}
    this.rooms = new Map();  // day → Map(roomKey → section)
    this.devices = new Map();   // day → Map(device → client)
    this.sources = new Map();   // day → Map("<room>|<client>" → {c: client, n, k: {kind: n}})
    this.uas = new Map();       // day → Map(sanitized UA → {n, k: {kind: n}, t: {tag: n}}), unknown clients only
    this.why = new Map();       // day → Map("label|reason|origin" → {l, r, o, n, k: {kind: n}}): v0.36.2 why-blocked sample
    this.events = 0;
    this.since = null;
  }
  /**
   * One request / socket open: {section: "pairs"|"groups"|"-", client, kind, status (class), country?, room?, device?}.
   * `room` = "<pairs|groups>/<id>", `device` = presence `device`, `source` = the room for the per-source volume: all
   * stay in memory until sealBatch hashes them.
   */
  add({ section = "-", client = "other", kind, status, country = null, room = null, device = null, source = null, ua = null, tag = null, why = null, at = this.now() }) {
    const { day, hour } = dayHour(at);
    const hk = `${day}|${hour}`;
    let h = this.hours.get(hk);
    if (!h) { h = { x: {}, cc: {}, keys: 0 }; this.hours.set(hk, h); }
    let key = `${clean(section)}|${clean(client)}|${clean(kind)}|${clean(status)}`;
    // an approved app's labels (§50: bounded by the approved list) never collapse into "other": the daily quota is read from them
    if (!(key in h.x) && h.keys >= MAX_KEYS_PER_HOUR && !String(client).startsWith("app ")) key = "-|other|other|-";
    if (!(key in h.x)) h.keys++;
    bump(h.x, key);
    if (country) bump(h.cc, /^[A-Z]{2}$/.test(country) ? country : "XX");
    if (room) this.noteId(this.rooms, day, "r", room, section);
    if (device) this.noteId(this.devices, day, "d", device, clean(client));
    if (source) noteSource(this.sources, day, source, clean(client), clean(kind), 1);
    if (ua && isUnknown(client)) noteUa(this.uas, day, ua, clean(kind), tag, 1);
    if (why) noteWhy(this.why, day, clean(client), why.reason, why.origin, clean(kind), 1);
    this.events++;
    this.since ??= at;
  }
  noteId(map, day, kind, id, label) {
    const sent = this.sent.get(day);
    if (sent?.has(`${kind} ${id}|${label}`)) return;
    let m = map.get(day);
    if (!m) { m = new Map(); map.set(day, m); }
    if (m.size < MAX_IDS_PER_DAY) m.set(id, label);
  }
  /** Whether it is time to send (FLUSH_MS since the first unsent event, or FLUSH_EVENTS events). */
  due(now = this.now()) {
    return this.events > 0 && (this.events >= this.flushEvents || now - this.since >= this.flushMs);
  }
  /** The unsent counters as a raw batch (null when empty); the collector starts over. */
  take() {
    if (this.events === 0 && !this.rooms.size && !this.devices.size && !this.uas.size && !this.why.size) return null;
    const batch = {
      v: 1,
      hours: [...this.hours].map(([hk, h]) => { const [day, hour] = hk.split("|"); return { day, hour: Number(hour), x: h.x, cc: h.cc }; }),
      rooms: Object.fromEntries([...this.rooms].map(([d, m]) => [d, [...m]])),
      devices: Object.fromEntries([...this.devices].map(([d, m]) => [d, [...m]])),
      sources: sourcesOut(this.sources),
      uas: uasOut(this.uas),
      why: whyOut(this.why),
    };
    // Remember what was sent today (a room seen on every request is hashed and sent once per isolate per day).
    const today = dayOf(this.now());
    for (const d of this.sent.keys()) if (d < addDays(today, -1)) this.sent.delete(d);
    for (const [kind, map] of [["r", this.rooms], ["d", this.devices]]) {
      for (const [d, m] of map) {
        if (!this.sent.has(d)) this.sent.set(d, new Set());
        const s = this.sent.get(d);
        if (s.size > MAX_IDS_PER_DAY) s.clear();
        for (const [id, label] of m) s.add(`${kind} ${id}|${label}`);
      }
    }
    this.reset();
    return batch;
  }
}

/** Counts `n` of `kind` for the source "<room>|<client>" of `day` (bounded: a flood of rooms drops new sources). */
function noteSource(map, day, room, client, kind, n) {
  let m = map.get(day);
  if (!m) { m = new Map(); map.set(day, m); }
  const id = `${room}|${client}`;
  let e = m.get(id);
  if (!e) {
    if (m.size >= MAX_SOURCES_PER_DAY) return;
    e = { c: client, n: 0, k: {} };
    m.set(id, e);
  }
  e.n += n;
  if (kind in e.k || Object.keys(e.k).length < MAX_KINDS_PER_SOURCE) bump(e.k, kind, n);
}
/** Counts `n` of `kind` (and of `tag`) for the unknown User-Agent `ua` of `day` (at most UA_PER_DAY distinct per day). */
function noteUa(map, day, ua, kind, tag, n) {
  let m = map.get(day);
  if (!m) { m = new Map(); map.set(day, m); }
  let e = m.get(ua);
  if (!e) {
    if (m.size >= UA_PER_DAY) return;
    e = { n: 0, k: {}, t: {} };
    m.set(ua, e);
  }
  e.n += n;
  if (kind in e.k || Object.keys(e.k).length < MAX_KINDS_PER_SOURCE) bump(e.k, kind, n);
  const t = sanitizeTag(tag);
  if (t in e.t || Object.keys(e.t).length < MAX_TAGS_PER_UA) bump(e.t, t, n);
}
/** Counts `n` of `kind` for (label, reason, origin) of `day` (≤ WHY_PER_DAY distinct per day). `origin` is sanitized here. */
function noteWhy(map, day, label, reason, origin, kind, n) {
  const r = /^[a-z-]{1,20}$/.test(String(reason)) ? reason : "other";
  const o = origin === "-" ? "-" : sanitizeOrigin(origin);
  let m = map.get(day);
  if (!m) { m = new Map(); map.set(day, m); }
  const id = `${label}|${r}|${o}`;
  let e = m.get(id);
  if (!e) {
    if (m.size >= WHY_PER_DAY) return;
    e = { l: label, r, o, n: 0, k: {} };
    m.set(id, e);
  }
  e.n += n;
  if (kind in e.k || Object.keys(e.k).length < MAX_KINDS_PER_SOURCE) bump(e.k, kind, n);
}
const whyOut = (map) => Object.fromEntries([...map].map(([d, m]) => [d, [...m.values()].map((e) => [e.l, e.r, e.o, e.n, e.k])]));

/** day → Map(ua → {n, k, t}) → the raw batch's {day: [[ua, n, {kind: n}, {tag: n}], …]}. */
const uasOut = (map) => Object.fromEntries([...map].map(([d, m]) => [d, [...m].map(([ua, e]) => [ua, e.n, e.k, e.t])]));

/** day → Map(id → {c, n, k}) → the raw batch's {day: [[id, client, n, {kind: n}], …]}. */
const sourcesOut = (map) => Object.fromEntries([...map].map(([d, m]) => [d, [...m].map(([id, e]) => [id, e.c, e.n, e.k])]));

/**
 * A socket frame, counted in the socket's own state (`state.st`, kept in the Durable Object's attachment across
 * hibernation). Returns true when the socket should send its counters now (socketBatch).
 */
export function tallyFrame(state, { kind, status, device = null, client = null, country = null }, now) {
  // no label from the upgrade (a socket older than the statistics): "unknown socket" (was "other" before v0.29.1)
  const st = (state.st ??= { c: clean(client ?? "unknown socket"), cc: country && /^[A-Z]{2}$/.test(country) ? country : null, h: {}, d: [] });
  const { day, hour } = dayHour(now);
  const hk = `${day}|${hour}`;
  const h = (st.h[hk] ??= {});
  bump(h, `${clean(kind)}|${clean(status)}`);
  if (device && !st.d.includes(device) && st.d.length < 4) st.d.push(device);
  return Object.keys(st.h).length > SOCKET_FLUSH_HOURS || JSON.stringify(st.h).length > SOCKET_FLUSH_CHARS;
}

/** The socket's counters as a raw batch (null when there are none); the socket starts counting again. */
export function socketBatch(state) {
  const st = state?.st;
  if (!st || !Object.keys(st.h).length) return null;
  const section = state.root === "groups" ? "groups" : "pairs";
  const room = `${state.root}/${state.id}`;
  const hours = [];
  const days = new Set();
  const sources = new Map();
  for (const [hk, h] of Object.entries(st.h)) {
    const [day, hour] = hk.split("|");
    days.add(day);
    const x = {};
    let n = 0;
    for (const [k, v] of Object.entries(h)) {
      const [kind, status] = k.split("|");
      x[`${section}|${st.c}|${kind}|${status}`] = v;
      noteSource(sources, day, room, st.c, kind, v);
      n += v;
    }
    hours.push({ day, hour: Number(hour), x, cc: st.cc ? { [st.cc]: n } : {} });
  }
  const uas = new Map();
  if (st.u && isUnknown(st.c)) {
    for (const [hk, h] of Object.entries(st.h)) {
      for (const [k, v] of Object.entries(h)) noteUa(uas, hk.split("|")[0], st.u, k.split("|")[0], st.t, v);
    }
  }
  const batch = {
    v: 1, hours,
    rooms: Object.fromEntries([...days].map((d) => [d, [[room, section]]])),
    devices: Object.fromEntries([...days].map((d) => [d, st.d.map((dev) => [dev, st.c])])),
    sources: sourcesOut(sources),
    uas: uasOut(uas),
  };
  st.h = {};
  st.d = [];
  return batch;
}

// ---- hashing ----

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const utf8 = (s) => new TextEncoder().encode(s);

/** SHA-256("lulupet-stats:<kind>:<id>"), first 16 bytes, hex. What leaves the relay for the stats store. */
export async function prehash(kind, id) {
  return hex(await crypto.subtle.digest("SHA-256", utf8(`lulupet-stats:${kind}:${id}`))).slice(0, 32);
}

/** Raw batch → the batch the stats store accepts: ids replaced by prehash(). */
export async function sealBatch(raw) {
  if (!raw) return null;
  const seal = async (byDay, kind) => {
    const out = {};
    for (const [day, list] of Object.entries(byDay ?? {})) {
      out[day] = await Promise.all(list.map(async ([id, label]) => [await prehash(kind, id), label]));
    }
    return out;
  };
  const sources = {};
  for (const [day, list] of Object.entries(raw.sources ?? {})) {
    sources[day] = await Promise.all(list.map(async ([id, label, n, k]) => [await prehash("s", id), label, n, k]));
  }
  return { v: 1, hours: raw.hours ?? [], rooms: await seal(raw.rooms, "r"), devices: await seal(raw.devices, "d"), sources, uas: raw.uas ?? {}, why: raw.why ?? {} };
}

/** Constant-time comparison of a presented bearer token with the configured one (both hashed first). */
export async function tokenMatches(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !expected.length) return false;
  const [a, b] = await Promise.all([given, expected].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(s)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
/** "Bearer <token>" → token (or null). */
export const bearer = (header) => /^Bearer\s+(\S+)\s*$/i.exec(String(header ?? ""))?.[1] ?? null;

// ---- the store ----

export const STATS_SCHEMA = [
  // counters of one hour (Shanghai): {"<section>|<client>|<kind>|<status>": n}, {"<country>": n}
  `CREATE TABLE IF NOT EXISTS stats_hours (day TEXT NOT NULL, hour INTEGER NOT NULL, x TEXT NOT NULL, cc TEXT NOT NULL,
     PRIMARY KEY (day, hour)) WITHOUT ROWID`,
  // the day's random salt; deleted SALT_KEEP_DAYS after the day together with its stats_seen rows
  `CREATE TABLE IF NOT EXISTS stats_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID`,
  // HMAC(salt, prehash) of every room ('r', label = pairs | groups) and device ('d', label = client) seen that day
  `CREATE TABLE IF NOT EXISTS stats_seen (day TEXT NOT NULL, kind TEXT NOT NULL, h TEXT NOT NULL, label TEXT NOT NULL,
     PRIMARY KEY (day, kind, h, label)) WITHOUT ROWID`,
  // the distinct counts of a day whose hashes are gone (JSON of distinctOf(), plus `sources`: sourcesSummary without hashes)
  `CREATE TABLE IF NOT EXISTS stats_days (day TEXT PRIMARY KEY, distinct_json TEXT NOT NULL) WITHOUT ROWID`,
  // v0.30.3 per-source volume: HMAC(salt, SHA-256("s:" room|client)) → client label, requests + frames, {kind: n};
  // deleted with the day's salt (only the summary stays, in stats_days)
  `CREATE TABLE IF NOT EXISTS stats_src (day TEXT NOT NULL, h TEXT NOT NULL, label TEXT NOT NULL, n INTEGER NOT NULL,
     k TEXT NOT NULL, PRIMARY KEY (day, h)) WITHOUT ROWID`,
  // v0.36.1 raw User-Agents of "unknown …" clients (sanitizeUa: no emails / URLs / ids), ≤ UA_PER_DAY per day, with the
  // request kinds {kind: n} and the client tags {tag: n}; no room, device or IP. Kept UA_KEEP_DAYS days.
  `CREATE TABLE IF NOT EXISTS stats_ua (day TEXT NOT NULL, ua TEXT NOT NULL, n INTEGER NOT NULL, k TEXT NOT NULL,
     t TEXT NOT NULL, PRIMARY KEY (day, ua)) WITHOUT ROWID`,
  // v0.36.2 why a request was (or would have been) refused as 「不是官方客户端」: per (client label, reason code, Origin scheme+host of
  // a browser-labelled request, else "-") the count and {kind: n}; ≤ WHY_PER_DAY rows per day, kept WHY_KEEP_DAYS days. No IP / room / device.
  `CREATE TABLE IF NOT EXISTS stats_why (day TEXT NOT NULL, label TEXT NOT NULL, reason TEXT NOT NULL, origin TEXT NOT NULL,
     n INTEGER NOT NULL, k TEXT NOT NULL, PRIMARY KEY (day, label, reason, origin)) WITHOUT ROWID`,
];

const parseObj = (s) => { try { const v = JSON.parse(s); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
const isHash = (s) => typeof s === "string" && /^[0-9a-f]{32}$/.test(s);

/** Stats over the relay's tiny SQL adapter ({all, run, tx}; core/sqlstore.js). */
export class StatsStore {
  constructor(adapter, { now = () => Date.now() } = {}) {
    this.db = adapter;
    this.now = now;
    this.keys = new Map();   // day → HMAC CryptoKey
    this.lastPurge = 0;
    for (const s of STATS_SCHEMA) this.db.run(s);
  }

  /** The HMAC key of `day` (salt created on first use). */
  async keyOf(day) {
    let k = this.keys.get(day);
    if (k) return k;
    let salt = this.db.all("SELECT salt FROM stats_salts WHERE day = ?", day)[0]?.salt;
    if (!salt) {
      salt = hex(crypto.getRandomValues(new Uint8Array(32)));
      this.db.run("INSERT OR IGNORE INTO stats_salts (day, salt) VALUES (?, ?)", day, salt);
      salt = this.db.all("SELECT salt FROM stats_salts WHERE day = ?", day)[0].salt;
    }
    const raw = Uint8Array.from(salt.match(/../g), (h) => parseInt(h, 16));
    k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    this.keys.set(day, k);
    return k;
  }

  /**
   * Merges a sealed batch. Counters older than KEEP_DAYS and ids of a day whose salt is already gone (or more than a
   * day in the future) are dropped. Returns {hours, ids} (rows touched, for the cost notes).
   */
  async ingest(batch, now = this.now()) {
    if (!batch || batch.v !== 1) throw new Error("bad batch");
    const today = dayOf(now);
    const oldest = addDays(today, -KEEP_DAYS);
    const idsFrom = addDays(today, -(SALT_KEEP_DAYS - 1));
    const tomorrow = addDays(today, 1);
    const hours = (Array.isArray(batch.hours) ? batch.hours : []).slice(0, 500)
      .filter((h) => isDay(h?.day) && h.day >= oldest && h.day <= tomorrow && Number.isInteger(h.hour) && h.hour >= 0 && h.hour < 24);
    const seen = [];
    const src = [];
    for (const [day, list] of Object.entries(batch.sources ?? {})) {
      if (!isDay(day) || day < idsFrom || day > tomorrow || !Array.isArray(list)) continue;
      const key = await this.keyOf(day);
      for (const e of list.slice(0, MAX_SOURCES_PER_DAY)) {
        if (!Array.isArray(e) || !isHash(e[0]) || !Number.isSafeInteger(e[2]) || e[2] <= 0) continue;
        const k = {};
        for (const [kind, n] of Object.entries(e[3] && typeof e[3] === "object" ? e[3] : {}).slice(0, MAX_KINDS_PER_SOURCE)) {
          if (Number.isSafeInteger(n) && n > 0) k[clean(kind)] = n;
        }
        const mac = hex(await crypto.subtle.sign("HMAC", key, utf8(e[0]))).slice(0, 16);
        src.push([day, mac, clean(e[1]), e[2], k]);
      }
    }
    for (const [kind, byDay] of [["r", batch.rooms], ["d", batch.devices]]) {
      for (const [day, list] of Object.entries(byDay ?? {})) {
        if (!isDay(day) || day < idsFrom || day > tomorrow || !Array.isArray(list)) continue;
        const key = await this.keyOf(day);
        for (const e of list.slice(0, MAX_IDS_PER_DAY)) {
          if (!Array.isArray(e) || !isHash(e[0])) continue;
          const mac = hex(await crypto.subtle.sign("HMAC", key, utf8(e[0]))).slice(0, 16);
          seen.push([day, kind, mac, clean(e[1])]);
        }
      }
    }
    const uas = [];
    for (const [day, list] of Object.entries(batch.uas ?? {})) {
      if (!isDay(day) || day < addDays(today, -UA_KEEP_DAYS) || day > tomorrow || !Array.isArray(list)) continue;
      for (const e of list.slice(0, UA_PER_DAY)) {
        if (!Array.isArray(e) || typeof e[0] !== "string" || !Number.isSafeInteger(e[1]) || e[1] <= 0) continue;
        const sub = (o, cap, f) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).slice(0, cap)
          .filter(([, v]) => Number.isSafeInteger(v) && v > 0).map(([k, v]) => [f(k), v]));
        uas.push([day, sanitizeUa(e[0]), e[1], sub(e[2], MAX_KINDS_PER_SOURCE, clean), sub(e[3], MAX_TAGS_PER_UA, sanitizeTag)]);
      }
    }
    const why = [];
    for (const [day, list] of Object.entries(batch.why ?? {})) {
      if (!isDay(day) || day < addDays(today, -WHY_KEEP_DAYS) || day > tomorrow || !Array.isArray(list)) continue;
      for (const e of list.slice(0, WHY_PER_DAY)) {
        if (!Array.isArray(e) || typeof e[0] !== "string" || typeof e[1] !== "string" || typeof e[2] !== "string" || !Number.isSafeInteger(e[3]) || e[3] <= 0) continue;
        const k = Object.fromEntries(Object.entries(e[4] && typeof e[4] === "object" ? e[4] : {}).slice(0, MAX_KINDS_PER_SOURCE)
          .filter(([, v]) => Number.isSafeInteger(v) && v > 0).map(([kk, v]) => [clean(kk), v]));
        why.push([day, clean(e[0]), /^[a-z-]{1,20}$/.test(e[1]) ? e[1] : "other", e[2] === "-" ? "-" : sanitizeOrigin(e[2]), e[3], k]);
      }
    }
    const hasApp = hours.some((h) => Object.keys(h.x ?? {}).some((k) => String(k).split("|")[1]?.startsWith("app ")));
    this.db.tx(() => {
      for (const [day, label, reason, origin, n, k] of why) {
        const row = this.db.all("SELECT k FROM stats_why WHERE day = ? AND label = ? AND reason = ? AND origin = ?", day, label, reason, origin)[0];
        if (!row && Number(this.db.all("SELECT COUNT(*) AS c FROM stats_why WHERE day = ?", day)[0].c) >= WHY_PER_DAY) continue;
        const kk = row ? parseObj(row.k) : {};
        for (const [kind, v] of Object.entries(k)) if (kind in kk || Object.keys(kk).length < MAX_KINDS_PER_SOURCE) bump(kk, kind, v);
        this.db.run(`INSERT INTO stats_why (day, label, reason, origin, n, k) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (day, label, reason, origin) DO UPDATE SET n = n + excluded.n, k = excluded.k`, day, label, reason, origin, n, JSON.stringify(kk));
      }
      for (const [day, ua, n, k, t] of uas) {
        const row = this.db.all("SELECT k, t FROM stats_ua WHERE day = ? AND ua = ?", day, ua)[0];
        if (!row && Number(this.db.all("SELECT COUNT(*) AS c FROM stats_ua WHERE day = ?", day)[0].c) >= UA_PER_DAY) continue;
        const kk = row ? parseObj(row.k) : {}, tt = row ? parseObj(row.t) : {};
        for (const [kind, v] of Object.entries(k)) if (kind in kk || Object.keys(kk).length < MAX_KINDS_PER_SOURCE) bump(kk, kind, v);
        for (const [tag, v] of Object.entries(t)) if (tag in tt || Object.keys(tt).length < MAX_TAGS_PER_UA) bump(tt, tag, v);
        this.db.run(`INSERT INTO stats_ua (day, ua, n, k, t) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (day, ua) DO UPDATE SET n = n + excluded.n, k = excluded.k, t = excluded.t`, day, ua, n, JSON.stringify(kk), JSON.stringify(tt));
      }
      for (const h of hours) {
        const row = this.db.all("SELECT x, cc FROM stats_hours WHERE day = ? AND hour = ?", h.day, h.hour)[0];
        const x = row ? parseObj(row.x) : {};
        const cc = row ? parseObj(row.cc) : {};
        let keys = Object.keys(x).length;
        for (const [k, n] of Object.entries(h.x ?? {})) {
          if (!Number.isSafeInteger(n) || n <= 0) continue;
          const kk = k in x || keys < MAX_KEYS_PER_HOUR || String(k).split("|")[1]?.startsWith("app ") ? String(k).slice(0, 4 * MAX_LABEL) : "-|other|other|-";
          if (!(kk in x)) keys++;
          bump(x, kk, n);
        }
        for (const [k, n] of Object.entries(h.cc ?? {})) if (Number.isSafeInteger(n) && n > 0) bump(cc, /^[A-Z]{2}$/.test(k) ? k : "XX", n);
        this.db.run(`INSERT INTO stats_hours (day, hour, x, cc) VALUES (?, ?, ?, ?)
          ON CONFLICT (day, hour) DO UPDATE SET x = excluded.x, cc = excluded.cc`, h.day, h.hour, JSON.stringify(x), JSON.stringify(cc));
      }
      for (const s of seen) this.db.run("INSERT OR IGNORE INTO stats_seen (day, kind, h, label) VALUES (?, ?, ?, ?)", ...s);
      for (const [day, h, label, n, k] of src) {
        const row = this.db.all("SELECT k FROM stats_src WHERE day = ? AND h = ?", day, h)[0];
        const kk = row ? parseObj(row.k) : {};
        for (const [kind, v] of Object.entries(k)) if (kind in kk || Object.keys(kk).length < MAX_KINDS_PER_SOURCE) bump(kk, kind, v);
        this.db.run(`INSERT INTO stats_src (day, h, label, n, k) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (day, h) DO UPDATE SET n = n + excluded.n, k = excluded.k`, day, h, label, n, JSON.stringify(kk));
      }
    });
    if (now - this.lastPurge >= 3_600_000) this.purge(now);
    return { hours: hours.length, ids: seen.length, sources: src.length, apps: hasApp ? { day: today, apps: this.appTotals(today) } : null };
  }

  /**
   * §50 {id: n} of `day`: requests served under the labels `app <id>` (REST / SSE / socket opens; not socket frames, not the
   * requests refused as over quota or blocked). The Worker's quota check reads this from the answer of an ingest.
   */
  appTotals(day) {
    const out = {};
    for (const r of this.db.all("SELECT x FROM stats_hours WHERE day = ?", day)) {
      for (const [k, n] of Object.entries(parseObj(r.x))) {
        const [, client, kind, status] = k.split("|");
        if (!client?.startsWith("app ") || status === "overquota" || status === "blocked" || status === "wouldblock") continue;
        if (kind?.startsWith("ws.") && kind !== "ws.open") continue;
        bump(out, client.slice(4), n);
      }
    }
    return out;
  }

  /** Distinct counts of `day` from its hashes: {rooms: {pairs, groups}, devices, devicesByClient: {client: n}}. */
  distinctLive(day) {
    const rooms = { pairs: 0, groups: 0 };
    for (const r of this.db.all("SELECT label, COUNT(*) AS n FROM stats_seen WHERE day = ? AND kind = 'r' GROUP BY label", day)) {
      if (r.label in rooms) rooms[r.label] = Number(r.n);
    }
    const devices = Number(this.db.all("SELECT COUNT(DISTINCT h) AS n FROM stats_seen WHERE day = ? AND kind = 'd'", day)[0]?.n ?? 0);
    const devicesByClient = {};
    for (const r of this.db.all("SELECT label, COUNT(*) AS n FROM stats_seen WHERE day = ? AND kind = 'd' GROUP BY label", day)) {
      devicesByClient[r.label] = Number(r.n);
    }
    return { rooms, devices, devicesByClient };
  }
  distinctOf(day) {
    const frozen = this.db.all("SELECT distinct_json FROM stats_days WHERE day = ?", day)[0];
    if (frozen) {
      const { sources, ...d } = parseObj(frozen.distinct_json);
      return { ...d, final: true };
    }
    return { ...this.distinctLive(day), final: false };
  }

  /**
   * v0.30.3 per-source volume of `day` → {count, total, median, p90, max, hist: {"1-9", "10-99", "100-999",
   * "1k-9.9k", "10k+"}, top: [{h, client, n, kinds: {kind: n} (its 3 biggest)}]} — `h` = first 8 hex digits of the
   * day's salted hash (only while the salt exists; unlinkable to any other day). null when nothing was counted.
   */
  sourcesLive(day) {
    const ns = this.db.all("SELECT n FROM stats_src WHERE day = ? ORDER BY n", day).map((r) => Number(r.n));
    if (!ns.length) return null;
    const at = (q) => ns[Math.min(ns.length - 1, Math.floor(q * ns.length))];
    const hist = { "1-9": 0, "10-99": 0, "100-999": 0, "1k-9.9k": 0, "10k+": 0 };
    for (const n of ns) hist[n < 10 ? "1-9" : n < 100 ? "10-99" : n < 1000 ? "100-999" : n < 10_000 ? "1k-9.9k" : "10k+"]++;
    const median = ns.length % 2 ? ns[(ns.length - 1) / 2] : (ns[ns.length / 2 - 1] + ns[ns.length / 2]) / 2;
    const top = this.db.all("SELECT h, label, n, k FROM stats_src WHERE day = ? ORDER BY n DESC, h LIMIT ?", day, SOURCES_TOP).map((r) => ({
      h: String(r.h).slice(0, 8), client: r.label, n: Number(r.n),
      kinds: Object.fromEntries(Object.entries(parseObj(r.k)).sort((a, b) => b[1] - a[1]).slice(0, 3)),
    }));
    return { count: ns.length, total: ns.reduce((a, b) => a + b, 0), median, p90: at(0.9), max: ns[ns.length - 1], hist, top };
  }
  sourcesOf(day) {
    const frozen = this.db.all("SELECT distinct_json FROM stats_days WHERE day = ?", day)[0];
    if (frozen) return parseObj(frozen.distinct_json).sources ?? null;
    return this.sourcesLive(day);
  }

  /** v0.36.1 the day's sample of unknown clients: [{ua, n, kinds: {kind: n}, tags: {tag: n}}] by n (empty when none). */
  unknownOf(day) {
    return this.db.all("SELECT ua, n, k, t FROM stats_ua WHERE day = ? ORDER BY n DESC, ua LIMIT ?", day, UA_PER_DAY).map((r) => ({
      ua: r.ua, n: Number(r.n),
      kinds: Object.fromEntries(Object.entries(parseObj(r.k)).sort((a, b) => b[1] - a[1])), tags: parseObj(r.t),
    }));
  }

  /** v0.36.2 the day's why-blocked sample: [{label, reason, origin, n, kinds}] by n (empty when none). */
  blockedWhyOf(day) {
    return this.db.all("SELECT label, reason, origin, n, k FROM stats_why WHERE day = ? ORDER BY n DESC, label, reason, origin LIMIT ?", day, WHY_PER_DAY).map((r) => ({
      label: r.label, reason: r.reason, origin: r.origin, n: Number(r.n),
      kinds: Object.fromEntries(Object.entries(parseObj(r.k)).sort((a, b) => b[1] - a[1])),
    }));
  }

  /**
   * Day D's hashes and salt are deleted once today ≥ D + SALT_KEEP_DAYS (its distinct counts are kept in stats_days);
   * everything older than KEEP_DAYS goes. Returns the days purged.
   */
  purge(now = this.now()) {
    this.lastPurge = now;
    const today = dayOf(now);
    const cut = addDays(today, -(SALT_KEEP_DAYS - 1));   // days before this lose their hashes
    const days = new Set([
      ...this.db.all("SELECT day FROM stats_salts WHERE day < ?", cut).map((r) => r.day),
      ...this.db.all("SELECT DISTINCT day FROM stats_seen WHERE day < ?", cut).map((r) => r.day),
      ...this.db.all("SELECT DISTINCT day FROM stats_src WHERE day < ?", cut).map((r) => r.day),
    ]);
    const done = [];
    for (const day of [...days].sort()) {
      this.db.tx(() => {
        const live = this.distinctLive(day);
        const src = this.sourcesLive(day);
        // the summary stays, the hashes go (even their first 8 digits: nothing left to link them to)
        if (src) live.sources = { ...src, top: src.top.map(({ h, ...e }) => e) };
        this.db.run("INSERT OR IGNORE INTO stats_days (day, distinct_json) VALUES (?, ?)", day, JSON.stringify(live));
        this.db.run("DELETE FROM stats_seen WHERE day = ?", day);
        this.db.run("DELETE FROM stats_src WHERE day = ?", day);
        this.db.run("DELETE FROM stats_salts WHERE day = ?", day);
      });
      this.keys.delete(day);
      done.push(day);
    }
    const old = addDays(today, -KEEP_DAYS);
    this.db.run("DELETE FROM stats_hours WHERE day < ?", old);
    this.db.run("DELETE FROM stats_days WHERE day < ?", old);
    this.db.run("DELETE FROM stats_ua WHERE day < ?", addDays(today, -UA_KEEP_DAYS));
    this.db.run("DELETE FROM stats_why WHERE day < ?", addDays(today, -WHY_KEEP_DAYS));
    return done;
  }
  /** Whether anything still waits for a purge (the Durable Object keeps an alarm while it does). */
  pending() {
    return this.db.all("SELECT COUNT(*) AS n FROM stats_salts")[0].n > 0 || this.db.all("SELECT COUNT(*) AS n FROM stats_hours")[0].n > 0;
  }

  /** One day: hourly counters and distinct counts. */
  day(day) {
    const hours = {};
    for (const r of this.db.all("SELECT hour, x, cc FROM stats_hours WHERE day = ? ORDER BY hour", day)) {
      hours[r.hour] = { x: parseObj(r.x), cc: parseObj(r.cc) };
    }
    return { v: 1, tz: TZ, day, hours, distinct: this.distinctOf(day), sources: this.sourcesOf(day), unknown: this.unknownOf(day), blockedWhy: this.blockedWhyOf(day) };
  }

  /** The last `n` days up to `until` (inclusive): per day the counters summed over its hours + distinct counts. */
  days(n, until = dayOf(this.now())) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = addDays(until, -i);
      const x = {}, cc = {};
      let hoursWithData = 0;
      for (const r of this.db.all("SELECT x, cc FROM stats_hours WHERE day = ?", day)) {
        hoursWithData++;
        for (const [k, v] of Object.entries(parseObj(r.x))) bump(x, k, v);
        for (const [k, v] of Object.entries(parseObj(r.cc))) bump(cc, k, v);
      }
      out.push({ day, hours: hoursWithData, x, cc, distinct: this.distinctOf(day), sources: this.sourcesOf(day), unknown: this.unknownOf(day), blockedWhy: this.blockedWhyOf(day) });
    }
    return { v: 1, tz: TZ, until, days: out };
  }

  /** GET /_relay/stats?day=YYYY-MM-DD | ?days=N[&until=YYYY-MM-DD] → {status, body}. */
  query(params, now = this.now()) {
    const today = dayOf(now);
    if (params.has("day")) {
      const day = params.get("day");
      if (!isDay(day)) return { status: 400, body: { error: "day must be YYYY-MM-DD" } };
      return { status: 200, body: this.day(day) };
    }
    const n = Number(params.get("days") ?? 7);
    const until = params.get("until") ?? today;
    if (!Number.isInteger(n) || n < 1 || n > KEEP_DAYS || !isDay(until)) return { status: 400, body: { error: `days must be 1…${KEEP_DAYS}` } };
    return { status: 200, body: this.days(n, until) };
  }
}
