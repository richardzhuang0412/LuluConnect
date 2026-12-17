// 停用旧版本 (2026-12-28 cutoff): the hosted relay stops serving clients of version ≤ 0.25. Two independent parts:
//
//   1. NOTICE (always on, public, edge-cacheable): GET /notice.json → {minVersion, cutoff, enforced}. New clients read it
//      to warn their user (and their partner's user) before the day. It only tells the date; it rejects nothing.
//   2. THE SWITCH (off by default): env REJECT_OLD_CLIENTS = "1" | "on" | "true". When on, the Worker answers a room
//      request (REST, SSE, WebSocket upgrade; pairs and groups) of a POSITIVELY identified ≤ 0.25 client with 403.
//      Flip it only with the owner's explicit OK on the day: set REJECT_OLD_CLIENTS = "1" under [vars] in the filled-in
//      wrangler.toml and deploy (a `--var` on one deploy is forgotten by the next plain deploy). "0" restores today's behaviour.
//
// Who is "≤ 0.25" (clientLabel = core/stats.js clientOfRequest):
//   "windows 0.25.2" / "linux 0.24.0" / "mac 0.25.x"     the version in the label (Electron's User-Agent, a tag)
//   "mac b<N>"  Mac before v0.29.1 says only its build number (git commit count, scripts/build_app.sh). v0.26.0's release
//               commit is build 430, its own build is made just before it (429); every ≤ 0.25 build is lower. Rejected:
//               100 ≤ N ≤ MAC_OLD_BUILD_MAX (427, two builds of margin: a few 0.25.x builds at the very end go on being
//               served, a 0.26 is never refused). Below 100 are the public repository's source builds (one commit per
//               version, any version): never rejected.
// Everything else is served as today: unknown / empty User-Agent, scripts, bots, browsers ("web"), "android app" /
// "ios app" without a version, "mac dev", every label with a version ≥ 0.26. Unidentifiable ≠ old.

export const MIN_VERSION = "0.26.0";
export const CUTOFF_DATE = "2026-12-28";   // Asia/Shanghai, start of the day (clients: Date.parse(`${date}T00:00:00+08:00`))
export const NOTICE_PATH = "/notice.json";
export const MAC_OLD_BUILD_MIN = 100;
export const MAC_OLD_BUILD_MAX = 427;

/** True for a client label (core/stats.js) that is positively ≤ 0.25. */
export function isCutoffClient(label) {
  const s = String(label ?? "");
  let m = /^(windows|linux|mac|web|android app|ios app|web mobile) (\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(s);
  if (m) return Number(m[2]) === 0 && Number(m[3]) <= 25;
  m = /^mac b(\d{1,7})$/.exec(s);
  return !!m && Number(m[1]) >= MAC_OLD_BUILD_MIN && Number(m[1]) <= MAC_OLD_BUILD_MAX;
}

/** The switch: env.REJECT_OLD_CLIENTS is "1" / "on" / "true" (any case). Missing, "", "0", "off", junk → off. */
export function cutoffOn(env) {
  return /^(1|on|true)$/i.test(String(env?.REJECT_OLD_CLIENTS ?? "").trim());
}

/** The public notice. env.CUTOFF_DATE (YYYY-MM-DD) moves the announced day without a code change. */
export function noticeBody(env) {
  const d = String(env?.CUTOFF_DATE ?? "").trim();
  return { minVersion: MIN_VERSION, cutoff: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : CUTOFF_DATE, enforced: cutoffOn(env) };
}

// ---- 「老版本来过」 marker (per pair seat) ----
// New clients cannot see a Windows / Linux ≤ 0.25 partner's version (those never wrote presence `app`). The relay can: it
// identifies the client of every request. Which SEAT such a client belongs to is only certain from what it WRITES: a ≤ 0.25
// client writes only its own seat (heartbeat PUT presence/<seat>, tools/<seat>/…, read/<seat>, devices/<seat>), while its reads
// name the partner's seat too. So the Worker passes `x-relay-old: <seat>` to the pair's Durable Object only for such writes;
// reads, streams and groups mark nothing (no seat → no warning). The object remembers the time per seat, in memory, persisted
// at most once an hour, and loaded from storage lazily (only a room that has an old client ever reads it). Members read
// `GET /pairs/<id>/oldclient.json` → {oldClientSeenAt: {lulu: ms|null, lumei: ms|null}} (REST and over the room socket, both
// go through core/relay.js) and warn only about the seat that is not theirs.
export const OLD_HEADER = "x-relay-old";
export const MARK_HEADER = "x-relay-mark";
export const OLD_PATH_SEG = "oldclient";
export const OLD_PERSIST_MS = 3_600_000;
export const OLD_SEATS = ["lulu", "lumei"];

/** The seat a ≤ 0.25 client is proven to hold by this request (a write to its own seat's nodes), else null. */
export function oldSeatOf(root, method, segs) {
  if (root !== "pairs" || !/^(PUT|PATCH|POST|DELETE)$/i.test(String(method))) return null;
  return ["presence", "tools", "read", "devices"].includes(segs?.[0]) && OLD_SEATS.includes(segs?.[1]) ? segs[1] : null;
}

export class OldMarker {
  /** load() → persisted {seat: ms} | null (async, first use only), save(obj) persists. */
  constructor({ load = async () => null, save = () => {}, now = () => Date.now(), persistMs = OLD_PERSIST_MS } = {}) {
    this.at = { lulu: null, lumei: null }; this.savedAt = 0; this.persistMs = persistMs;
    this.loadFn = load; this.save = save; this.now = now; this.loaded = null;
  }
  /** Reads storage once (idempotent); a failure leaves memory only. */
  ensure() {
    this.loaded ??= Promise.resolve().then(() => this.loadFn()).then((v) => {
      for (const seat of OLD_SEATS) {
        const t = v?.[seat];
        if (Number.isFinite(t)) this.at[seat] = Math.max(this.at[seat] ?? 0, t);
      }
      this.savedAt = Math.max(0, ...OLD_SEATS.map((x) => this.at[x] ?? 0).filter((t) => t <= this.now()));
    }, () => {});
    return this.loaded;
  }
  /** A ≤ 0.25 client was seen on `seat` now. Storage is written only when the last persisted mark is an hour old. */
  async mark(seat) {
    if (!OLD_SEATS.includes(seat)) return;
    await this.ensure();
    const t = this.now();
    this.at[seat] = t;
    if (t - this.savedAt >= this.persistMs) { this.savedAt = t; try { this.save({ ...this.at }); } catch { /* memory only */ } }
  }
  /** → {lulu: ms | null, lumei: ms | null} */
  async seen() { await this.ensure(); return { ...this.at }; }
}
