// 只供官方客户端 (2026-12-18, docs/upgrade-compat.md §49): the hosted relay serves only official LuluPet clients.
//
// THE SWITCH: env.BLOCK_UNOFFICIAL_CLIENTS =
//   "1" | "on" | "true"   ENFORCE: a room request (REST, SSE, WebSocket upgrade; pairs and groups; push subscriptions are room
//                         paths too) of a client that does not identify as official gets 403 before any Durable Object.
//   "report"              OBSERVE ONLY: nothing is refused; a request that WOULD be refused is counted in the statistics as status
//                         "wouldblock" under its label (with the unknown-User-Agent sample), so the owner sees the effect first.
//   missing, "", "0", "off", junk → off: behaviour exactly as before.
// Public endpoints (/, health, /notice.json, push key, feedback, stats, OPTIONS) never get here.
//
// WHO IS OFFICIAL (labels = core/stats.js clientOf / clientOfRequest). The User-Agent decides first:
//   browser UA ("web" / "web mobile")  the request's Origin (for a socket: the Origin header of the upgrade) must be official, WHATEVER
//                         tag it carries (a foreign page can add ?c=android-1.0.0 itself).
//   mac b<N> / mac dev / mac x.y.z     native URLSession, no page: allowed.
//   windows / linux / electron*        Electron: Origin absent or http://127.0.0.1:<port> / localhost (its own server) or an official origin.
//   android app / ios app              the app WebViews: Origin absent, a shell origin (https://appassets.androidplatform.net,
//                         lulupet://app) or another official origin (an in-app browser such as WeChat's showing our web app).
//                         A foreign Origin is refused: in-app browsers match the same UA.
//   any other UA (script, unknown, bot)  a valid non-web client tag (X-LuluPet-Client / ?c=: mac / windows / linux / android / ios) is trusted
//                         (a native client that names itself); a web tag needs an official Origin.
//   tooling               X-LuluPet-Test-Key equal to the Worker secret RELAY_TEST_KEY (relay/scripts/live-smoke.mjs and the like);
//                         the header is stripped before a Durable Object sees the request.
// Official origins: https://app.richzlulupet.com, the shell origins, and env.ALLOWED_ORIGINS (comma-separated EXACT origins; one `*`
// may stand for part of a host label, e.g. https://my-project--*.web.app for Firebase preview channels). No generic *.web.app.
// Refused: "unknown cfnetwork", "unknown", "unknown empty", "bot", "script *" (curl / node / python …), foreign browsers.
//
// This is a POLICY FENCE, not authentication: a User-Agent, a tag and an Origin header can all be written by anyone who
// wants to. It stops casual reuse (another app that simply points at our relay), not a determined copy.

import { clientOf, clientOfRequest } from "./stats.js";

export const TEST_HEADER = "x-lulupet-test-key";
export const APPLY_URL = "https://github.com/richardzhuang0412/LuluConnect/issues/new?template=relay-access.yml";
export const BLOCK_BODY = {
  error: "unofficial client",
  message: "噜噜中转只为官方噜噜桌宠提供服务；改版或其它 App 可以申请使用，或改用自己的数据库。 / The hosted relay serves the official LuluPet only; modified or other apps can apply for access or use their own database.",
  apply: APPLY_URL,
};
export const BLOCKED_STATUS = "blocked";
export const WOULD_BLOCK_STATUS = "wouldblock";

/** Origins of the official web app and the app shells. */
export const OFFICIAL_ORIGINS = new Set([
  "https://app.richzlulupet.com",
  "https://appassets.androidplatform.net",   // Android app (WebViewAssetLoader)
  "lulupet://app",                            // iOS app (AssetSchemeHandler)
]);
const ELECTRON_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/;   // the Windows / Linux app's own local server

