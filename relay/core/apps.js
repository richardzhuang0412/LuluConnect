// 获批的第三方 App (docs/upgrade-compat.md §50, docs/relay-access.md): a modified or third-party app that the owner approved
// names itself with an app key and may use the hosted relay even when BLOCK_UNOFFICIAL_CLIENTS = "1".
//
// THE KEY travels in the header `X-LuluPet-App-Key: <key>`; where a header cannot be set (a browser's WebSocket / EventSource) as the
// query parameter `?k=<key>` (like the client tag `?c=`). The Worker strips both before the request reaches a Durable Object and never
// records the key anywhere (not in the statistics, not in a log): only the label `app <id>` is counted.
//
// THE LIST is the Wrangler secret APPROVED_APPS, JSON:
//   [{"id":"lulu-fork","name":"Lulu","keyHash":"<sha256 hex of the key>","dailyLimit":20000,"minBeatS":55,"revoked":false}]
// Only hashes are stored. A revoked / unknown key is treated exactly like no key. `minBeatS` is informational (the heartbeat floor the
// app agreed to; shown in the daily report), it is not enforced.
//
// THE DAILY QUOTA counts requests under the label `app <id>` (REST, SSE, socket opens; not socket frames). A per-isolate counter alone
// cannot cap a day, so the Worker piggybacks on the statistics flush it already does: the RelayStats object answers an ingest that
// contained an `app …` label with today's totals per app, and an isolate checks (total at its last sync + what it counted since).
// SLACK: an isolate learns the total at its first app request of the day (an immediate flush) and then at least every STATS flush (60 s),
// so the cap can be overshot by about (number of isolates serving the app) x (that app's requests per isolate in ~60 s). It is a
// cost guard, not a meter. Without the statistics binding the counter is per isolate only.

export const APP_HEADER = "x-lulupet-app-key";
export const APP_PARAM = "k";
export const APP_LABEL_PREFIX = "app ";
export const OVER_QUOTA_STATUS = "overquota";
export const DEFAULT_DAILY_LIMIT = 20_000;
export const DEFAULT_MIN_BEAT_S = 55;
const MAX_KEY_LEN = 128;
const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const appLabel = (id) => `${APP_LABEL_PREFIX}${id}`;
export const isAppLabel = (label) => String(label ?? "").startsWith(APP_LABEL_PREFIX);

export async function sha256Hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Validates the JSON list → [{id, name, keyHash, dailyLimit, minBeatS, revoked}] (bad entries dropped). */
export function normalizeApps(raw) {
  let list;
  try { list = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const id = String(e.id ?? "").toLowerCase();
    const keyHash = String(e.keyHash ?? "").toLowerCase();
    if (!ID.test(id) || !/^[0-9a-f]{64}$/.test(keyHash)) continue;
    const lim = Number(e.dailyLimit);
    const beat = Number(e.minBeatS);
    out.push({
      id, name: String(e.name ?? id).slice(0, 80), keyHash,
      dailyLimit: Number.isSafeInteger(lim) && lim > 0 ? lim : DEFAULT_DAILY_LIMIT,
      minBeatS: Number.isFinite(beat) && beat > 0 ? beat : DEFAULT_MIN_BEAT_S,
      revoked: e.revoked === true,
    });
  }
  return out;
}

let cache = { raw: null, byHash: new Map() };
/** Map keyHash → entry of the active (not revoked) apps in env.APPROVED_APPS; re-parsed only when the secret changes. */
export function activeApps(env) {
  const raw = env?.APPROVED_APPS;
  if (typeof raw !== "string" || !raw) return new Map();
  if (cache.raw !== raw) cache = { raw, byHash: new Map(normalizeApps(raw).filter((a) => !a.revoked).map((a) => [a.keyHash, a])) };
  return cache.byHash;
}

/** The key a request carries: header first, else ?k=. null when none (or absurdly long). */
export function appKeyOf(headers, url) {
  const k = headers?.get?.(APP_HEADER) ?? url?.searchParams?.get(APP_PARAM) ?? null;
  return typeof k === "string" && k.length > 0 && k.length <= MAX_KEY_LEN ? k : null;
}

