// 「意见反馈」 inbox of the relay (docs/upgrade-compat.md §38, relay/README.md "Feedback"). Lives next to the statistics
// (same SQLite: the Node server's database, or the RelayStats Durable Object's), uses the same daily salt.
//
//   POST /_relay/feedback   {"v":1, "category":"bug"|"idea"|"praise"|"other", "text":"…" (1–2000 chars after trim),
//                            "contact":"…"|null (≤ 100), "app":{"platform":"mac"|…, "version":"x.y.z"}, "lang":"zh"}
//       201 {"ok":true} · 400 {"error":"bad request"} · 413 (body > 8 KB) · 429 {"error":"too many"} + Retry-After
//   GET  /_relay/feedback?since=<ts>&limit=N    (bearer STATS_TOKEN, else 404)  → {"v":1, "items":[…]} oldest first
//   DELETE /_relay/feedback/<id>                (bearer STATS_TOKEN, else 404)  → {"ok":true, "deleted":0|1}
//
// Replies (§51): the body may carry "reply": base64url SHA-256 of a random secret the sender's device made and keeps.
// Only that hash is stored; it identifies one item and nothing else (no pair, device or push id). Such a POST answers
// {"ok":true,"reply":true}.
//
//   POST /_relay/feedback/thread     {"v":1,"secrets":["…", …≤10]}  → {"v":1,"threads":[{"messages":[{from,ts,text}]}]}
//       in the order asked; an unknown secret answers like a thread without messages. ≤ 60 per sender per hour.
//   POST /_relay/feedback/followup   {"v":1,"secret":"…","text":"…"} → 201 {"ok":true} · 410 {"error":"gone"} · 429
//       same text limit, and the same hourly / daily limits as a new feedback.
//   POST /_relay/feedback/<id>/reply {"v":1,"text":"…"}  (bearer STATS_TOKEN, else 404) → 201 {"ok":true,"ts":…}
//       · 404 no such item · 409 the sender cannot be replied to · 429 the thread is full
//   GET  /_relay/feedback/<id>       (bearer)  → {"v":1,"item":{…}}
//   The bearer GET list adds canReply / replies / followups per item, and a top-level "followups" (newer than
//   followupsSince, default since) so that a follow-up to an old item is not missed.
//
// Stored per item: id, ts, category, text, contact, platform, version, country (cf.country); when repliable, the hash;
// per thread message: item id, ts, who (author / user), text. Never the IP address or the User-Agent, and never a
// secret. Rate limits: ≤ 5 per sender per clock hour, where the sender is HMAC(daily salt, SHA-256(IP)) kept only
// for the current and previous hour; ≤ 500 per Asia/Shanghai day in total. Items are deleted after 180 days, their
// hash and messages with them.

import { dayOf, TZ_OFFSET_MS } from "./stats.js";

export const FEEDBACK_PATH = "/_relay/feedback";
export const FEEDBACK_LIMITS = Object.freeze({
  maxBody: 8192, maxText: 2000, maxContact: 100, perSenderPerHour: 5, perDay: 500, keepDays: 180, maxList: 500,
  maxSecrets: 10, checksPerSenderPerHour: 60, maxAuthorPerThread: 20, maxUserPerThread: 20,
});
export const CATEGORIES = ["bug", "idea", "praise", "other"];
export const PLATFORMS = ["mac", "windows", "linux", "web", "android", "ios"];

