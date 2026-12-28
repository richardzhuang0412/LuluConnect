// 💬 意见反馈 (v0.29): what the in-app feedback form sends to the author's relay and how it reads the answer. Pure (no
// DOM): the sheet in js/ui/feedback.js renders `createFeedbackForm`'s state; the Mac has the same rules in
// Sources/LuluCore/Feedback.swift.
//
// Contract (relay): POST <relay>/_relay/feedback, JSON
//   {"v":1,"category":"bug"|"idea"|"praise"|"other","text":"1–2000 chars","contact":null|"≤100 chars",
//    "app":{"platform":"mac"|"windows"|"linux"|"web"|"android"|"ios","version":"x.y.z"},"lang":"zh"|"en"}
// → 201 {"ok":true}; 400 bad request; 413 too large; 429 {"error":"too many"} + Retry-After.
// Always the author's relay (the same host as 噜噜中转), also for pairs on their own Firebase. Nothing else is sent:
// no chat, no pair code, no device id, no logs. Nothing is sent unless the person presses 发送.
// §51: plus "reply": the hash of a random secret made for this one feedback (js/core/feedback-threads.js), so the
// author can answer. A relay that keeps it answers {"ok":true,"reply":true}; an older one ignores it.

import { getLang, t, tk } from "./i18n.js";

export const FEEDBACK_PATH = "/_relay/feedback";
export const MAX_TEXT = 2000;
export const MAX_CONTACT = 100;

export const CATEGORIES = [
  { value: "bug", get label() { return t("🐞 有 bug"); }, get placeholder() { return t("哪里不对劲？在做什么的时候出现的？比如：点了「去找 TA」以后，噜噜卡在屏幕边上不动了。"); } },
  { value: "idea", get label() { return t("💡 想要的功能"); }, get placeholder() { return t("想让噜噜多会点什么？随便说说，越具体越好。"); } },
  { value: "praise", get label() { return t("🥰 夸夸"); }, get placeholder() { return t("哪里让你开心了？作者会很高兴看到的～"); } },
  { value: "other", get label() { return t("💬 其他"); }, get placeholder() { return t("想说什么都可以。"); } },
];
const CATEGORY_SET = new Set(CATEGORIES.map((c) => c.value));
export const PLATFORMS = ["mac", "windows", "linux", "web", "android", "ios"];
const PLATFORM_NAMES = { mac: "Mac", windows: "Windows", linux: "Linux", web: tk("网页版"), android: "Android", ios: "iOS" };

export const MESSAGES = {
  get sending() { return t("正在发送…"); },
  get sent() { return t("谢谢！已经收到啦"); },
  get sentReply() { return t("收到啦！作者回复后会在这里告诉你"); },
  get offline() { return t("没连上网，稍后再试"); },
  get tooMany() { return t("发得有点多啦，过一会儿再试"); },
  get tooLarge() { return t("写得太长啦，删掉一点再发"); },
  get error() { return t("没发出去，稍后再试"); },
  get empty() { return t("先写点什么吧"); },
  get tooLong() { return t("最多 {n} 个字", { n: MAX_TEXT }); },
  get contactTooLong() { return t("联系方式最多 {n} 个字", { n: MAX_CONTACT }); },
};

/** The privacy line under the form: exactly what goes along with the text. */
export const sentAlongLine = (platform, version) =>
  t("会一起发送：平台和版本（{app}），以及一个只对应这条反馈的随机回复码（收回复用，认不出你是谁）。服务器还会记下国家或地区（两个字母）。不会发送聊天记录、配对码或其他任何内容。",
    { app: platformName(platform) + (version ? ` ${version}` : "") });

export const platformName = (p) => t(PLATFORM_NAMES[p] ?? PLATFORM_NAMES.web);

/** The platform for `app.platform`: the app's bridge (window.luluDesktop) says windows / linux / android / ios; a
 * plain browser is "web". */
export function feedbackPlatform(desktop) {
  const p = desktop?.isDesktop ? desktop.platform : null;
  if (p === "linux" || p === "android" || p === "ios") return p;
  if (desktop?.isDesktop) return "windows";
  return "web";
}

/** "x.y.z" for `app.version` (anything else → "0.0.0", e.g. a web page that has not read version.json yet). */
export function feedbackVersion(v) {
  const m = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})/.exec(String(v ?? "").trim().replace(/^v/i, ""));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : "0.0.0";
}

/** Length as the counter shows it and the limits count it (UTF-16 units, the same as the relay's JS `.length`). */
export const textLength = (s) => String(s ?? "").trim().length;

/** → null when sendable, else the reason (a MESSAGES key). */
export function validateFeedback({ category, text, contact }) {
  if (!CATEGORY_SET.has(category)) return "error";
  const n = textLength(text);
  if (n === 0) return "empty";
  if (n > MAX_TEXT) return "tooLong";
  if (textLength(contact) > MAX_CONTACT) return "contactTooLong";
  return null;
}

/** The JSON body, exactly the contract's shape (key order included). Throws on an invalid draft. */
export function buildFeedbackPayload({ category, text, contact, platform, version, reply = null }) {
  const bad = validateFeedback({ category, text, contact });
  if (bad) throw new Error(`feedback: ${bad}`);
  const c = String(contact ?? "").trim();
  return {
    v: 1,
    category,
    text: String(text).trim(),
    contact: c ? c : null,
    app: { platform: PLATFORMS.includes(platform) ? platform : "web", version: feedbackVersion(version) },
    lang: getLang(),
    ...(reply ? { reply } : {}),
  };
}

