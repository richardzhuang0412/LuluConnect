#!/usr/bin/env node
// 噜噜中转日报：读中转的汇总统计（GET /_relay/stats，docs/upgrade-compat.md §38）和新收到的「意见反馈」，写一份中文
// Markdown 到 design/reports/daily/<日期>.md（design/ 不公开），并在终端打印几行摘要。
//
//   node scripts/relay_daily_report.mjs                       昨天（北京时间）
//   node scripts/relay_daily_report.mjs --day 2026-12-10
//   选项：--url https://relay.richzlulupet.com   --token-file ~/LuluPet-keys/relay-stats-token
//         --out-dir design/reports/daily   --out FILE   --stdout（整份报告也打到终端）
//         --from-json FILE（离线：{"day":…, "days":…, "feedback":[…]}，不连网、不动反馈游标）
//         --no-feedback（不取反馈、不动游标）
//
// 令牌只从文件读（权限应为 600，scripts/relay_stats_setup.sh 生成），从不打印、不放进网址。
// 反馈游标：<out-dir>/.feedback-cursor.json（只记最后报告到的时间和那一刻的 id），每条反馈只报告一次。
// 统计按北京时间的天和小时分桶（中转那边就是这样存的），这里不用再拼 UTC。

import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_URL = "https://relay.richzlulupet.com";
const DEFAULT_TOKEN = join(homedir(), "LuluPet-keys", "relay-stats-token");
const TZ_OFFSET_MS = 8 * 3_600_000;
/** 「旧版」：这个版本及以前（0.25.x 不认 Retry-After、presence 写得勤，docs/upgrade-compat.md §27–§29）。 */
export const OLD_VERSION = [0, 25, 99];

/**
 * Workers Paid 每月含量和超出部分的单价（美元）。这是 2026 年的公开价目（list price），**以 Cloudflare 后台为准**：
 * Workers & Pages → Plans / Billing 里能看到实际含量和单价，变了就改这里。
 */
export const PLAN = {
  workerIncluded: 10_000_000,   // Worker 请求 / 月
  doIncluded: 1_000_000,        // Durable Object 请求 / 月
  workerPerMillion: 0.30,       // 超出的 Worker 请求，每百万（list price，请在 Cloudflare 后台核对）
  doPerMillion: 0.15,           // 超出的 DO 请求，每百万（list price，请在 Cloudflare 后台核对）
};
/** 「单台设备量异常」：一个来源一天的请求 + 帧超过中位数的这么多倍，且至少这么多次。 */
export const ABNORMAL_FACTOR = 10;
export const ABNORMAL_MIN = 1_000;
/** 「升级采用」建议：最新版发布满这么多天、全平台最新版占比仍低于 LATEST_SHARE_MIN；或 ≤ 0.25 的设备占比超过 OLD_SHARE_MAX → 建议发升级提醒。 */
export const LATEST_SHARE_MIN = 0.30;
export const LATEST_SHARE_AFTER_DAYS = 3;
export const OLD_SHARE_MAX = 0.15;
const ADOPTION_PLATFORMS = [["mac", "Mac"], ["windows", "Windows"], ["linux", "Linux"], ["web", "网页"], ["android", "安卓"]];

// ---- 数据整理 ----

const shanghaiDay = (ms) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const parseKey = (k) => { const [section, client, kind, status] = k.split("|"); return { section, client, kind, status }; };
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const bump = (o, k, n) => { o[k] = (o[k] ?? 0) + n; };
const ver = (s) => (/(\d+)\.(\d+)\.(\d+)/.exec(s) ?? []).slice(1).map(Number);
const cmpVer = (a, b) => { for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); return 0; };

/**
 * Mac 的 User-Agent 里只有 build 号（= 那次构建时 `git rev-list --count HEAD`，scripts/build_app.sh）。从本仓库的
 * 发版提交（「vX.Y.Z: changelog, version …」）算出每个版本的起始 build：build N = 起始 build ≤ N 的最新版本。
 */
