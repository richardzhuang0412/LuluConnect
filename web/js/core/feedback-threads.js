// 「我的反馈」 (§51): the sender's side of the author's replies. Pure (no DOM, no network of its own); the Mac has the
// same rules in Sources/LuluCore/FeedbackThreads.swift.
//
// A ticket is a random secret made on this device. The relay gets only its SHA-256 with the feedback; the secret is
// sent (in a POST body, never a URL) to read the thread or to write again. It is not derived from, or linked to, the
// pair, the device or push. Threads live in the UI's store under THREADS_KEY:
//   {secret, category, text, ts, active, messages:[{from:"author"|"user", ts, text, pending?}], seen, noticed, state?}
// `state:"sending"` = saved before the send and not (yet) known to have arrived; `pending` = a follow-up of mine the
// relay has not handed back yet.
// `active` = the last activity (sent / a message); `seen` / `noticed` = ts of the newest author reply read / announced.
// Nobody who never sent feedback has any, so nothing is ever polled for them.

import { tk } from "./i18n.js";
import { feedbackURL, textLength, MAX_TEXT } from "./feedback.js";

export const THREADS_KEY = "feedbackThreads";
export const CHECKED_KEY = "feedbackChecked";
export const POLL_MS = 6 * 3_600_000;
export const OPEN_MS = 30 * 86_400_000;
export const MAX_SECRETS = 10;   // per request (the relay's limit); more open threads go in further requests
export const MAX_THREADS = 20;   // kept on the device
export const REPLY_NOTICE = tk("作者回复了你的反馈 💬");
const LINK_HOST = "https://app.richzlulupet.com";

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function ticketFor(secret, c) {
  if (!c?.subtle) return null;
  const hash = await c.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return { secret, reply: base64url(new Uint8Array(hash)) };
}

/** → {secret, reply} (reply = what the relay stores), or null where the browser has no crypto (plain http). */
export async function makeTicket(c = globalThis.crypto) {
  if (!c?.subtle || !c.getRandomValues) return null;
  return ticketFor(base64url(c.getRandomValues(new Uint8Array(32))), c);
}

const isMessage = (m) => m && (m.from === "author" || m.from === "user") && Number.isFinite(m.ts) && typeof m.text === "string";

