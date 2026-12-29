// Status lines, worded like the Mac menu (docs/firebase-setup.md 常见问题) and PartnerBadge.

import { ago } from "./dom.js";
import { dndActive, focusActive, focusMinutesLeft } from "./deps.js";
import { linkLine, linkBadge, linkShort } from "../core/link.js";
import { t, tk } from "../core/i18n.js";

const MOODS = { angry: ["😤", tk("生气中")], busy: ["💼", tk("忙碌中")], resting: ["😴", tk("休息中@@mood")] };

/**
 * The `connection` event → one line. `reason` may be a sentence, an HTTP status or a short code. v0.26: `trouble`
 * (the event's, with "offline") + `hosted` say why: 「网络断开」 only when this device has no network.
 * v0.27.1: `short` = what the 桌宠 window's small pill shows (the full `text` is its tooltip and shows on a tap).
 */
export function connectionLine(state, reason, { trouble = null, hosted = false } = {}) {
  switch (state) {
    case "connecting": return { text: t("连接中…"), short: t("连接中…"), tone: "wait" };
    case "connected": return { text: t("已连接"), short: t("已连接"), tone: "ok" };
    case "polling": return { text: t("已连接（轮询模式）"), short: t("轮询模式"), tone: "ok" };
    case "offline": return trouble
      ? { text: linkLine(trouble, hosted), short: linkShort(trouble, hosted), tone: "bad" }
      : { text: t("未连接：网络断开，正在重试"), short: linkShort("offline", hosted), tone: "bad" };
    default: return { text: t("未连接：{reason}", { reason: reasonText(reason) }), short: t("⚠️ 未连接"), tone: "bad" };
  }
}

/**
 * The title bar's connection status: the sentence, plus its short form for the 桌宠 window's pill (CSS picks one);
 * null / empty = nothing to show (`.conn:empty` hides it). `make` = dom.js `h`.
 */
export function connChildren(line, make) {
  if (!line) return [];
  return [make("span.conn-full", line.text), make("span.conn-short", line.short ?? line.text)];
}

/**
 * v0.26: {trouble, hosted} while the pair can't reach its server (TA's badge then says so), null while reads work.
 * "connecting" keeps what was (a reconnect attempt is no news); `was` is returned when nothing changed.
 */
export function linkFor(state, trouble, hosted, was = null) {
  let next;
  if (state === "offline") next = { trouble: trouble ?? "unreachable", hosted: !!hosted };
  else if (state === "misconfigured") next = { trouble: "unreachable", hosted: !!hosted };
  else if (state === "connecting") return was;
  else return null;
  return was && was.trouble === next.trouble && was.hosted === next.hosted ? was : next;
}

function reasonText(reason) {
  if (typeof reason === "string" && /[一-鿿]| /.test(reason)) return reason;   // a sentence already, not a code
  const code = typeof reason === "number" ? reason : Number(reason?.status ?? reason?.code ?? NaN);
  if (code === 404) return t("数据库地址有误 (HTTP 404)");
  if (code === 401 || code === 403) return t("数据库规则拒绝访问 (HTTP {code})", { code });
  if (code === 400) return t("数据库规则缺少 ts 索引 (HTTP 400)");
  if (reason === "badURL" || reason === "url") return t("数据库地址格式有误");
  if (reason === "cancel" || reason === "auth_revoked") return t("数据库规则拒绝访问");
  if (Number.isFinite(code)) return `HTTP ${code}`;
  return t("连不上服务器，正在重试");
}

/**
 * PartnerBadge.make: {dot, text}. presence null = TA never came. v0.26: `link.trouble` set (we can't reach the server
 * right now) → 「⚠️ 连不上中转」 / 「⚠️ 连不上数据库」 / 「⚠️ 网络断开」, never a stale 🟢 在线.
 */
export function partnerBadge(p, online, now = Date.now(), link = null) {
  if (link?.trouble) return linkBadge(link.trouble, !!link.hosted);
  if (!p || !(typeof p.lastSeen === "number" || p.dnd || online)) return { dot: "⚪️", text: t("还没上线过") };
  if (online) {
    if (dndActive(p.dnd, now)) {
      const m = MOODS[p.dnd.mood];
      return m ? { dot: m[0], text: t(m[1]) } : { dot: "🔕", text: t("勿扰中") };
    }
    if (focusActive(p.focus, now)) {
      return { dot: "🍅", text: t("专注中 · 还剩 {n} 分钟", { n: focusMinutesLeft(p.focus, now) }) };
    }
    return { dot: "🟢", text: t("在线") };
  }
  if (!(p.lastSeen > 0) || p.lastSeen > now) return { dot: "⚪️", text: t("离线") };
  return { dot: "⚪️", text: t("离线 · {time}", { time: ago(p.lastSeen, now) }) };
}

/** TA's state for code: "online" | "offline" | "never" (never seen). Not shown. */
export function partnerPresence(p, online, link = null) {
  if (link?.trouble) return "offline";
  if (online) return "online";
  return p && (typeof p.lastSeen === "number" || p.dnd) ? "offline" : "never";
}

/** Compose hint while TA can't take it right now (messages are still sent). */
export function partnerNote(p, online, now = Date.now()) {
  if (!p || !online) return null;
  if (dndActive(p.dnd, now)) return t("TA 开了勿扰，消息会先放在 TA 那儿");
  if (focusActive(p.focus, now)) return t("TA 在专注，消息会先放在 TA 那儿");
  return null;
}

/** The headline about TA in the main page header. */
export function partnerHeadline(p, online, link = null) {
  if (link?.trouble) return linkBadge(link.trouble, !!link.hosted).text;
  if (!p || !(typeof p.lastSeen === "number" || p.dnd || online)) return t("等 TA 配对中…");
  return online ? t("对方在线") : t("对方离线");
}