/** → the approved entry of the request's key, or null (no key, unknown key, revoked key). */
export async function approvedApp(headers, url, env) {
  const apps = activeApps(env);
  if (!apps.size) return null;
  const key = appKeyOf(headers, url);
  if (!key) return null;
  return apps.get(await sha256Hex(key)) ?? null;
}

/** `search` ("?a=1&k=x&b=2") without the k parameter; the other parameters stay byte for byte. */
export function stripKeyParam(search) {
  if (!search || search === "?") return search ?? "";
  // a pair is the key's whatever its name is spelled ("k", "%6B", "%6b", "k+"-free): compare the DECODED name, as searchParams.get does
  const name = (p) => { const n = p.split("=")[0].replace(/\+/g, " "); try { return decodeURIComponent(n); } catch { return n; } };
  const kept = search.slice(1).split("&").filter((p) => name(p) !== APP_PARAM);
  return kept.length ? `?${kept.join("&")}` : "";
}

/** The 429 body of an app over its daily quota. */
export function overQuotaBody(app) {
  return {
    error: "app quota exceeded", app: app.id, dailyLimit: app.dailyLimit,
    message: `今天「${app.name}」的中转请求额度（${app.dailyLimit}）用完了，北京时间 0 点重置 / Daily hosted-relay quota (${app.dailyLimit}) used up; resets at 00:00 Asia/Shanghai.`,
  };
}

/** Seconds until the next Asia/Shanghai midnight (Retry-After of an over-quota 429). */
export function secondsToReset(now = Date.now()) {
  const off = 8 * 3_600_000, day = 86_400_000;
  const local = now + off;
  return Math.max(1, Math.ceil((local - (local % day) + day - local) / 1000));
}

/** One isolate's view of the day's per-app counts (see the SLACK note on top). */
export class AppQuota {
  // totals = the server's count at the last sync; local = counted here since the last flush started; flying = in a flush whose answer has not come back
  constructor() { this.day = null; this.totals = {}; this.local = {}; this.flying = {}; this.synced = false; this.askedAt = 0; }
  roll(day) { if (this.day !== day) { this.day = day; this.totals = {}; this.local = {}; this.flying = {}; this.synced = false; this.askedAt = 0; } }
  used(id, day) { this.roll(day); return (this.totals[id] ?? 0) + (this.local[id] ?? 0) + (this.flying[id] ?? 0); }
  /** Whether `app` has used up its quota (a request that would exceed it is refused). */
  over(app, day) { return this.used(app.id, day) >= app.dailyLimit; }
  note(id, day) { this.roll(day); this.local[id] = (this.local[id] ?? 0) + 1; }
  /** True until the server's totals of `day` arrived once: the isolate asks for them at once (retrying at most every 60 s, like a normal flush). */
  needsSync(day, now = Date.now()) {
    this.roll(day);
    if (this.synced || now - this.askedAt < 60_000) return false;
    this.askedAt = now;
    return true;
  }
  /** A flush starts: what was counted so far is in it (moved from `local` to `flying`). Hand the result to settle(). */
  snapshot(day) {
    this.roll(day);
    const snap = { day, n: this.local };
    for (const [id, n] of Object.entries(snap.n)) this.flying[id] = (this.flying[id] ?? 0) + n;
    this.local = {};
    return snap;
  }
  /** The flush is over: `totals` = the RelayStats object's answer ({id: n} of the day, this flush included) or null when it failed. */
  settle(snap, totals) {
    if (snap.day !== this.day) return;
    for (const [id, n] of Object.entries(snap.n)) {
      this.flying[id] = Math.max(0, (this.flying[id] ?? 0) - n);
      if (!totals) this.local[id] = (this.local[id] ?? 0) + n;   // lost: keep it in this isolate's own count
    }
    if (!totals || typeof totals !== "object") return;
    this.totals = Object.fromEntries(Object.entries(totals).filter(([, n]) => Number.isSafeInteger(n) && n >= 0));
    this.synced = true;
  }
}