export function loadThreads(storage) {
  const list = storage.get(THREADS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter((t) => t && typeof t.secret === "string" && typeof t.text === "string" && Number.isFinite(t.ts))
    .map((t) => ({ ...t, messages: Array.isArray(t.messages) ? t.messages.filter(isMessage) : [],
      active: Number(t.active) || t.ts, seen: Number(t.seen) || 0, noticed: Number(t.noticed) || 0 }));
}

function save(storage, list) {
  if (list.length) storage.set(THREADS_KEY, list);
  else { storage.remove(THREADS_KEY); storage.remove(CHECKED_KEY); }
}

/** Re-reads, changes the one thread with this secret, writes back (a deleted thread stays deleted). */
function update(storage, secret, change) {
  const list = loadThreads(storage);
  const t = list.find((x) => x.secret === secret);
  if (!t) return null;
  change(t);
  save(storage, list);
  return t;
}

/**
 * Saves the ticket BEFORE the request, so that an answer that never comes (timeout after the relay stored it) does not
 * lose it. A retry of the same words (category and text) uses that unconfirmed thread's secret again (the relay stores
 * them once); anything else gets a new ticket and the unconfirmed thread stays.
 * → {secret, reply, fresh} or null without crypto.
 */
export async function beginSend(storage, { category, text }, { now = Date.now(), c = globalThis.crypto } = {}) {
  const was = loadThreads(storage).find((t) => t.state === "sending" && t.category === category && t.text === text);
  const ticket = was ? await ticketFor(was.secret, c) : await makeTicket(c);
  if (!ticket) return null;
  const t = { ...(was ?? { secret: ticket.secret, ts: now, messages: [], seen: 0, noticed: 0 }), category, text, active: now, state: "sending" };
  save(storage, [t, ...loadThreads(storage).filter((x) => x.secret !== t.secret)]);
  return { ...ticket, fresh: !was };
}

/**
 * How the send went: "kept" (the relay has the ticket) · "unknown" (no usable answer: stays, unconfirmed) ·
 * "refused" (definitely not stored: dropped, unless an earlier unanswered try may have got through) · "unsupported"
 * (sent, to a relay without replies: dropped likewise, and an earlier one is no longer shown as unconfirmed).
 */
export function endSend(storage, { secret, fresh }, fate) {
  if (fate === "kept") {
    update(storage, secret, (t) => { delete t.state; });
    const list = loadThreads(storage);
    if (list.length > MAX_THREADS) save(storage, list.slice(0, MAX_THREADS));
  } else if (fate === "unsupported" && !fresh) {
    update(storage, secret, (t) => { delete t.state; });
  } else if ((fate === "refused" || fate === "unsupported") && fresh) {
    save(storage, loadThreads(storage).filter((t) => t.secret !== secret || t.state !== "sending"));
  }
}

/** A thread the relay is known to have. Newest first. */
export function addThread(storage, { secret, category, text, now = Date.now() }) {
  const t = { secret, category, text, ts: now, active: now, messages: [], seen: 0, noticed: 0 };
  save(storage, [t, ...loadThreads(storage).filter((x) => x.secret !== secret)].slice(0, MAX_THREADS));
}

export const deleteThread = (storage, secret) => save(storage, loadThreads(storage).filter((t) => t.secret !== secret));

export const lastAuthorTs = (t) => t.messages.reduce((a, m) => (m.from === "author" && m.ts > a ? m.ts : a), 0);
export const isUnread = (t) => lastAuthorTs(t) > t.seen;
export const needsNotice = (t) => lastAuthorTs(t) > Math.max(t.seen, t.noticed);
/** Still worth asking about: 30 days from the last activity. */
export const openThreads = (list, now) => list.filter((t) => now - t.active < OPEN_MS).sort((a, b) => b.active - a.active);

/** The relay's messages plus what only this device has yet (an answer can be older than my last follow-up). */
function combine(local, server) {
  const rest = [...server];
  const take = (match) => { const i = rest.findIndex(match); if (i >= 0) rest.splice(i, 1); return i >= 0; };
  const extra = local.filter((m) => !m.pending).filter((m) => !take((x) => x.from === m.from && x.ts === m.ts && x.text === m.text));
  extra.push(...local.filter((m) => m.pending).filter((m) => !take((x) => x.from === "user" && x.text === m.text)));
  return [...server, ...extra];
}

export const markRead = (storage, secret) => update(storage, secret, (t) => { t.seen = lastAuthorTs(t); t.noticed = t.seen; });
export const markNoticed = (storage, secret) => update(storage, secret, (t) => { t.noticed = lastAuthorTs(t); });

/** The server's messages for `secrets` (same order). An empty answer never erases what is already here. */
export function mergeThreads(storage, secrets, threads) {
  const list = loadThreads(storage);
  secrets.forEach((secret, i) => {
    const t = list.find((x) => x.secret === secret);
    const messages = threads?.[i]?.messages;
    if (!t || !Array.isArray(messages)) return;
    const good = messages.filter(isMessage).map((m) => ({ from: m.from, ts: m.ts, text: m.text }));
    if (!good.length) return;
    t.messages = combine(t.messages, good);
    delete t.state;   // there are messages under this ticket: it arrived
    t.active = Math.max(t.active, ...good.map((m) => m.ts));
  });
  save(storage, list);
}

async function post(url, body, fetchFn, timeoutMs) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    return await fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: ctl?.signal, credentials: "omit", cache: "no-store" });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Asks the relay about the open threads. Does nothing (no request) without one, and unless `force` only every POLL_MS.
 * → true when the answer was stored. Never throws; a failure changes nothing and is tried again on the next tick.
 */