export function macVersionsFromGit(root = ROOT) {
  try {
    const log = execFileSync("git", ["-C", root, "log", "--first-parent", "--format=%H%x09%s", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const first = new Map();
    for (const line of log.trim().split("\n")) {
      const [h, s] = line.split("\t");
      const m = /^v(\d+\.\d+\.\d+): changelog, version/.exec(s ?? "");
      if (m) first.set(m[1], h);   // log is newest first: the last one seen is the version bump itself
    }
    return [...first].map(([v, h]) => ({
      version: v, build: Number(execFileSync("git", ["-C", root, "rev-list", "--count", h], { encoding: "utf8" }).trim()),
    })).sort((a, b) => a.build - b.build);
  } catch {
    return [];
  }
}

/**
 * "mac b1234" → "mac 0.28.1"。发版构建有时比发版提交晚一两个提交（release.sh 在它自己的提交之前构建，发版过程中的修复
 * 也算进去，比如 b472 = v0.28.0 之后的 Linux 打包修复），所以取「起始 build ≤ N 的最新版本」。比所有已知发版都小的
 * build 不是我们发的：b1 = 没有 git 的源码包（scripts/build_app.sh 的兜底），几十 = 公开仓库的克隆（一版一个提交）
 * → 「mac 源码构建 bN」（版本未知）。v0.29.1 起 Mac 自己报版本（X-LuluPet-Client），中转直接记「mac 0.29.1」。
 */
export function displayClient(client, macVersions = []) {
  const m = /^mac b(\d+)$/.exec(client);
  if (!m) return client;
  let v = null;
  for (const e of macVersions) if (e.build <= Number(m[1])) v = e.version;
  return v ? `mac ${v}` : macVersions.length ? `mac 源码构建 b${m[1]}` : client;
}
const isOld = (label) => /^(mac|windows|linux) \d/.test(label) && cmpVer(ver(label), OLD_VERSION) <= 0;
/** 不是噜噜的 App / 网页：bot、script …、unknown …、electron(-mac)，以及 v0.29.1 之前的中转记的 other。 */
export const isNonApp = (label) => !/^(mac|windows|linux|web|ios app|android app)\b/.test(label);
const versionOf = (label) => /\b(\d+\.\d+\.\d+)\b/.exec(label)?.[1] ?? null;
const supportsSocket = (label) => /^(web|ios app|android app)/.test(label) || (/^(mac|windows|linux) \d/.test(label) && cmpVer(ver(label), [0, 27, 0]) >= 0);
const platformOf = (label) => { const p = label.split(" ")[0]; return { mac: "Mac", windows: "Windows", linux: "Linux", ios: "iPhone / iPad", android: "安卓", web: "网页版" }[p] ?? "其他"; };

/** 行为分类（内容是加密的：串门、表情、爱心、提醒都在「消息」里，看不出是哪种）。 */
export function category(kind) {
  if (/\.w\.messages$/.test(kind)) return "消息（发 / 删；串门、表情、提醒都在里面）";
  if (/\.w\.presence$/.test(kind)) return "在线心跳";
  if (/\.w\.room$/.test(kind)) return "客厅位置（群）";
  if (/\.w\.read$/.test(kind)) return "已读游标";
  if (/\.w\.tools$/.test(kind)) return "小工具同步";
  if (/\.w\.(devices|push)$/.test(kind)) return "设备 / 推送登记";
  if (/\.w\.(meta|members)$/.test(kind)) return "群资料 / 成员";
  if (/\.w\.wipe$/.test(kind)) return "删除房间数据";
  if (/\.r\./.test(kind)) return "读取";
  if (/^sse\./.test(kind) || /\.sub\./.test(kind)) return "订阅（SSE / 长连接）";
  if (kind === "ws.open") return "建立长连接";
  if (/^ws\./.test(kind)) return "长连接其他帧（ping / 退订 / 坏帧）";
  if (kind === "preflight") return "CORS 预检";
  if (kind === "health") return "健康检查";
  return "无效请求（扫描器等）";
}
const transport = (kind) => (kind.startsWith("ws.") ? "ws" : kind.startsWith("rest.") || kind.startsWith("sse.") ? "old" : "misc");

/** 停用旧版（relay/core/cutoff.js，2026-12-28 起）：Worker 用 403 拒掉的 ≤ 0.25 请求，没进 DO。新中转记成 "cutoff"；更早的中转记成
 * 普通的 4xx，这里按「旧版 + 房间请求 + 4xx」认（停用前旧版的 4xx 每天只有几次，会一起算进来）。 */
export const refusedOld = (label, kind, status) => status === "cutoff" || (status === "4xx" && isOld(label) && /^(rest\.|sse\.|ws\.open$)/.test(kind));
const REFUSED = "旧版被拒后的重试（≤ 0.25，没进 DO）";

/** 一天的计数（{x: {"sec|client|kind|status": n}}）→ 各维度的合计。 */
export function digest(x, macVersions = []) {
  const d = { total: 0, edge: 0, refused: 0, refusedAs4xx: 0, byClient: {}, byPlatform: {}, byCategory: {}, byStatus: {}, bySection: {}, byTransport: {}, clientTransport: {}, clientStatus: {}, kinds: {}, clientKinds: {}, push: {} };
  for (const [k, n] of Object.entries(x ?? {})) {
    const { section, client, kind, status: raw } = parseKey(k);
    // v0.30 (§40): pushes the relay sent ("push.<service>" by status, "push.coalesced"): not client requests
    if (kind.startsWith("push.")) { bump(d.push, `${kind}|${raw}`, n); continue; }
    const label = displayClient(client, macVersions);
    const refused = refusedOld(label, kind, raw), status = refused ? "cutoff" : raw;
    d.total += n;
    if (refused) { d.refused += n; if (raw !== "cutoff") d.refusedAs4xx += n; }
    bump(d.byClient, label, n);
    bump(d.byPlatform, platformOf(label), n);
    bump(d.byCategory, refused ? REFUSED : category(kind), n);   // 被拒的发送不是消息，被拒的心跳不是在线
    bump(d.byStatus, status, n);
    if (status === "2xxedge") d.edge += n;
    bump(d.bySection, section, n);
    bump(d.byTransport, refused ? "misc" : transport(kind), n);
    bump(d.clientTransport, `${label}|${refused ? "misc" : transport(kind)}`, n);
    if (!status.startsWith("2xx")) bump(d.clientStatus, `${label}|${status}`, n);
    if (refused) continue;
    bump(d.kinds, kind, n);
    bump((d.clientKinds[label] ??= {}), kind, n);
  }
  // 计费估算（Workers Paid）：Worker 请求 = 除了长连接帧以外的一切；DO 请求 = 进了 Durable Object 的 HTTP / 升级（不含
  // Worker 自己挡掉的 429memo 和停用的旧版、边缘缓存答的 2xxedge 和无效请求、预检、健康检查）+ 帧 / 20
  let worker = 0, doReq = 0;
  for (const [k, n] of Object.entries(x ?? {})) {
    const { client, kind, status } = parseKey(k);
    if (kind.startsWith("push.")) continue;
    const frame = kind.startsWith("ws.") && kind !== "ws.open";
    if (!frame) worker += n;
    if (frame) doReq += n / 20;
    else if ((kind.startsWith("rest.") || kind.startsWith("sse.") || kind === "ws.open") && status !== "429memo" && status !== "2xxedge" && !refusedOld(displayClient(client, macVersions), kind, status)) doReq += n;
  }
  d.billing = { worker, do: Math.round(doReq) };
  return d;
}
const devicesByLabel = (distinct, macVersions) => {
  const out = {};
  for (const [c, n] of Object.entries(distinct?.devicesByClient ?? {})) bump(out, displayClient(c, macVersions), n);
  return out;
};

/**
 * 报告那天和前 6 天（共 7 天，旧 → 新）的日活设备、活跃房间（配对 + 群）；没有数据的那天是 null。
 * @param {{day: string, byDay: Map<string, object>}} p
 */
export function trendDays({ day, byDay }) {
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(day, -i);
    const e = byDay.get(d);
    const has = !!e && (e.hours > 0 || (e.distinct?.devices ?? 0) > 0);
    const r = e?.distinct?.rooms ?? {};
    out.push({
      day: d, devices: has ? e.distinct?.devices ?? 0 : null, rooms: has ? (r.pairs ?? 0) + (r.groups ?? 0) : null,
      pairs: has ? r.pairs ?? 0 : null, groups: has ? r.groups ?? 0 : null,
    });
  }
  return out;
}

/** 一行小柱状图（▁…█，按这一行的最大值；null → 空格）。 */
export function sparkline(values) {
  const max = Math.max(0, ...values.filter((v) => v !== null));
  return values.map((v) => (v === null ? " " : "▁▂▃▄▅▆▇█"[max ? Math.min(7, Math.floor((v / max) * 7.999)) : 0])).join("");
}

/**
 * 本月用量预估：报告那天和前 6 天里有数据的天，Worker / DO 请求的日均 × 30，对比 PLAN 的含量。
 * → {days, from, rows: [{name, perDay, month, included, over, cost}], cost, edge} 或 null（没有数据）。
 */
export function projection({ day, byDay, macVersions = [], today = null }) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(day, -i);
    const e = byDay.get(d);
    if (e && e.hours > 0) days.push({ d, g: d === day && today ? today : digest(e.x, macVersions) });
  }
  if (!days.length) return null;
  const avg = (f) => days.reduce((a, x) => a + f(x.g), 0) / days.length;
  const row = (name, perDay, included, perMillion) => {
    const month = perDay * 30;
    const over = Math.max(0, month - included);
    return { name, perDay, month, included, over, cost: (over / 1_000_000) * perMillion };
  };
  const rows = [
    row("Worker 请求", avg((g) => g.billing.worker), PLAN.workerIncluded, PLAN.workerPerMillion),
    row("Durable Object 请求", avg((g) => g.billing.do), PLAN.doIncluded, PLAN.doPerMillion),
  ];
  return { days: days.length, from: days[0].d, rows, cost: rows[0].cost + rows[1].cost, edge: avg((g) => g.edge ?? 0) };
}

/**
 * 没认出来的客户端（中转 v0.36.1 起记：标签以 unknown 开头的请求，每天最多 20 种原始 User-Agent，已去掉邮箱 / 网址 / 长 id）
 * → Markdown 行（没有就返回空数组）。
 */
export function unknownClientLines(unknown, total = 0) {
  if (!Array.isArray(unknown) || !unknown.length) return [];
  const cell = (t) => String(t).replace(/\|/g, "¦").replace(/`/g, "'");
  const top = (o, n) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join("、") || "–";
  const L = ["### 没认出来的客户端", "", "| User-Agent（原样，已去掉邮箱 / 网址 / 长 id，≤ 200 字）| 请求 | 占比 | 做什么 | `?c=` 标签 |", "|---|---:|---:|---|---|"];
  for (const e of unknown) L.push(`| \`${cell(e.ua)}\` | ${fmt(e.n)} | ${total ? pct(e.n, total) : "–"} | ${cell(top(e.kinds, 4))} | ${cell(top(e.tags, 3))} |`);
  L.push("", "none = 没带标签；other = 带了但不是「平台-版本号」的格式（内容不记）。每天最多记 20 种，只有计数，没有房间、设备或 IP。", "");
  return L;
}

/**
 * 会被拦 / 被拦的请求从哪来（中转 v0.36.2 起记：每天最多 30 组「标签 + 原因 + 来源网址」；只有浏览器的请求记来源的协议 + 域名，
 * 别的客户端是 "-"；没有 IP、房间、设备）→ Markdown 行（没有就返回空数组）。
 */
export const WHY_TEXT = {
  origin: "浏览器，来源网址不在白名单（多半是自己部署的网页版）",
  "no-origin": "浏览器，没带来源", "null-origin": "浏览器，来源是 null（本地文件 / 沙盒页）",
  bot: "爬虫", script: "命令行 / 脚本", "unknown-client": "认不出的客户端",
};
export function blockedWhyLines(rows, total = 0) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const cell = (t) => String(t).replace(/\|/g, "¦").replace(/`/g, "'");
  const top = (o, n) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join("、") || "–";
  const L = ["### 会被拦 / 被拦的请求从哪来", "", "| 客户端 | 原因 | 来源网址 | 请求 | 占比 | 做什么 |", "|---|---|---|---:|---:|---|"];
  for (const e of rows) L.push(`| ${cell(e.label)} | ${cell(WHY_TEXT[e.reason] ?? e.reason)}（${cell(e.reason)}） | \`${cell(e.origin)}\` | ${fmt(e.n)} | ${total ? pct(e.n, total) : "–"} | ${cell(top(e.kinds, 4))} |`);
  L.push("", "来源网址只记浏览器请求的协议 + 域名（去掉路径和长串）；\"-\" = 不是浏览器；\"(none)\" = 没带 Origin。每天最多 30 组。多半是真用户的话：让他们按 docs/relay-access.md 告诉我们网址，加进 ALLOWED_ORIGINS。", "");
  return L;
}

/**
 * 单台设备量异常：中转的 per-source 统计（GET /_relay/stats 每天的 `sources`）→ 超过中位数 ABNORMAL_FACTOR 倍、且
 * ≥ ABNORMAL_MIN 次的来源（只有前 10 名里的才看得到）。没有这项统计（老中转）→ null。
 */