export const FEEDBACK_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, category TEXT NOT NULL, text TEXT NOT NULL,
     contact TEXT, platform TEXT NOT NULL, version TEXT NOT NULL, country TEXT)`,
  `CREATE INDEX IF NOT EXISTS feedback_by_ts ON feedback (ts)`,
  // senders of the current and the previous clock hour (HMAC of the day's salt; nothing else)
  `CREATE TABLE IF NOT EXISTS feedback_rate (hour INTEGER NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL,
     PRIMARY KEY (hour, k)) WITHOUT ROWID`,
  // §51 (new tables, so the existing `feedback` table needs no ALTER)
  `CREATE TABLE IF NOT EXISTS feedback_reply (item TEXT PRIMARY KEY, hash TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS feedback_reply_by_hash ON feedback_reply (hash)`,
  `CREATE TABLE IF NOT EXISTS feedback_msgs (seq INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL, ts INTEGER NOT NULL,
     who TEXT NOT NULL, text TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS feedback_msgs_by_item ON feedback_msgs (item)`,
  `CREATE INDEX IF NOT EXISTS feedback_msgs_by_who_ts ON feedback_msgs (who, ts)`,   // the daily count
];

/** A secret, and the hash of one: 32 bytes in base64url without padding. */
const B64_32 = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[0-9a-f]{16}$/;

/** What the relay stores for a secret: base64url SHA-256 of the secret string. */
export async function replyHash(secret) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A message text: the same rules as a feedback's → the text to store, or null. */
function messageText(t) {
  if (typeof t !== "string") return null;
  const text = tidy(t);
  return text && chars(text) <= FEEDBACK_LIMITS.maxText ? text : null;
}

// Control characters other than tab / newline are dropped; CRLF becomes LF.
const tidy = (s) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
const chars = (s) => [...s].length;

/** A POSTed body (parsed JSON) → the item to store, or null when it is not a valid feedback. */
export function validateFeedback(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || v.v !== 1) return null;
  if (!CATEGORIES.includes(v.category)) return null;
  if (typeof v.text !== "string") return null;
  const text = tidy(v.text);
  if (!text || chars(text) > FEEDBACK_LIMITS.maxText) return null;
  let contact = null;
  if (v.contact !== undefined && v.contact !== null) {
    if (typeof v.contact !== "string") return null;
    contact = tidy(v.contact).replace(/\n/g, " ") || null;
    if (contact && chars(contact) > FEEDBACK_LIMITS.maxContact) return null;
  }
  const app = v.app;
  if (!app || typeof app !== "object" || !PLATFORMS.includes(app.platform)) return null;
  if (typeof app.version !== "string" || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(app.version)) return null;
  if (v.lang !== undefined && (typeof v.lang !== "string" || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(v.lang))) return null;
  if (v.reply !== undefined && v.reply !== null && !(typeof v.reply === "string" && B64_32.test(v.reply))) return null;
  return { category: v.category, text, contact, platform: app.platform, version: app.version, ...(v.reply ? { reply: v.reply } : {}) };
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

/** The answer of a POST: {status, body, headers}. */
const answer = (status, body, headers = {}) => ({ status, body, headers });
export const BAD = () => answer(400, { error: "bad request" });
export const TOO_BIG = () => answer(413, { error: "too large" });

export class FeedbackStore {
  /** @param keyOf  (day) → HMAC CryptoKey of that day's salt (StatsStore.keyOf) */
  constructor(adapter, { now = () => Date.now(), keyOf }) {
    this.db = adapter;
    this.now = now;
    this.keyOf = keyOf;
    for (const s of FEEDBACK_SCHEMA) this.db.run(s);
  }

  /** The body of a public POST → {v: parsed} or {refused: answer}. */
  parse(bodyText) {
    if (typeof bodyText !== "string") return { refused: BAD() };
    if (new TextEncoder().encode(bodyText).length > FEEDBACK_LIMITS.maxBody) return { refused: TOO_BIG() };
    let v;
    try { v = JSON.parse(bodyText); } catch { return { refused: BAD() }; }
    return v && typeof v === "object" && !Array.isArray(v) ? { v } : { refused: BAD() };
  }

  /** The rate key of a sender in this clock hour (`kind` keeps sending and checking apart); null when unknown. */
  async rateKey(kind, sender, now) {
    if (!sender) return null;
    const hour = Math.floor(now / 3_600_000);
    const key = await this.keyOf(dayOf(now));
    return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${kind}:${hour}:${sender}`))).slice(0, 16);
  }

  /** Counts one more for `k` this hour → null, or the 429 when it already had `limit`. (Inside a transaction.) */
  take(k, limit, now) {
    const hour = Math.floor(now / 3_600_000);
    this.db.run("DELETE FROM feedback_rate WHERE hour < ?", hour - 1);
    if (!k) return null;
    const n = Number(this.db.all("SELECT n FROM feedback_rate WHERE hour = ? AND k = ?", hour, k)[0]?.n ?? 0);
    if (n >= limit) return answer(429, { error: "too many" }, { "Retry-After": String(Math.ceil(((hour + 1) * 3_600_000 - now) / 1000)) });
    this.db.run(`INSERT INTO feedback_rate (hour, k, n) VALUES (?, ?, 1)
      ON CONFLICT (hour, k) DO UPDATE SET n = n + 1`, hour, k);
    return null;
  }

  /** The relay-wide daily cap (new feedback and follow-ups together) → null or the 429. */
  dayFull(now) {
    const dayStart = Date.parse(`${dayOf(now)}T00:00:00Z`) - TZ_OFFSET_MS;
    const count = (q) => Number(this.db.all(q, dayStart)[0].n);
    const today = count("SELECT COUNT(*) AS n FROM feedback WHERE ts >= ?")
      + count("SELECT COUNT(*) AS n FROM feedback_msgs WHERE who = 'user' AND ts >= ?");
    return today >= FEEDBACK_LIMITS.perDay
      ? answer(429, { error: "too many" }, { "Retry-After": String(Math.ceil((dayStart + 86_400_000 - now) / 1000)) }) : null;
  }

  /**
   * A POST body (text) from a sender (`sender` = prehash of its IP address, core/stats.js prehash("ip", ip); null when
   * unknown) → {status, body, headers}.
   */
  async submit(bodyText, { sender = null, country = null, now = this.now() } = {}) {
    const { v, refused } = this.parse(bodyText);
    if (refused) return refused;
    const item = validateFeedback(v);
    if (!item) return BAD();
    const k = await this.rateKey("feedback", sender, now);
    return this.db.tx(() => {
      // the sender's own limit first (a repeat counts too): whoever is over it costs no count of the day
      const over = this.take(k, FEEDBACK_LIMITS.perSenderPerHour, now);
      if (over) return over;
      // one hash, one item. A retry after a lost answer (same words) stores nothing new, only a contact it now carries;
      // a client makes a new secret for other words, so those are refused
      const was = item.reply ? this.itemOf(item.reply) : null;
      if (was) {
        const same = this.db.all("SELECT id FROM feedback WHERE id = ? AND category = ? AND text = ?", was, item.category, item.text).length;
        if (!same) return BAD();
        if (item.contact) this.db.run("UPDATE feedback SET contact = ? WHERE id = ?", item.contact, was);
        return answer(201, { ok: true, reply: true });
      }
      const full = this.dayFull(now);
      if (full) return full;
      const id = hex(crypto.getRandomValues(new Uint8Array(8)));
      this.db.run(`INSERT INTO feedback (id, ts, category, text, contact, platform, version, country)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, now, item.category, item.text, item.contact, item.platform, item.version,
        country && /^[A-Z]{2}$/.test(country) ? country : null);
      if (item.reply) this.db.run("INSERT INTO feedback_reply (item, hash) VALUES (?, ?)", id, item.reply);
      return answer(201, item.reply ? { ok: true, reply: true } : { ok: true });
    });
  }

  /** The item a secret opens (only one that still exists), or null. */
  itemOf(hash) {
    return this.db.all(`SELECT r.item AS id FROM feedback_reply r JOIN feedback f ON f.id = r.item WHERE r.hash = ?`, hash)[0]?.id ?? null;
  }

  messagesOf(id) {
    return this.db.all("SELECT ts, who, text FROM feedback_msgs WHERE item = ? ORDER BY seq", id)
      .map((r) => ({ from: r.who, ts: Number(r.ts), text: r.text }));
  }

  /** POST /thread: the messages behind each secret. The secrets travel in the body only and are never stored or logged. */
  async thread(bodyText, { sender = null, now = this.now() } = {}) {
    const { v, refused } = this.parse(bodyText);
    if (refused) return refused;
    const secrets = v.secrets;
    if (v.v !== 1 || !Array.isArray(secrets) || secrets.length < 1 || secrets.length > FEEDBACK_LIMITS.maxSecrets
      || !secrets.every((s) => typeof s === "string" && B64_32.test(s))) return BAD();
    const hashes = await Promise.all(secrets.map(replyHash));
    const k = await this.rateKey("thread", sender, now);
    return this.db.tx(() => {
      const full = this.take(k, FEEDBACK_LIMITS.checksPerSenderPerHour, now);
      if (full) return full;
      const threads = hashes.map((h) => { const id = this.itemOf(h); return { messages: id ? this.messagesOf(id) : [] }; });
      return answer(200, { v: 1, threads });
    });
  }

  addMessage(id, who, text, now) {
    this.db.run("INSERT INTO feedback_msgs (item, ts, who, text) VALUES (?, ?, ?, ?)", id, now, who, text);
  }

  countMessages(id, who) {
    return Number(this.db.all("SELECT COUNT(*) AS n FROM feedback_msgs WHERE item = ? AND who = ?", id, who)[0].n);
  }

  /** POST /followup: the sender writes again in their own thread. */
  async followup(bodyText, { sender = null, now = this.now() } = {}) {
    const { v, refused } = this.parse(bodyText);
    if (refused) return refused;
    const text = messageText(v.text);
    if (v.v !== 1 || text === null || typeof v.secret !== "string" || !B64_32.test(v.secret)) return BAD();
    const hash = await replyHash(v.secret);
    const k = await this.rateKey("feedback", sender, now);   // the same bucket as a new feedback
    return this.db.tx(() => {
      const full = this.take(k, FEEDBACK_LIMITS.perSenderPerHour, now) ?? this.dayFull(now);
      if (full) return full;
      const id = this.itemOf(hash);
      if (!id) return answer(410, { error: "gone" });
      if (this.countMessages(id, "user") >= FEEDBACK_LIMITS.maxUserPerThread) return answer(429, { error: "thread full" });
      this.addMessage(id, "user", text, now);
      return answer(201, { ok: true });
    });
  }

  /** POST /<id>/reply (the author; the caller has checked the token). */
  reply(id, bodyText, { now = this.now() } = {}) {
    if (!ID.test(String(id))) return BAD();
    const { v, refused } = this.parse(bodyText);
    if (refused) return refused;
    const text = messageText(v.text);
    if (v.v !== 1 || text === null) return BAD();
    return this.db.tx(() => {
      if (!this.db.all("SELECT id FROM feedback WHERE id = ?", id).length) return answer(404, { error: "no such item" });
      if (!this.db.all("SELECT item FROM feedback_reply WHERE item = ?", id).length) return answer(409, { error: "cannot be replied to" });
      if (this.countMessages(id, "author") >= FEEDBACK_LIMITS.maxAuthorPerThread) return answer(429, { error: "thread full" });
      this.addMessage(id, "author", text, now);
      return answer(201, { ok: true, ts: now });
    });
  }

  /** One stored row → what the author's GET returns. */
  describe(r) {
    const msgs = this.messagesOf(r.id);
    const of = (who) => msgs.filter((m) => m.from === who).map(({ ts, text }) => ({ ts, text }));
    return {
      ...r, ts: Number(r.ts),
      canReply: this.db.all("SELECT item FROM feedback_reply WHERE item = ?", r.id).length > 0,
      replies: of("author"), followups: of("user"),
    };
  }

  /** GET ?since=<ts, exclusive>&limit=N[&followupsSince=<ts>] → {status, body}. */
  list(params) {
    const since = Number(params.get("since") ?? 0);
    const limit = Number(params.get("limit") ?? 100);
    const fsince = Number(params.get("followupsSince") ?? since);
    if (!Number.isFinite(since) || !Number.isFinite(fsince) || !Number.isInteger(limit) || limit < 1 || limit > FEEDBACK_LIMITS.maxList) return { status: 400, body: { error: "bad request" } };
    const items = this.db.all(`SELECT id, ts, category, text, contact, platform, version, country FROM feedback
      WHERE ts > ? ORDER BY ts, id LIMIT ?`, since, limit).map((r) => this.describe(r));
    // oldest first, the same cap: the caller moves followupsSince on
    const followups = this.db.all(`SELECT m.item AS id, m.ts AS ts, m.text AS text, f.ts AS itemTs, f.category AS category,
        f.text AS itemText, f.platform AS platform, f.version AS version
      FROM feedback_msgs m JOIN feedback f ON f.id = m.item
      WHERE m.who = 'user' AND m.ts > ? ORDER BY m.ts, m.seq LIMIT ?`, fsince, FEEDBACK_LIMITS.maxList)
      .map((r) => ({ ...r, ts: Number(r.ts), itemTs: Number(r.itemTs) }));
    return { status: 200, body: { v: 1, items, followups } };
  }

  /** GET /<id> → {status, body}. */
  get(id) {
    if (!ID.test(String(id))) return { status: 400, body: { error: "bad request" } };
    const r = this.db.all("SELECT id, ts, category, text, contact, platform, version, country FROM feedback WHERE id = ?", id)[0];
    return r ? { status: 200, body: { v: 1, item: this.describe(r) } } : { status: 404, body: { error: "no such item" } };
  }

  /** DELETE <id> → {status, body}. */
  remove(id) {
    if (!ID.test(String(id))) return { status: 400, body: { error: "bad request" } };
    const had = this.db.all("SELECT COUNT(*) AS n FROM feedback WHERE id = ?", id)[0].n > 0;
    if (had) {
      this.db.run("DELETE FROM feedback WHERE id = ?", id);
      this.db.run("DELETE FROM feedback_reply WHERE item = ?", id);
      this.db.run("DELETE FROM feedback_msgs WHERE item = ?", id);
    }
    return { status: 200, body: { ok: true, deleted: had ? 1 : 0 } };
  }

  /**
   * One request on a feedback path, for both servers. `route` = feedbackRoute(pathname); the caller has already checked
   * the token unless publicFeedback(method, route). → {status, body, headers?}, or null (the ordinary 404).
   */
  async handle(method, route, { body = "", params = new URLSearchParams(), sender = null, country = null } = {}) {
    if (method === "POST") {
      if (route === "") return this.submit(body, { sender, country });
      if (route === "thread") return this.thread(body, { sender });
      if (route === "followup") return this.followup(body, { sender });
      const m = /^([^/]+)\/reply$/.exec(route);
      return m ? this.reply(m[1], body) : null;
    }
    if (method === "GET") return route === "" ? this.list(params) : route.includes("/") ? null : this.get(route);
    if (method === "DELETE" && route && !route.includes("/")) return this.remove(route);
    return null;
  }

  /** Items older than keepDays go; rate rows older than the previous hour go. */
  purge(now = this.now()) {
    this.db.run("DELETE FROM feedback WHERE ts < ?", now - FEEDBACK_LIMITS.keepDays * 86_400_000);
    this.db.run("DELETE FROM feedback_reply WHERE item NOT IN (SELECT id FROM feedback)");
    this.db.run("DELETE FROM feedback_msgs WHERE item NOT IN (SELECT id FROM feedback)");
    this.db.run("DELETE FROM feedback_rate WHERE hour < ?", Math.floor(now / 3_600_000) - 1);
  }
  pending() {
    return this.db.all("SELECT COUNT(*) AS n FROM feedback")[0].n > 0;
  }
}

/** "/_relay/feedback/<x>[/reply]" → "<x>[/reply]", "/_relay/feedback" → "", else null. */
export function feedbackRoute(pathname) {
  if (pathname === FEEDBACK_PATH) return "";
  const m = /^\/_relay\/feedback\/([^/]+(?:\/reply)?)$/.exec(pathname);
  return m ? m[1] : null;
}

/** The requests anyone may make (CORS, no token). */
export const publicFeedback = (method, route) => method === "POST" && (route === "" || route === "thread" || route === "followup");

/** Shared by the Node server and the Worker: CORS of the POST answer (any origin, no credentials). */
export const FEEDBACK_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Expose-Headers": "Retry-After",
};