/** "off" | "report" | "enforce" from env.BLOCK_UNOFFICIAL_CLIENTS. */
export function blockMode(env) {
  const v = String(env?.BLOCK_UNOFFICIAL_CLIENTS ?? "").trim().toLowerCase();
  return /^(1|on|true)$/.test(v) ? "enforce" : v === "report" ? "report" : "off";
}
/** True when requests are refused (enforce). */
export const blockOn = (env) => blockMode(env) === "enforce";

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Is `origin` (an Origin header value) one of ours? Extra origins: env.ALLOWED_ORIGINS (see above). */
export function originOfficial(origin, env = null) {
  const o = String(origin ?? "").trim().toLowerCase();
  if (!o) return false;
  if (OFFICIAL_ORIGINS.has(o)) return true;
  for (const raw of String(env?.ALLOWED_ORIGINS ?? "").split(",")) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (!e.includes("*")) { if (e === o) return true; continue; }
    if (!/^https:\/\/[a-z0-9*.-]+$/.test(e) || e.split("*").length !== 2) continue;   // one `*`, https only, host characters only
    if (new RegExp(`^${escapeRe(e).replace("\\*", "[a-z0-9-]+")}$`).test(o)) return true;
  }
  return false;
}

const MAC = /^mac( |$)/, ELECTRON = /^(windows|linux|electron-mac|electron)( |$)/, APPVIEW = /^(android app|ios app)( |$)/;
const BROWSER = /^web( mobile)?( \d|$)/;
export const isBrowserLabel = (label) => BROWSER.test(String(label ?? ""));
const isNativeTag = (label) => MAC.test(label) || ELECTRON.test(label) || APPVIEW.test(label);

/** Why an Origin does not vouch: "no-origin" (none sent), "null-origin" (opaque page, file:// …) or "origin" (a foreign site). */
const originReason = (origin) => {
  const o = String(origin ?? "").trim().toLowerCase();
  return !o ? "no-origin" : o === "null" ? "null-origin" : "origin";
};

/**
 * The verdict with its reason: null when official, else a short code for the diagnostic sample (core/stats.js noteWhy):
 * "origin" | "no-origin" | "null-origin" (a browser, or a web tag, whose Origin is not official), "origin" also for an
 * Electron / app-view client with a foreign Origin, "bot", "script", "unknown-client" (no recognisable client at all).
 */
export function refusalReason({ uaLabel, label, origin, env = null, testKey = false }) {
  if (testKey) return null;
  const ua = String(uaLabel ?? ""), full = String(label ?? "");
  const officialOrigin = originOfficial(origin, env);
  if (isBrowserLabel(ua)) return officialOrigin ? null : originReason(origin);   // a tag cannot vouch for a browser
  if (MAC.test(ua)) return null;
  if (ELECTRON.test(ua)) return !origin || ELECTRON_ORIGIN.test(String(origin).trim().toLowerCase()) || officialOrigin ? null : "origin";
  if (APPVIEW.test(ua)) return !origin || officialOrigin ? null : "origin";
  if (isBrowserLabel(full)) return officialOrigin ? null : originReason(origin);   // a web tag on a script / unknown UA: only from our pages
  if (isNativeTag(full)) return null;                                              // a native client's own tag
  return /^bot( |$)/.test(ua) ? "bot" : /^script( |$)/.test(ua) ? "script" : "unknown-client";
}

/** Pure decision from the User-Agent's label, the full label (tag first), the Origin and whether the test key matched. */
export const isOfficial = (x) => refusalReason(x) === null;

/** Constant-time-ish equality of two strings (both hashed first). */
async function sameSecret(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !given.length || !expected.length) return false;
  const h = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([h(given), h(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** → {block, mode, label, reason?}: whether a request to a room does not qualify (refused only when mode is "enforce"). */
export async function blockDecision(headers, url, env) {
  const mode = blockMode(env);
  const label = clientOfRequest(headers, url);
  if (mode === "off") return { block: false, mode, label };
  const testKey = await sameSecret(headers.get(TEST_HEADER), env?.RELAY_TEST_KEY);
  const reason = refusalReason({ uaLabel: clientOf(headers.get("user-agent")), label, origin: headers.get("origin"), env, testKey });
  return reason ? { block: true, mode, label, reason, origin: headers.get("origin") } : { block: false, mode, label };
}