export function abnormalSources(sources, macVersions = []) {
  if (!sources || !sources.count) return null;
  const median = Math.max(1, sources.median ?? 0);
  const flagged = (sources.top ?? []).filter((t) => t.n >= ABNORMAL_FACTOR * median && t.n >= ABNORMAL_MIN).map((t) => {
    const client = displayClient(t.client, macVersions);
    const [kind, kn] = sorted(t.kinds ?? {})[0] ?? ["–", 0];
    return { h: t.h ?? null, client, n: t.n, times: t.n / median, main: kind === "–" ? "–" : `${kind}（${category(kind)}，${pct(kn, t.n)}）` };
  });
  return { count: sources.count, median: sources.median, p90: sources.p90, max: sources.max, hist: sources.hist ?? {}, flagged };
}

/** 最新发布版本：仓库 VERSION 文件 + assets/changelog.json 里的发布日期（读不到 → null）。 */
export function latestRelease(root = ROOT) {
  try {
    const version = readFileSync(join(root, "VERSION"), "utf8").trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
    let date = null;
    try { date = JSON.parse(readFileSync(join(root, "assets", "changelog.json"), "utf8")).find((e) => e.version === version)?.date ?? null; } catch { /* no changelog */ }
    return { version, date };
  } catch {
    return null;
  }
}

/**
 * 一天的升级采用：每个平台「最新版设备 / 报告了版本的设备」。版本未知（网页 / 安卓没报版本、Mac 源码构建 bN、0.0.0 之类的
 * 开发构建）不进分母，单独记在 unknown。≥ 最新版算最新（开发中的更新版本也算）。不是噜噜 App 的来源（bot、script、iOS）不算。
 * → {platforms: {mac: {latest, known, unknown}…}, latest, known, unknown, old}
 */
export function adoptionOfDay(distinct, latestVersion, macVersions = []) {
  const out = { platforms: {}, latest: 0, known: 0, unknown: 0, old: 0 };
  for (const [key] of ADOPTION_PLATFORMS) out.platforms[key] = { latest: 0, known: 0, unknown: 0 };
  for (const [label, n] of Object.entries(devicesByLabel(distinct, macVersions))) {
    const plat = label.split(" ")[0];
    if (isNonApp(label) || !out.platforms[plat]) continue;
    const v = versionOf(label);
    const e = out.platforms[plat];
    if (!v || v === "0.0.0") { e.unknown += n; out.unknown += n; continue; }
    e.known += n; out.known += n;
    if (cmpVer(ver(v), ver(latestVersion)) >= 0) { e.latest += n; out.latest += n; }
    if (isOld(label)) out.old += n;
  }
  return out;
}

/**
 * 「升级采用」：最新版的各平台采用率、发布后第几天、7 天趋势（最新版占比、≤ 0.25 占比）、自动建议。
 * 没有 release / 没有数据 → 只返回 null / {empty: true}。
 */