/** <relay base>/_relay/feedback (base: hosted.RELAY_URL or the dev override, never a pair's own database). */
export const feedbackURL = (base) => String(base).replace(/\/+$/, "") + FEEDBACK_PATH;

/** HTTP status → "sent" | "tooMany" | "tooLarge" | "error". */
export function classifyStatus(status) {
  if (status === 201 || status === 200) return "sent";
  if (status === 429) return "tooMany";
  if (status === 413) return "tooLarge";
  return "error";
}

/**
 * `meta.unknown` is set when it cannot be told whether the relay stored it (timeout / network, 5xx, an
 * unreadable 200). A 201 counts as kept even when its body cannot be read.
 * Sends one payload. → "sent" | "sentReply" (the relay kept the reply hash) | "offline" | "tooMany" | "tooLarge" |
 * "error"; never throws.
 * `fetchFn` = the platform fetch (passed in: core has no network of its own); `online` = navigator.onLine (false → "offline" without trying).
 */
export async function sendFeedback(payload, { base, fetchFn, online = true, timeoutMs = 15_000, meta = {} } = {}) {
  if (online === false) return "offline";
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const r = await fetchFn(feedbackURL(base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctl?.signal,
      credentials: "omit",
      cache: "no-store",
    });
    const result = classifyStatus(r.status);
    if (r.status >= 500) meta.unknown = true;
    if (result === "sent" && payload.reply) {
      const body = await r.json().catch(() => null);
      if (body?.reply === true || (!body && r.status === 201)) return "sentReply";
      if (!body) { meta.unknown = true; return "error"; }
    }
    return result;
  } catch {
    meta.unknown = true;
    return "offline";   // network error / DNS / timeout: from here it looks the same as no network
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The form's state and actions, DOM-free. `storage` = {get(key, fallback), set(key, value), remove(key)} (the UI's
 * store); the draft (category, text, contact) is kept under DRAFT_KEY on every edit and removed only after a
 * successful send. `send(payload)` → a sendFeedback result. `onChange(state)` after every change.
 */
export const DRAFT_KEY = "feedbackDraft";

export function createFeedbackForm({ storage, platform, version, send, begin = null, end = () => {}, onChange = () => {} }) {
  const saved = storage.get(DRAFT_KEY, null);
  const s = {
    category: CATEGORY_SET.has(saved?.category) ? saved.category : "bug",
    text: typeof saved?.text === "string" ? saved.text.slice(0, MAX_TEXT) : "",
    contact: typeof saved?.contact === "string" ? saved.contact.slice(0, MAX_CONTACT) : "",
    replyable: false,   // the last one sent can be answered in the app
    status: "idle",   // idle | sending | sent | offline | tooMany | tooLarge | error | empty | tooLong | contactTooLong
  };
  const keep = () => storage.set(DRAFT_KEY, { category: s.category, text: s.text, contact: s.contact });
  const changed = () => onChange(state());
  const edit = (patch) => {
    Object.assign(s, patch);
    if (s.status !== "sending") s.status = "idle";
    keep();
    changed();
  };
  function state() {
    const n = textLength(s.text);
    return {
      category: s.category, text: s.text, contact: s.contact, status: s.status,
      count: n, max: MAX_TEXT,
      placeholder: CATEGORIES.find((c) => c.value === s.category).placeholder,
      canSend: s.status !== "sending" && validateFeedback(s) === null,
      message: MESSAGES[s.status === "sent" && s.replyable ? "sentReply" : s.status] ?? null,
      replyable: s.replyable,
      sentAlong: sentAlongLine(platform, feedbackVersion(typeof version === "function" ? version() : version)),
    };
  }
  async function submit() {
    if (s.status === "sending") return s.status;
    const bad = validateFeedback(s);
    if (bad) { s.status = bad; changed(); return s.status; }
    const draft = { category: s.category, text: s.text, contact: s.contact };
    s.status = "sending";
    changed();
    // the reply ticket is saved (begin) before the request; no crypto: sent without replies
    const ticket = begin ? await Promise.resolve().then(() => begin({ category: draft.category, text: draft.text.trim() })).catch(() => null) : null;
    const payload = buildFeedbackPayload({ ...draft, platform, version: typeof version === "function" ? version() : version, reply: ticket?.reply });
    const meta = {};
    let result;
    try { result = await send(payload, meta); } catch { result = "error"; meta.unknown = true; }
    s.replyable = result === "sentReply" && !!ticket;
    if (ticket) end(ticket, s.replyable ? "kept" : meta.unknown ? "unknown" : result === "sent" ? "unsupported" : "refused");
    if (result === "sentReply") result = "sent";
    s.status = result === "sent" ? "sent" : (MESSAGES[result] ? result : "error");
    if (s.status === "sent") {
      storage.remove(DRAFT_KEY);
      s.text = ""; s.contact = "";   // the category stays (a second note is often the same kind)
    }
    changed();
    return s.status;
  }
  return {
    state,
    setCategory: (category) => { if (CATEGORY_SET.has(category)) edit({ category }); },
    setText: (text) => edit({ text: String(text ?? "").slice(0, MAX_TEXT) }),
    setContact: (contact) => edit({ contact: String(contact ?? "").slice(0, MAX_CONTACT) }),
    /** After 「谢谢」: back to an empty form. */
    again: () => { s.status = "idle"; changed(); },
    submit,
  };
}