export async function pollThreads({ storage, base, fetchFn, now = Date.now(), force = false, online = true, timeoutMs = 15_000 }) {
  try {
    const secrets = openThreads(loadThreads(storage), now).map((t) => t.secret);
    if (!secrets.length || online === false) return false;
    const last = Number(storage.get(CHECKED_KEY, 0)) || 0;
    if (!force && now >= last && now - last < POLL_MS) return false;
    storage.set(CHECKED_KEY, now);   // the try counts: offline or refused, the next one is POLL_MS later (or at launch)
    let stored = false;
    for (let i = 0; i < secrets.length; i += MAX_SECRETS) {
      const batch = secrets.slice(i, i + MAX_SECRETS);
      try {
        const r = await post(`${feedbackURL(base)}/thread`, { v: 1, secrets: batch }, fetchFn, timeoutMs);
        if (r.status !== 200) break;
        const answer = await r.json();
        if (!Array.isArray(answer?.threads)) break;
        mergeThreads(storage, batch, answer.threads);
        stored = true;
      } catch {
        break;   // what earlier batches brought is stored: say so, for an open window
      }
    }
    return stored;
  } catch {
    return false;
  }
}

/** Writes again in a thread → "sent" | "offline" | "tooMany" | "gone" | "full" | "empty" | "tooLong" | "error". */
export async function sendFollowup({ storage, secret, text, base, fetchFn, now = Date.now(), online = true, timeoutMs = 15_000 }) {
  const t = String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (!t) return "empty";
  if (textLength(t) > MAX_TEXT) return "tooLong";
  if (online === false) return "offline";
  try {
    const r = await post(`${feedbackURL(base)}/followup`, { v: 1, secret, text: t }, fetchFn, timeoutMs);
    if (r.status === 201 || r.status === 200) {
      update(storage, secret, (x) => { x.messages.push({ from: "user", ts: now, text: t, pending: true }); x.active = now; });
      return "sent";
    }
    if (r.status === 410) return "gone";
    if (r.status === 429) return (await r.json().catch(() => null))?.error === "thread full" ? "full" : "tooMany";
    return "error";
  } catch {
    return "offline";
  }
}

/**
 * Text → [{text} | {link}]: only an https address on our own app host becomes a link, everything else stays plain text
 * (the UI makes text nodes of it; nothing is ever parsed as HTML).
 */
export function linkParts(text) {
  const s = String(text ?? "");
  const re = /https:\/\/app\.richzlulupet\.com\/[A-Za-z0-9\-._~\/?#&=%+]*/g;
  const out = [];
  let from = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > 0 && /[A-Za-z0-9\-._~\/?#&=%+:@]/.test(s[m.index - 1])) continue;   // inside another address
    const link = m[0].replace(/[.?&#+=~-]+$/, "");
    let origin;
    try { origin = new URL(link).origin; } catch { continue; }
    if (origin !== LINK_HOST) continue;
    if (m.index > from) out.push({ text: s.slice(from, m.index) });
    out.push({ link });
    from = m.index + link.length;
  }
  if (from < s.length) out.push({ text: s.slice(from) });
  return out;
}

/**
 * One notice per reply: → the thread to announce now, or null (nothing new, or `quiet()`: 勿扰 / focus / hidden — tried
 * again later). `show(thread, onShown)` → Promise<button index>; button 0 opens the thread.
 */
export function createReplyNotice({ storage, show, open, quiet = () => false }) {
  const waiting = new Set();   // "<secret> <ts>": never queued twice in this run
  return function check() {
    if (quiet()) return null;
    const t = loadThreads(storage).find((x) => needsNotice(x) && !waiting.has(`${x.secret} ${lastAuthorTs(x)}`));
    if (!t) return null;
    waiting.add(`${t.secret} ${lastAuthorTs(t)}`);
    Promise.resolve(show(t, () => markNoticed(storage, t.secret))).then((i) => { if (i === 0) open(t.secret); }, () => {});
    return t;
  };
}