export function upgradeAdoption({ day, byDay, todayDistinct, latest, macVersions = [] }) {
  if (!latest?.version) return null;
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(day, -i);
    const e = byDay.get(d);
    const distinct = d === day ? todayDistinct : e?.distinct;
    const has = (d === day || (!!e && (e.hours > 0 || (e.distinct?.devices ?? 0) > 0))) && !!distinct && (distinct.devices ?? 0) > 0;
    days.push({ day: d, a: has ? adoptionOfDay(distinct, latest.version, macVersions) : null });
  }
  const cur = days[days.length - 1].a;
  const since = latest.date ? Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${latest.date}T00:00:00Z`)) / 86_400_000) : null;
  const share = (a, f) => (a && a.known ? f(a) / a.known : null);
  const trend = {
    latest: days.map((x) => ({ day: x.day, v: share(x.a, (a) => a.latest) })),
    old: days.map((x) => ({ day: x.day, v: share(x.a, (a) => a.old) })),
  };
  const out = { version: latest.version, date: latest.date, since, cur, trend, tip: null };
  if (cur && cur.known) {
    const latestShare = cur.latest / cur.known, oldShare = cur.old / cur.known;
    const reasons = [];
    if (since !== null && since >= LATEST_SHARE_AFTER_DAYS && latestShare < LATEST_SHARE_MIN) reasons.push(`发布 ${since} 天了，最新版才 ${pct(cur.latest, cur.known)}（< ${Math.round(LATEST_SHARE_MIN * 100)}%）`);
    if (oldShare > OLD_SHARE_MAX) reasons.push(`≤ 0.25 的旧客户端占 ${pct(cur.old, cur.known)}（> ${Math.round(OLD_SHARE_MAX * 100)}%）`);
    if (reasons.length) out.tip = `建议在评论区发一条升级提醒：${reasons.join("；")}。`;
  }
  return out;
}

// ---- 格式 ----

const fmt = (n) => (n === null || n === undefined || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("en-US"));
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "–");
function delta(cur, prev) {
  if (prev === null || prev === undefined) return "–";
  const d = cur - prev;
  const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
  return `${sign}${fmt(Math.abs(d))}${prev ? `（${sign}${Math.abs((100 * d) / prev).toFixed(1)}%）` : ""}`;
}
const sorted = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);

// ---- 报告 ----

/**
 * 获批的第三方 App 的当天数字：一行一个 App（标签 `app <id>`，也包括名单里今天没来的）。served = 照常服务的请求（不含长连接的帧、
 * 超额被拒、被挡），over = 超额被拒的次数，kinds = 最多的 3 种请求。和 StatsStore.appTotals（额度判断用的）口径一致。
 */
export function approvedAppRows(x, apps = []) {
  const by = new Map();
  const row = (id) => { if (!by.has(id)) by.set(id, { id, served: 0, over: 0, kindCount: {} }); return by.get(id); };
  for (const [k, n] of Object.entries(x ?? {})) {
    const { client, kind, status } = parseKey(k);
    if (!client.startsWith("app ")) continue;
    const r = row(client.slice(4));
    if (status === "overquota") { r.over += n; continue; }
    if (status === "blocked" || status === "wouldblock" || (kind.startsWith("ws.") && kind !== "ws.open")) continue;
    r.served += n;
    bump(r.kindCount, kind, n);
  }
  const meta = new Map((Array.isArray(apps) ? apps : []).map((a) => [a.id, a]));
  for (const id of meta.keys()) row(id);
  return [...by.values()].map((r) => ({
    id: r.id, name: meta.get(r.id)?.name ?? null, limit: meta.get(r.id)?.dailyLimit ?? null, revoked: !!meta.get(r.id)?.revoked,
    served: r.served, over: r.over, kinds: Object.entries(r.kindCount).sort((a, b) => b[1] - a[1]).slice(0, 3),
  })).sort((a, b) => b.served - a.served || a.id.localeCompare(b.id));
}

/**
 * @param {object} p
 * @param {string} p.day                 报告的那天（北京时间）
 * @param {object} p.dayData             GET /_relay/stats?day=<day>
 * @param {object} p.daysData            GET /_relay/stats?days=8&until=<day>（那天 + 前 7 天）
 * @param {object[]} [p.feedback]        新收到的反馈（GET /_relay/feedback）
 * @param {object[]} [p.followups]       新的追问（同一个回答里的 followups，§51）
 * @param {object[]} [p.macVersions]
 * @returns {{markdown: string, summary: string[]}}
 */
export function buildReport({ day, dayData, daysData, feedback = [], followups = [], macVersions = [], latest = latestRelease(), apps = [] }) {
  const daysList = daysData?.days ?? [];
  const byDay = new Map(daysList.map((d) => [d.day, d]));
  const today = byDay.get(day) ?? { x: {}, distinct: dayData?.distinct ?? {} };
  const prev = byDay.get(addDays(day, -1)) ?? null;
  const week = daysList.filter((d) => d.day < day && d.day >= addDays(day, -7) && d.hours > 0);
  const D = digest(today.x, macVersions);
  const P = prev && prev.hours > 0 ? digest(prev.x, macVersions) : null;
  const W = week.map((d) => ({ d, g: digest(d.x, macVersions) }));
  const avg = (f) => (W.length ? W.reduce((a, w) => a + f(w.d, w.g), 0) / W.length : null);
  const dist = today.distinct ?? {};
  const rooms = (x) => (x?.rooms?.pairs ?? 0) + (x?.rooms?.groups ?? 0);
  const messages = (g) => g.byCategory["消息（发 / 删；串门、表情、提醒都在里面）"] ?? 0;
  const errors = (g) => (g.total ? sum(Object.fromEntries(Object.entries(g.byStatus).filter(([s]) => !s.startsWith("2xx") && s !== "3xx" && s !== "blocked" && s !== "wouldblock" && s !== "overquota" && s !== "cutoff"))) : 0);
  const wouldblock = (g) => g.byStatus.wouldblock ?? 0;   // 观察模式（BLOCK_UNOFFICIAL_CLIENTS = "report"）：照常服务，只记「如果开了会挡」
  const blocked = (g) => g.byStatus.blocked ?? 0;   // 只供官方客户端（BLOCK_UNOFFICIAL_CLIENTS）：被 403 挡掉的非官方请求，不算「出错」
  const throttled = (g) => sum(Object.fromEntries(Object.entries(g.byStatus).filter(([s]) => s.startsWith("429"))));

  const L = [];
  L.push(`# 噜噜中转日报 · ${day}（北京时间）`, "");
  L.push(`> 只有汇总数字：中转不存内容（本来就是端到端加密的）、不存 IP、不存房间 / 设备 id。设备和房间按「当天随机盐的 HMAC」去重，盐两天后删掉，所以**跨天认不出同一台设备**——「比昨天多」只是数量差，不是新用户数。`);
  if (!dist.final && dist.devices !== undefined) L.push(`> 去重数字来自当天还没删的哈希（${day} 的盐 ${addDays(day, 2)} 删）。`);
  L.push("");

  L.push("## 概览", "", "| 指标 | 当天 | 比前一天 | 前 7 天平均 |", "|---|---:|---:|---:|");
  const row = (name, cur, prevV, avgV) => L.push(`| ${name} | ${fmt(cur)} | ${delta(cur, prevV)} | ${fmt(avgV)} |`);
  row("日活设备", dist.devices ?? 0, prev ? prev.distinct?.devices ?? 0 : null, avg((d) => d.distinct?.devices ?? 0));
  row("活跃房间（配对 + 群）", rooms(dist), prev ? rooms(prev.distinct) : null, avg((d) => rooms(d.distinct)));
  row("　其中配对", dist.rooms?.pairs ?? 0, prev ? prev.distinct?.rooms?.pairs ?? 0 : null, avg((d) => d.distinct?.rooms?.pairs ?? 0));
  row("　其中群", dist.rooms?.groups ?? 0, prev ? prev.distinct?.rooms?.groups ?? 0 : null, avg((d) => d.distinct?.rooms?.groups ?? 0));
  row("请求 + 长连接帧", D.total, P?.total ?? null, avg((_, g) => g.total));
  row("消息写入", messages(D), P ? messages(P) : null, avg((_, g) => messages(g)));
  row("出错（4xx / 429 / 5xx）", errors(D), P ? errors(P) : null, avg((_, g) => errors(g)));
  row("拦下的非官方请求（403）", blocked(D), P ? blocked(P) : null, avg((_, g) => blocked(g)));
  if (D.refused || P?.refused) row("旧版被拒（≤ 0.25 已停用，403）", D.refused, P?.refused ?? null, avg((_, g) => g.refused));
  if (wouldblock(D) || P && wouldblock(P)) row("非官方请求（观察模式，没拦）", wouldblock(D), P ? wouldblock(P) : null, avg((_, g) => wouldblock(g)));
  row("估算 Worker 请求", D.billing.worker, P?.billing.worker ?? null, avg((_, g) => g.billing.worker));
  row("估算 Durable Object 请求", D.billing.do, P?.billing.do ?? null, avg((_, g) => g.billing.do));
  if (D.refusedAs4xx) L.push("", "「活跃房间」可能还含只有旧版在重试的房间：这版中转还没把被拒的旧版分开记。");
  L.push("", `每台活跃设备每天约 ${fmt((D.total - D.refused) / Math.max(1, dist.devices ?? 0))} 次请求 / 帧${D.refused ? "（不含旧版被拒的）" : ""}。`, "");

  // 最近 7 天（日活、房间）
  const trend7 = trendDays({ day, byDay });
  L.push("## 最近 7 天", "", "| 日期 | 日活设备 | 活跃房间 | 配对 | 群 |", "|---|---:|---:|---:|---:|");
  for (const t of trend7) L.push(`| ${t.day.slice(5)}${t.day === day ? "（当天）" : ""} | ${fmt(t.devices)} | ${fmt(t.rooms)} | ${fmt(t.pairs)} | ${fmt(t.groups)} |`);
  L.push("", "```");
  for (const [name, f] of [["日活设备", "devices"], ["活跃房间", "rooms"], ["　配对　", "pairs"], ["　群　　", "groups"]]) {
    L.push(`${name}  ${sparkline(trend7.map((t) => t[f]))}  ${trend7.map((t) => (t[f] === null ? "–" : fmt(t[f]))).join(" → ")}`);
  }
  L.push("```", "（没有数据的那天是「–」；跨天的设备 / 房间不能对应，见上面的说明。）", "");

  // 本月用量预估
  const proj = projection({ day, byDay, macVersions, today: D });
  L.push("## 本月用量预估（Workers Paid）", "");
  if (!proj) L.push("（最近 7 天没有数据，算不出来）", "");
  else {
    L.push(`按最近 ${proj.days} 天（${proj.from.slice(5)} – ${day.slice(5)}）的日均 × 30：`, "",
      "| | 日均 | 预计每月 | 每月含量 | 预计超出 | 估算超额费用 |", "|---|---:|---:|---:|---:|---:|");
    for (const r of proj.rows) L.push(`| ${r.name} | ${fmt(r.perDay)} | ${fmt(r.month)} | ${fmt(r.included)} | ${r.over > 0 ? fmt(r.over) : "0"}（${pct(r.month, r.included)}） | $${r.cost.toFixed(2)} |`);
    L.push("", `合计超额约 **$${proj.cost.toFixed(2)} / 月**（另加 Workers Paid 月费）。单价是 list price：Worker $${PLAN.workerPerMillion} / 百万、DO $${PLAN.doPerMillion} / 百万，**请在 Cloudflare 后台（Workers & Pages → Plans）核对**。估算不含 RelayStats 自己的请求和 DO 时长 / 存储。` +
      (proj.edge ? ` 边缘缓存最近 ${proj.days} 天日均省下 ${fmt(proj.edge)} 个 DO 请求（Worker 请求照算）。` : ""), "");
  }
  // v0.30 (§40): Web Push sent by the rooms' objects (each one = an outbound fetch, not a Worker / DO request)
  const pushes = Object.entries(D.push ?? {});
  if (pushes.length) {
    const sent = sum(Object.fromEntries(pushes.filter(([k]) => !k.startsWith("push.coalesced"))));
    const ok = sum(Object.fromEntries(pushes.filter(([k]) => k.endsWith("|2xx"))));
    L.push(`网页推送：发出 ${fmt(sent)} 条（成功 ${pct(ok, sent)}），${pushes.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} ${fmt(n)}`).join("，")}。`, "");
  }

  // 平台与版本
  const devs = devicesByLabel(dist, macVersions);
  const devPlat = {};
  for (const [l, n] of Object.entries(devs)) bump(devPlat, platformOf(l), n);
  L.push("## 平台与版本", "", "| 平台 | 设备 | 请求占比 |", "|---|---:|---:|");
  const plats = new Set([...Object.keys(D.byPlatform), ...Object.keys(devPlat)]);
  for (const p of [...plats].sort((a, b) => (D.byPlatform[b] ?? 0) - (D.byPlatform[a] ?? 0))) L.push(`| ${p} | ${fmt(devPlat[p] ?? 0)} | ${pct(D.byPlatform[p] ?? 0, D.total)} |`);
  L.push("", "| 客户端（版本） | 设备 | 请求 | 占比 | 每台设备 | 走长连接 |", "|---|---:|---:|---:|---:|---:|");
  const labels = new Set([...Object.keys(D.byClient), ...Object.keys(devs)]);
  for (const l of [...labels].sort((a, b) => (D.byClient[b] ?? 0) - (D.byClient[a] ?? 0))) {
    const n = D.byClient[l] ?? 0;
    const ws = D.clientTransport[`${l}|ws`] ?? 0;
    const flag = isOld(l) ? " ⚠️旧版" : "";
    L.push(`| ${l}${flag} | ${fmt(devs[l] ?? 0)} | ${fmt(n)} | ${pct(n, D.total)} | ${devs[l] ? fmt(n / devs[l]) : "–"} | ${pct(ws, n)} |`);
  }
  const oldReq = sum(Object.fromEntries(Object.entries(D.byClient).filter(([l]) => isOld(l))));
  const oldDev = sum(Object.fromEntries(Object.entries(devs).filter(([l]) => isOld(l))));
  L.push("", `旧版（≤ 0.25）：${fmt(oldDev)} 台设备（${pct(oldDev, dist.devices ?? 0)}），占请求 ${pct(oldReq, D.total)}。` +
    (macVersions.length ? "" : " （没找到 git 发版记录，Mac 只显示 build 号。）"), "");

  // 按版本（各平台合在一起）
  const byVer = {};
  for (const l of labels) {
    if (isNonApp(l)) continue;
    const v = versionOf(l) ?? "版本未知";
    const e = (byVer[v] ??= { req: 0, dev: 0, plats: new Set(), old: false });
    e.req += D.byClient[l] ?? 0;
    e.dev += devs[l] ?? 0;
    e.plats.add(platformOf(l));
    e.old ||= isOld(l);
  }
  L.push("### 按版本", "", "| 版本 | 平台 | 设备 | 请求 | 占比 | 每台设备 |", "|---|---|---:|---:|---:|---:|");
  for (const v of Object.keys(byVer).sort((a, b) => (a === "版本未知") - (b === "版本未知") || cmpVer(ver(b), ver(a)))) {
    const e = byVer[v];
    L.push(`| ${v}${e.old ? " ⚠️旧版" : ""} | ${[...e.plats].join("、")} | ${fmt(e.dev)} | ${fmt(e.req)} | ${pct(e.req, D.total)} | ${e.dev ? fmt(e.req / e.dev) : "–"} |`);
  }
  L.push("", "「版本未知」= 还没报版本的网页 / 安卓 / iOS（v0.29.1 起长连接会带上版本）和 Mac 源码构建。", "");

  // 旧版占比趋势
  const trend = [...daysList].filter((d) => d.hours > 0 && d.day <= day).sort((a, b) => (a.day < b.day ? -1 : 1)).map((d) => {
    const g = d.day === day ? D : digest(d.x, macVersions);
    const dv = devicesByLabel(d.distinct, macVersions);
    const oReq = sum(Object.fromEntries(Object.entries(g.byClient).filter(([l]) => isOld(l))));
    const oDev = sum(Object.fromEntries(Object.entries(dv).filter(([l]) => isOld(l))));
    return { day: d.day, req: g.total ? oReq / g.total : 0, dev: (d.distinct?.devices ?? 0) ? oDev / d.distinct.devices : 0 };
  });
  if (trend.length) {
    const bar = (f) => "▁▂▃▄▅▆▇█"[Math.min(7, Math.floor(f * 8))];
    L.push(`旧版占比趋势（请求）：${trend.map((t) => bar(t.req)).join("")}  ${trend.map((t) => `${t.day.slice(5)} ${pct(t.req, 1)}`).join(" · ")}`);
    L.push(`旧版占比趋势（设备）：${trend.map((t) => bar(t.dev)).join("")}  ${trend.map((t) => `${t.day.slice(5)} ${pct(t.dev, 1)}`).join(" · ")}`, "");
  }

  // 升级采用
  const ad = upgradeAdoption({ day, byDay, todayDistinct: dist, latest, macVersions });
  if (ad) {
    const bar = (f) => (f === null ? "·" : "▁▂▃▄▅▆▇█"[Math.min(7, Math.floor(f * 8))]);
    const line = (t) => `${t.map((x) => bar(x.v)).join("")}  ${t.map((x) => `${x.day.slice(5)} ${x.v === null ? "–" : pct(x.v, 1)}`).join(" · ")}`;
    L.push("## 升级采用", "");
    const when = ad.since === null ? "（没有发布日期）" : ad.since < 0 ? `（发布日 ${ad.date} 在报告日之后，还没发布）` : ad.since === 0 ? `（${ad.date} 发布，今天是发布当天，第 0 天）` : `（${ad.date} 发布，已 ${ad.since} 天）`;
    L.push(`最新版 **${ad.version}**${when}。只数报了版本的设备；「版本未知」（网页 / 安卓没报版本、Mac 源码构建、0.0.0 开发构建）不进分母，单独列出。`, "");
    if (!ad.cur) L.push("（当天没有设备数据）", "");
    else {
      L.push("| 平台 | 最新版设备 | 报了版本的设备 | 占比 | 版本未知 |", "|---|---:|---:|---:|---:|");
      for (const [key, name] of ADOPTION_PLATFORMS) {
        const e = ad.cur.platforms[key];
        L.push(`| ${name} | ${fmt(e.latest)} | ${fmt(e.known)} | ${pct(e.latest, e.known)} | ${fmt(e.unknown)} |`);
      }
      L.push(`| **合计** | ${fmt(ad.cur.latest)} | ${fmt(ad.cur.known)} | ${pct(ad.cur.latest, ad.cur.known)} | ${fmt(ad.cur.unknown)} |`, "");
      L.push(`最新版占比 7 天趋势：${line(ad.trend.latest)}`);
      L.push(`≤ 0.25（没有退避的旧客户端）：${fmt(ad.cur.old)} 台，占 ${pct(ad.cur.old, ad.cur.known)}；7 天趋势：${line(ad.trend.old)}`, "");
      L.push(ad.tip ? `**${ad.tip}**` : "升级进度没有触发提醒阈值。", "");
    }
  }

  // 不是 App 的请求（v0.29.1 之前都叫 other）
  const nonApp = [...labels].filter(isNonApp).sort((a, b) => (D.byClient[b] ?? 0) - (D.byClient[a] ?? 0));
  if (nonApp.length) {
    L.push("### 不是噜噜 App 的请求（以前的 other）", "", "| 来源 | 设备 | 请求 | 占比 | 主要在做什么 |", "|---|---:|---:|---:|---|");
    const what = { bot: "爬虫 / 扫描器", "unknown empty": "没有 User-Agent", "unknown cfnetwork": "别的 Apple 程序", "unknown socket": "统计开启前就连着的长连接", unknown: "认不出", other: "旧中转没细分", "electron-mac": "Mac 上跑的 Windows 版", electron: "认不出系统的 Electron" };
    for (const l of nonApp) {
      const top = sorted(D.clientKinds[l] ?? {}).slice(0, 3).map(([k, n]) => `${k} ${pct(n, D.byClient[l])}`).join("、");
      L.push(`| ${l}${what[l] ? `（${what[l]}）` : l.startsWith("script") ? "（脚本 / 命令行）" : ""} | ${fmt(devs[l] ?? 0)} | ${fmt(D.byClient[l] ?? 0)} | ${pct(D.byClient[l] ?? 0, D.total)} | ${top || "–"} |`);
    }
    L.push("", "有设备数的来源一定写过在线心跳（带 device），多半是没认出来的 App 版本，值得看一眼。");
    // v0.29.0 的中转：一条 socket 的帧用的是 Durable Object 那边看到的 User-Agent；`other` 里几乎全是 ws.* 帧、却没有
    // ws.open（升级在 Worker 那边按 UA 认出来了）→ 是 DO 那边没拿到 UA，不是陌生客户端（v0.29.1 起 Worker 把标签传过去）。
    for (const l of nonApp.filter((l) => l === "other" || l === "unknown socket")) {
      const k = D.clientKinds[l] ?? {};
      const frames = sum(Object.fromEntries(Object.entries(k).filter(([kind]) => kind.startsWith("ws.") && kind !== "ws.open")));
      if (frames / Math.max(1, D.byClient[l] ?? 0) > 0.5 && !k["ws.open"]) {
        L.push(`「${l}」${pct(frames, D.byClient[l])} 是长连接的帧、没有一次 ws.open：是已经认出来的客户端的 socket（统计开启前连上的，或者 Durable Object 那边没拿到 User-Agent），不是陌生程序。`);
      }
    }
    L.push("");
  }

  L.push(...unknownClientLines(today.unknown ?? dayData?.unknown, D.total));
  L.push(...blockedWhyLines(today.blockedWhy ?? dayData?.blockedWhy, D.total));

  // 小工具同步（眼药水设置 / 当天打卡）走 REST 的读
  const toolsReads = Object.fromEntries(Object.entries(D.clientKinds).map(([l, k]) => [l, k["rest.r.tools"] ?? 0]).filter(([, n]) => n > 0));
  const activeHours = Math.max(1, today.hours ?? Object.keys(dayData?.hours ?? {}).length);
  if (Object.keys(toolsReads).length) {
    L.push("### 小工具读取（REST GET …/tools/…）", "", `共 ${fmt(sum(toolsReads))} 次（${pct(sum(toolsReads), D.total)}），按 ${activeHours} 个有数据的小时算：`, "",
      "| 客户端 | 次数 | 每台设备每小时 |", "|---|---:|---:|");
    for (const [l, n] of sorted(toolsReads).slice(0, 8)) L.push(`| ${l}${isOld(l) ? " ⚠️旧版" : ""} | ${fmt(n)} | ${devs[l] ? (n / devs[l] / activeHours).toFixed(1) : "–"} |`);
    const edgeTools = D.edge;   // only tools reads are ever answered from the edge cache
    L.push("", `其中 **${fmt(edgeTools)} 次（${pct(edgeTools, sum(toolsReads))}）由 Worker 的边缘缓存直接回答**（只对 ≤ 0.25 的 Windows / Linux，60 秒窗口（热设备 120 秒），没进 DO；docs/upgrade-compat.md §42）。`);
    L.push("", "约定：设置每 30 分钟读一次（≤ 0.25 每 10 分钟），提醒气泡开着时每分钟读一次当天打卡；Mac ≤ 0.29.0 每 10 分钟走 REST，v0.29.1 起走长连接（不再出现在这里）。", "");
  }

  // 单台设备量异常
  const ab = abnormalSources(today.sources ?? dayData?.sources ?? null, macVersions);
  if (ab) {
    L.push("## 单台设备的请求量", "", `来源 = 同一个房间里的同一个客户端版本（大多数时候就是一台设备；按当天的随机盐哈希，跨天认不出）。共 ${fmt(ab.count)} 个来源，` +
      `每个来源一天的请求 + 帧：中位数 ${fmt(ab.median)}、p90 ${fmt(ab.p90)}、最多 ${fmt(ab.max)}。分布：${Object.entries(ab.hist).map(([k, n]) => `${k} 次 ${fmt(n)} 个`).join("，")}。`, "");
    if (ab.flagged.length) {
      L.push(`⚠️ **${ab.flagged.length} 个来源超过中位数的 ${ABNORMAL_FACTOR} 倍**（且 ≥ ${fmt(ABNORMAL_MIN)} 次 / 天）：`, "",
        "| 来源 | 客户端 | 请求 + 帧 | 每小时 | 中位数的倍数 | 占全部 | 主要在做什么 |", "|---|---|---:|---:|---:|---:|---|");
      for (const f of ab.flagged) {
        L.push(`| ${f.h ? `#${f.h}` : "–"} | ${f.client}${isOld(f.client) ? " ⚠️旧版" : ""} | ${fmt(f.n)} | ${fmt(f.n / activeHours)} | ${f.times.toFixed(0)}× | ${pct(f.n, D.total)} | ${f.main} |`);
      }
      L.push("", "多半是某个版本的循环没有退避（≤ 0.25 没有），或者一直开着某个界面；按客户端版本找原因，或者请这台设备升级。");
    } else L.push(`没有超过中位数 ${ABNORMAL_FACTOR} 倍的来源。`);
    L.push("");
  }

  // 行为
  L.push("## 行为分布", "", "| 做什么 | 次数 | 占比 | 每台设备 | 比前一天 |", "|---|---:|---:|---:|---:|");
  for (const [c, n] of sorted(D.byCategory)) L.push(`| ${c} | ${fmt(n)} | ${pct(n, D.total)} | ${fmt(n / Math.max(1, dist.devices ?? 0))} | ${delta(n, P ? P.byCategory[c] ?? 0 : null)} |`);
  L.push("", `配对 ${pct(D.bySection.pairs ?? 0, D.total)}、群 ${pct(D.bySection.groups ?? 0, D.total)}（其余是预检、健康检查、无效请求）。`, "");

  // 长连接
  const ws = D.byTransport.ws ?? 0, old = D.byTransport.old ?? 0;
  L.push("## 长连接 vs 老方式", "", `- 长连接（WebSocket，v0.27 起）：${fmt(ws)}（${pct(ws, ws + old)}）`,
    `- 老方式（REST 轮询 / 写 + SSE）：${fmt(old)}（${pct(old, ws + old)}）`);
  let capableOld = 0, capable = 0;
  for (const [k, n] of Object.entries(D.clientTransport)) {
    const [l, t] = k.split("|");
    if (!supportsSocket(l) || t === "misc") continue;
    capable += n;
    if (t === "old") capableOld += n;
  }
  L.push(`- 支持长连接的客户端里仍走老方式的：${pct(capableOld, capable)}（被代理拦了 WebSocket、回退中，或网页版的老页面）`, "");

  // 高峰
  const hourly = Array.from({ length: 24 }, (_, h) => sum(dayData?.hours?.[h]?.x ?? {}));
  const max = Math.max(1, ...hourly);
  const top = hourly.map((n, h) => [h, n]).sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, n]) => n > 0);
  L.push("## 高峰时段（北京时间）", "", top.length ? `最忙：${top.map(([h, n]) => `${String(h).padStart(2, "0")}:00（${pct(n, D.total)}）`).join("、")}` : "（没有数据）", "", "```");
  for (let h = 0; h < 24; h++) L.push(`${String(h).padStart(2, "0")}  ${"█".repeat(Math.round((30 * hourly[h]) / max)).padEnd(30)} ${fmt(hourly[h])}`);
  L.push("```", "");

  // 错误与限速
  const st = D.byStatus;
  L.push("## 错误与限速", "", "| 状态 | 次数 | 占比 | 说明 |", "|---|---:|---:|---|");
  const expl = {
    "2xx": "成功", "3xx": "跳转", "4xx": "规则拒绝 / 不存在 / 412 抢位", "429": "某条消息桶、群位置桶",
    "429streams": "房间的长连接数满了（已清掉失联的还是满）", "429subs": "一条 socket 订阅太多",
    "429room": "房间请求桶空了", "429writes": "房间写入桶空了", "429memo": "Worker 自己重复的 429（没进 DO）", "5xx": "中转出错 / 超额",
    "wouldblock": "非官方客户端，观察模式下照常服务、只计数（打开 \"1\" 才会 403）",
    "overquota": "获批的第三方 App 超过当天额度，被 429 挡掉（没进 DO）",
    "cutoff": "已停用的旧版（≤ 0.25），被 403 挡掉（没进 DO），会一直重试到升级或退出",
    "blocked": "非官方客户端，被 403 挡掉（没进 DO；别的 App / 脚本 / 别人的网页）",
    "2xxedge": "成功，Worker 边缘缓存回答（旧版的小工具读取，没进 DO）",
  };
  for (const [s, n] of sorted(st)) L.push(`| ${s} | ${fmt(n)} | ${pct(n, D.total)} | ${expl[s] ?? ""} |`);
  const worst = sorted(Object.fromEntries(Object.entries(D.clientStatus).filter(([k]) => k.split("|")[1].startsWith("429"))))
    .reduce((acc, [k, n]) => { bump(acc, k.split("|")[0], n); return acc; }, {});
  const w3 = sorted(worst).slice(0, 3);
  const blockedBy = sorted(Object.entries(D.clientStatus).filter(([k]) => ["blocked", "wouldblock"].includes(k.split("|")[1]))
    .reduce((acc, [k, n]) => { bump(acc, k.split("|")[0], n); return acc; }, {}));   // 所有标签，不只前几个
  if (blockedBy.length) L.push("", `${blocked(D) ? "被挡掉" : "（观察模式）会被挡掉"}的非官方请求 ${fmt(blocked(D) + wouldblock(D))}（${pct(blocked(D) + wouldblock(D), D.total)}），最多的：${blockedBy.map(([l, n]) => `${l} ${fmt(n)}`).join("、")}`);
  if (w3.length) L.push("", `429 最多的客户端：${w3.map(([l, n]) => `${l} ${fmt(n)}（${pct(n, throttled(D))}）`).join("、")}`);
  L.push("");

  // 获批的第三方 App（docs/relay-access.md, §50）：标签 `app <id>`；额度来自 ~/LuluPet-keys/approved-apps.json（没有就只显示请求数）
  const appRows = approvedAppRows(today.x, apps);
  if (appRows.length) {
    L.push("## 获批的第三方 App", "", "| App | 请求 | 占额度 | 超额被拒 | 主要请求 |", "|---|---:|---:|---:|---|");
    for (const r of appRows) {
      const quota = r.limit ? `${pct(r.served, r.limit)}（上限 ${fmt(r.limit)}）${r.served >= r.limit ? " ⚠️" : ""}` : "–";
      L.push(`| ${r.id}${r.name && r.name !== r.id ? `（${r.name}）` : ""}${r.revoked ? " 已撤销" : ""} | ${fmt(r.served)} | ${quota} | ${fmt(r.over)} | ${r.kinds.map(([k, n]) => `${k} ${fmt(n)}`).join("、") || "–"} |`);
    }
    L.push("");
  }

  // 国家 / 地区
  const cc = {};
  for (const h of Object.values(dayData?.hours ?? {})) for (const [k, n] of Object.entries(h.cc ?? {})) bump(cc, k, n);
  if (Object.keys(cc).length) {
    const all = sum(cc);
    const t5 = sorted(cc).slice(0, 5);
    L.push("## 国家 / 地区（按请求，Cloudflare 判断）", "", t5.map(([k, n]) => `${k} ${pct(n, all)}`).join(" · ") + (sorted(cc).length > 5 ? " · 其他 " + pct(all - sum(Object.fromEntries(t5)), all) : ""), "");
  }

  // 建议
  const tips = suggestions({ D, P, dist, devs, oldReq, oldDev, capableOld, capable, macVersions, activeHours, abnormal: ab, projected: proj });
  L.push("## 优化建议（按数据自动给出）", "");
  tips.forEach((t, i) => L.push(`${i + 1}. ${t}`));
  L.push("");

  // 反馈
  L.push("## 新收到的反馈", "");
  if (!feedback.length) L.push("（没有新的反馈）");
  const CAT = { bug: "🐞 问题", idea: "💡 建议", praise: "❤️ 表扬", other: "💬 其他" };
  for (const f of feedback) {
    const when = new Date(f.ts + TZ_OFFSET_MS).toISOString().slice(5, 16).replace("T", " ");
    L.push(`- **${CAT[f.category] ?? f.category}** · ${f.platform} ${f.version} · ${when}${f.country ? ` · ${f.country}` : ""}${f.contact ? ` · 联系方式：${f.contact}` : ""} · \`${f.id}\` · ${f.canReply ? "可回复" : "不可回复"}${f.replies?.length ? ` · 已回复 ${f.replies.length}` : ""}`);
    for (const line of String(f.text).split("\n")) L.push(`  > ${line}`);
  }
  if (followups.length) {
    L.push("", "### 新的追问", "");
    for (const m of followups) {
      const when = new Date(m.ts + TZ_OFFSET_MS).toISOString().slice(5, 16).replace("T", " ");
      L.push(`- \`${m.id}\` · ${when} · 原来那条：${String(m.itemText).replace(/\s+/g, " ").slice(0, 60)}`);
      for (const line of String(m.text).split("\n")) L.push(`  > ${line}`);
    }
  }
  L.push("", `---`, `生成：scripts/relay_daily_report.mjs · 数据：/_relay/stats（北京时间 ${day}）`);

  const summary = [
    `噜噜中转 ${day}：日活设备 ${fmt(dist.devices ?? 0)}（${delta(dist.devices ?? 0, prev ? prev.distinct?.devices ?? 0 : null)}），活跃房间 ${fmt(rooms(dist))}（配对 ${fmt(dist.rooms?.pairs ?? 0)} / 群 ${fmt(dist.rooms?.groups ?? 0)}）`,
    `请求 + 帧 ${fmt(D.total)}，长连接 ${pct(ws, ws + old)}，429 ${pct(throttled(D), D.total)}，5xx ${pct(st["5xx"] ?? 0, D.total)}；估算 Worker ${fmt(D.billing.worker)} / DO ${fmt(D.billing.do)}`,
    `旧版（≤ 0.25）占请求 ${pct(oldReq, D.total)}；新反馈 ${feedback.length} 条` + (followups.length ? `，新追问 ${followups.length} 条` : "") + (ab?.flagged.length ? `；⚠️ ${ab.flagged.length} 个来源请求量异常` : ""),
    ...(proj ? [`本月预估：Worker ${fmt(proj.rows[0].month)} / ${fmt(PLAN.workerIncluded)}，DO ${fmt(proj.rows[1].month)} / ${fmt(PLAN.doIncluded)}，超额约 $${proj.cost.toFixed(2)}`] : []),
    ...(tips.length ? [`建议：${tips[0].replace(/\*\*/g, "").slice(0, 120)}`] : []),
  ];
  return { markdown: L.join("\n") + "\n", summary };
}

/** 规则式建议（按影响排序，最多 4 条）。 */
export function suggestions({ D, P = null, dist, devs, oldReq, oldDev, capableOld, capable, activeHours = 24, abnormal = null, projected = null }) {
  const out = [];
  const total = Math.max(1, D.total);
  for (const f of (abnormal?.flagged ?? []).filter((f) => f.n / total > 0.05).slice(0, 1)) {
    out.push({
      score: f.n / total + 0.05,
      text: `**一台设备（${f.client}）一天 ${fmt(f.n)} 次请求，占全部的 ${pct(f.n, total)}**，是中位数的 ${f.times.toFixed(0)} 倍；主要是 ${f.main}。` +
        (isOld(f.client) ? "≤ 0.25 没有退避：请这台设备升级最有效。" : "这个版本可能有不退避的循环：按「主要在做什么」查对应的同步代码。"),
    });
  }
  if (projected && projected.cost >= 0.5) {
    const [w, o] = projected.rows;
    out.push({
      score: Math.min(0.6, projected.cost / 20),
      text: `**按最近 ${projected.days} 天，本月预计超出含量约 $${projected.cost.toFixed(2)}**（Worker ${pct(w.month, w.included)}、DO ${pct(o.month, o.included)} 的含量）。先看上面「单台设备的请求量」和量最大的行为。`,
    });
  }
  if (D.refused / total > 0.05) {
    const pre = sum(Object.fromEntries(Object.entries(D.clientKinds ?? {}).filter(([l]) => isOld(l)).map(([l, k]) => [l, k.preflight ?? 0])));
    out.push({
      score: D.refused / total,
      text: `**已停用的旧版（≤ 0.25）还在重试 ${fmt(D.refused)} 次**（比前一天 ${delta(D.refused, P?.refused ?? null)}），加上它们的预检占 Worker 请求 ${pct(D.refused + pre, D.billing.worker)}；都没进 DO，不影响别人。` +
        "先看几天是否下降；一直不降再考虑在 Cloudflare 最外层拦（代价：旧版可能只显示网络错误，看不到要更新）。",
    });
  }
  const perDev = (labels) => {
    let n = 0, d = 0;
    for (const l of labels) { n += D.byClient[l] ?? 0; d += devs[l] ?? 0; }
    return d ? n / d : null;
  };
  if (!D.refused && oldReq / total > 0.05) {
    const oldLabels = Object.keys(D.byClient).filter(isOld);
    const newLabels = Object.keys(D.byClient).filter((l) => !isOld(l) && /^(mac|windows|linux) \d/.test(l));
    const worst = sorted(Object.fromEntries(oldLabels.map((l) => [l, D.byClient[l]])))[0];
    const a = perDev(oldLabels), b = perDev(newLabels);
    out.push({
      score: oldReq / total,
      text: `**旧版占请求 ${pct(oldReq, total)}**，但只有 ${fmt(oldDev)} 台设备（${pct(oldDev, dist.devices ?? 0)}）；最多的是 ${worst[0]}（${pct(worst[1], total)}）。` +
        (a && b ? `旧版每台设备每天 ${fmt(a)} 次，新版 ${fmt(b)} 次（${(a / b).toFixed(1)} 倍）。` : "") +
        "建议：在群公告 / 网页版横幅里提醒这些用户升级；或者让中转对旧版的高频写入回更长的 Retry-After。",
    });
  }
  const t429 = sum(Object.fromEntries(Object.entries(D.byStatus).filter(([s]) => s.startsWith("429"))));
  if (t429 / total > 0.02) {
    const memo = D.byStatus["429memo"] ?? 0;
    const by = {};
    for (const [k, n] of Object.entries(D.clientStatus)) if (k.split("|")[1].startsWith("429")) bump(by, k.split("|")[0], n);
    const [who, n] = sorted(by)[0];
    out.push({
      score: t429 / total,
      text: `**限速 429 占 ${pct(t429, total)}**（其中 ${pct(memo, t429)} 由 Worker 直接挡掉，没进 DO）；${pct(n, t429)} 来自 ${who}。` +
        (isOld(who) ? "这是不认 Retry-After 的旧版在重试：升级提醒最有效。" : "看看这个版本是不是有循环在不停重试（退避有没有生效）。"),
    });
  }
  if (capable > 0 && capableOld / capable > 0.3) {
    out.push({ score: (capableOld / capable) * 0.3, text: `**支持长连接的客户端有 ${pct(capableOld, capable)} 还在走 REST / SSE**：每次写都是 1 个 Worker 请求 + 1 个 DO 请求（长连接只要 1/20）。看看是不是公司代理拦了 WebSocket、或者回退以后这次运行再也不试（docs/upgrade-compat.md §30「自动退回」）。` });
  }
  const presence = Object.entries(D.byCategory).find(([c]) => c === "在线心跳")?.[1] ?? 0;
  const pres = presence / Math.max(1, dist.devices ?? 0);
  if (dist.devices && pres > 1600) {
    out.push({ score: Math.min(0.5, pres / 16000), text: `**在线心跳每台设备每天 ${fmt(pres)} 次**：55 秒一次、整天在线也只有 1,571 次，说明有客户端写得比约定勤（2026-12-10 的 Windows 10 秒一次就是这样）。按客户端看「每台设备」那一列找出是谁。` });
  }
  const tools = Object.fromEntries(Object.entries(D.clientKinds ?? {}).map(([l, k]) => [l, k["rest.r.tools"] ?? 0]).filter(([, n]) => n > 0));
  const toolsN = sum(tools);
  if (toolsN / total > 0.03) {
    const top = sorted(tools).slice(0, 3).map(([l, n]) => `${l}${devs[l] ? `（每台设备每小时 ${(n / devs[l] / Math.max(1, activeHours)).toFixed(1)} 次）` : ""}`).join("、");
    const oldShare = sum(Object.fromEntries(Object.entries(tools).filter(([l]) => isOld(l)))) / toolsN;
    out.push({
      score: toolsN / total,
      text: `**小工具读取（REST GET …/tools/…）占 ${pct(toolsN, total)}**，最多的是 ${top}；其中旧版占 ${pct(oldShare, 1)}。` +
        "≤ 0.25 的网页 / Windows 每 10 分钟读一次眼药水设置、提醒气泡开着时每分钟读一次当天打卡；Mac ≤ 0.29.0 每 10 分钟走 REST（v0.29.1 起走长连接）。" +
        "能做的：提醒升级；如果新版本也很高，查是不是提醒气泡一直开着没人点（每分钟一次）。",
    });
  }
  const pre = D.byCategory["CORS 预检"] ?? 0;
  if (pre / Math.max(1, D.billing.worker) > 0.05) {
    const who = {};
    for (const [l, k] of Object.entries(D.clientKinds ?? {})) if (k.preflight) who[l] = k.preflight;
    const oldPre = sum(Object.fromEntries(Object.entries(who).filter(([l]) => isOld(l))));
    const [top, topN] = sorted(who)[0] ?? ["–", 0];
    out.push({ score: pre / D.billing.worker / 2, text: `**CORS 预检占 Worker 请求 ${pct(pre, D.billing.worker)}**：每个预检都是一个 Worker 请求；最多的是 ${top}（${pct(topN, pre)}），旧版合计 ${pct(oldPre, pre)}。` +
      (oldPre / pre > 0.8 ? "≤ 0.25 的写请求带 no-store，Chromium 每次都先预检（v0.26 起没有了，中转的 Access-Control-Max-Age 是 86400）：只能靠升级。" : "看看这个版本是不是有请求带了自定义头 / 非简单的 Content-Type，或者 no-store 让预检缓存失效。") });
  }
  const s5 = D.byStatus["5xx"] ?? 0;
  if (s5 / total > 0.005) out.push({ score: 0.2 + s5 / total, text: `**5xx 占 ${pct(s5, total)}**：中转出错或超了 Cloudflare 的额度。去 Cloudflare 后台看 lulupet-relay 的 Errors 和 Durable Objects 用量。` });
  const inv = D.byCategory["无效请求（扫描器等）"] ?? 0;
  if (inv / total > 0.05) out.push({ score: inv / total / 2, text: `**无效请求占 ${pct(inv, total)}**（扫描器、错的路径）：可以在 Cloudflare 加一条 WAF 规则，只放行 /pairs/、/groups/、/_relay/ 开头的路径。` });
  if (!out.length) {
    const [c, n] = sorted(D.byCategory)[0] ?? ["–", 0];
    out.push({ score: 0, text: `今天没有明显异常。量最大的是「${c}」（${pct(n, total)}），想再省就从它下手。` });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 4).map((t) => t.text);
}

// ---- 命令行 ----

/** 获批 App 名单（只有哈希，relay/scripts/app-key.mjs）：~/LuluPet-keys/approved-apps.json，没有 / 读不了就是空。 */
function approvedAppsFromFile() {
  try { const v = JSON.parse(readFileSync(process.env.LULUPET_APPS_FILE || join(homedir(), "LuluPet-keys", "approved-apps.json"), "utf8")); return Array.isArray(v) ? v : []; } catch { return []; }
}
function args(argv) {
  const o = { url: process.env.LULU_RELAY_URL || DEFAULT_URL, tokenFile: DEFAULT_TOKEN, outDir: join(ROOT, "design", "reports", "daily"), feedback: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} 后面缺值`); return argv[++i]; };
    if (a === "--day") o.day = next();
    else if (a === "--url") o.url = next();
    else if (a === "--token-file") o.tokenFile = next();
    else if (a === "--out-dir") o.outDir = resolve(next());
    else if (a === "--out") o.out = resolve(next());
    else if (a === "--from-json") o.fromJson = resolve(next());
    else if (a === "--stdout") o.stdout = true;
    else if (a === "--no-feedback") o.feedback = false;
    else if (a === "-h" || a === "--help") { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 16).join("\n")); process.exit(0); }
    else throw new Error(`不认识的参数：${a}`);
  }
  o.day ??= addDays(shanghaiDay(Date.now()), -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.day)) throw new Error("--day 要写成 YYYY-MM-DD");
  return o;
}

function readToken(file) {
  if (!existsSync(file)) throw new Error(`没有令牌文件 ${file}：先运行 scripts/relay_stats_setup.sh`);
  const mode = statSync(file).mode & 0o777;
  if (mode & 0o077) console.error(`注意：${file} 的权限是 ${mode.toString(8)}，应该是 600（chmod 600 "${file}"）`);
  const token = readFileSync(file, "utf8").trim();
  if (!token) throw new Error(`${file} 是空的`);
  return token;
}

async function getJSON(base, path, token) {
  const res = await fetch(new URL(path, base), { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error" });
  if (res.status === 404) throw new Error(`${path.split("?")[0]} 回 404：令牌不对，或中转还没开统计（STATS_TOKEN 没装 / 没部署）`);
  if (!res.ok) throw new Error(`${path.split("?")[0]} 回 ${res.status}`);
  return res.json();
}

/** 反馈：从游标之后取（每次最多 500 条，取完为止）。追问（§51）按自己的时间游标取，旧反馈上的新追问也不漏。 */
async function newFeedback(base, token, cursor) {
  const items = [];
  let followups = [];
  let since = Math.max(0, (cursor.since ?? 0) - 1);
  const fsince = cursor.fsince ?? 0;
  for (let page = 0; page < 20; page++) {
    const r = await getJSON(base, `/_relay/feedback?since=${since}&limit=500&followupsSince=${fsince}`, token);
    if (page === 0) followups = r.followups ?? [];   // 旧中转没有这一项
    const fresh = r.items.filter((f) => !(f.ts === cursor.since && (cursor.ids ?? []).includes(f.id)));
    items.push(...fresh.filter((f) => !items.some((g) => g.id === f.id)));
    if (r.items.length < 500) break;
    since = r.items[r.items.length - 1].ts - 1;
  }
  return { items, followups };
}

async function main() {
  const o = args(process.argv.slice(2));
  let dayData, daysData, feedback = [], followups = [];
  const cursorFile = join(o.outDir, ".feedback-cursor.json");
  let cursor = null;
  if (o.fromJson) {
    const j = JSON.parse(readFileSync(o.fromJson, "utf8"));
    ({ day: dayData, days: daysData } = j);
    feedback = j.feedback ?? [];
    followups = j.followups ?? [];
  } else {
    const base = new URL(o.url);
    if (base.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("中转地址要用 https://");
    const token = readToken(o.tokenFile);
    dayData = await getJSON(base, `/_relay/stats?day=${o.day}`, token);
    daysData = await getJSON(base, `/_relay/stats?days=8&until=${o.day}`, token);
    if (o.feedback) {
      cursor = existsSync(cursorFile) ? JSON.parse(readFileSync(cursorFile, "utf8")) : { since: 0, ids: [] };
      ({ items: feedback, followups } = await newFeedback(base, token, cursor));
    }
  }
  const { markdown, summary } = buildReport({ day: o.day, dayData, daysData, feedback, followups, macVersions: macVersionsFromGit(), apps: approvedAppsFromFile() });
  const out = o.out ?? join(o.outDir, `${o.day}.md`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, markdown);
  if (cursor && (feedback.length || followups.length)) {
    const since = feedback.length ? Math.max(...feedback.map((f) => f.ts)) : cursor.since ?? 0;
    const ids = feedback.length ? feedback.filter((f) => f.ts === since).map((f) => f.id) : cursor.ids ?? [];
    const fsince = followups.length ? Math.max(...followups.map((m) => m.ts)) : cursor.fsince ?? 0;
    writeFileSync(cursorFile, JSON.stringify({ since, ids, fsince }) + "\n");
  }
  if (o.stdout) console.log(markdown);
  for (const s of summary) console.log(s);
  console.log(`报告：${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`relay_daily_report: ${e.message}`); process.exit(1); });
}
