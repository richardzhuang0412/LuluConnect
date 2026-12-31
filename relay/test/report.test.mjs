// §38 scripts/relay_daily_report.mjs: Mac build → version, the report's sections and rule-based suggestions, and the
// command line against a local Node relay (token from a 0600 file, never printed; feedback reported once).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRelay } from "../node/server.mjs";
import { approvedAppRows, displayClient, buildReport, category, macVersionsFromGit, refusedOld, projection, abnormalSources, trendDays, sparkline, digest, PLAN, ABNORMAL_FACTOR, upgradeAdoption, latestRelease, LATEST_SHARE_MIN, LATEST_SHARE_AFTER_DAYS, OLD_SHARE_MAX } from "../../scripts/relay_daily_report.mjs";
import { dayHour, addDays } from "../core/stats.js";

const SCRIPT = new URL("../../scripts/relay_daily_report.mjs", import.meta.url).pathname;
const SAMPLE = new URL("../scripts/make-stats-sample.mjs", import.meta.url).pathname;
const run = promisify(execFile);

test("displayClient maps Mac builds to versions; categories", () => {
  const mv = [{ version: "0.27.0", build: 900 }, { version: "0.28.0", build: 1000 }, { version: "0.28.1", build: 1010 }];
  assert.equal(displayClient("mac b1005", mv), "mac 0.28.0");
  assert.equal(displayClient("mac b1010", mv), "mac 0.28.1");
  assert.equal(displayClient("mac b10", mv), "mac 源码构建 b10", "older than every release we know: not a build we shipped");
  assert.equal(displayClient("mac b1", mv), "mac 源码构建 b1", "build_app.sh without a repository");
  assert.equal(displayClient("mac b10", []), "mac b10", "no release history at hand");
  assert.equal(displayClient("mac 0.29.1", mv), "mac 0.29.1", "v0.29.1: the Mac's own tag");
  assert.equal(displayClient("windows 0.25.0", mv), "windows 0.25.0");
  assert.match(category("ws.w.messages"), /^消息/);
  assert.equal(category("rest.w.presence"), "在线心跳");
  assert.equal(category("sse.messages"), "订阅（SSE / 长连接）");
  assert.ok(macVersionsFromGit().length >= 0);
});

test("buildReport: overview, versions, old-version and 429 suggestions, feedback", () => {
  const x = {
    "pairs|windows 0.25.0|rest.w.presence|2xx": 5000, "pairs|windows 0.25.0|rest.w.presence|429memo": 2000,
    "pairs|windows 0.28.1|ws.w.presence|2xx": 3000, "pairs|web|rest.w.presence|2xx": 500, "pairs|web|ws.w.messages|2xx": 40,
  };
  const distinct = { rooms: { pairs: 5, groups: 1 }, devices: 6, devicesByClient: { "windows 0.25.0": 1, "windows 0.28.1": 4, web: 1 }, final: false };
  const day = "2026-12-10";
  const { markdown, summary } = buildReport({
    day,
    dayData: { day, hours: { 20: { x, cc: { CN: 10530 } } }, distinct },
    daysData: { days: [{ day: addDays(day, -1), hours: 24, x: { "pairs|windows 0.28.1|ws.w.presence|2xx": 2000 }, distinct: { ...distinct, devices: 5 } }, { day, hours: 1, x, distinct }] },
    feedback: [{ id: "0123456789abcdef", ts: Date.parse("2026-12-10T12:00:00Z"), category: "bug", text: "第一行\n第二行", contact: "me@example.com", platform: "mac", version: "0.28.1", country: "CN" }],
  });
  for (const h of ["## 概览", "## 平台与版本", "## 行为分布", "## 长连接 vs 老方式", "## 高峰时段", "## 错误与限速", "## 优化建议", "## 新收到的反馈"]) assert.ok(markdown.includes(h), h);
  assert.match(markdown, /\| 日活设备 \| 6 \| \+1（\+20\.0%） \|/);
  assert.match(markdown, /windows 0\.25\.0 ⚠️旧版/);
  assert.match(markdown, /\*\*旧版占请求 66\.4%\*\*/);
  assert.match(markdown, /\*\*限速 429 占 19\.0%\*\*/);
  assert.match(markdown, /最忙：20:00/);
  assert.match(markdown, /联系方式：me@example.com/);
  assert.match(markdown, /  > 第二行/);
  assert.match(summary[0], /日活设备 6/);
});

test("macVersionsFromGit: this repository's release builds (b411 = 0.25.0, b472 = 0.28.0 + the Linux packaging fix, b476 = 0.28.1)", () => {
  const mv = macVersionsFromGit();
  if (!mv.some((e) => e.version === "0.28.1")) return;   // a shallow / public clone: nothing to check
  assert.equal(displayClient("mac b411", mv), "mac 0.25.0");
  assert.equal(displayClient("mac b472", mv), "mac 0.28.0");
  assert.equal(displayClient("mac b476", mv), "mac 0.28.1");
  assert.equal(displayClient("mac b444", mv), "mac 0.27.0");
  assert.equal(displayClient("mac b1", mv), "mac 源码构建 b1");
});

test("buildReport: versions table, old-version trend, the non-app breakdown, tools polling flagged", () => {
  const day = "2026-12-11";
  const x = {
    "pairs|windows 0.25.0|rest.w.presence|2xx": 6000, "-|windows 0.25.0|preflight|2xx": 3500, "pairs|windows 0.25.0|rest.r.tools|2xx": 4000,
    "pairs|mac b411|rest.r.tools|2xx": 300, "pairs|mac b411|rest.w.presence|2xx": 600,
    "pairs|mac 0.29.1|ws.w.presence|2xx": 500, "pairs|web 0.29.1|ws.w.presence|2xx": 100,
    "pairs|other|rest.w.presence|2xx": 800, "pairs|other|rest.r.messages|2xx": 200,
    "-|script curl|invalid|4xx": 30, "-|bot|invalid|4xx": 70,
  };
  const distinct = { rooms: { pairs: 10, groups: 0 }, devices: 20,
    devicesByClient: { "windows 0.25.0": 10, "mac b411": 2, "mac 0.29.1": 3, "web 0.29.1": 1, other: 4 }, final: false };
  const prevDay = addDays(day, -1);
  const prevX = { "pairs|windows 0.25.0|rest.w.presence|2xx": 9000, "pairs|mac 0.29.1|ws.w.presence|2xx": 1000 };
  const { markdown } = buildReport({
    day, macVersions: [{ version: "0.25.0", build: 411 }],
    dayData: { day, hours: { 2: { x, cc: {} } }, distinct },
    daysData: { days: [{ day: prevDay, hours: 24, x: prevX, distinct: { devices: 10, devicesByClient: { "windows 0.25.0": 8, "mac 0.29.1": 2 } } }, { day, hours: 8, x, distinct }] },
  });
  assert.match(markdown, /### 按版本/);
  assert.match(markdown, /\| 0\.25\.0 ⚠️旧版 \| Windows、Mac \| 12 \| 14,400 \|/);
  assert.match(markdown, /\| 0\.29\.1 \| Mac、网页版 \| 4 \| 600 \|/);
  assert.match(markdown, /旧版占比趋势（请求）：.. +12-10 90\.0% · 12-11 89\.4%/);
  assert.match(markdown, /旧版占比趋势（设备）：.. +12-10 80\.0% · 12-11 60\.0%/);
  assert.match(markdown, /### 不是噜噜 App 的请求（以前的 other）/);
  assert.match(markdown, /\| other（旧中转没细分） \| 4 \| 1,000 \| 6\.2% \| rest\.w\.presence 80\.0%、rest\.r\.messages 20\.0% \|/);
  assert.match(markdown, /\| bot（爬虫 \/ 扫描器） \| 0 \| 70 \|/);
  assert.match(markdown, /\| script curl（脚本 \/ 命令行） \|/);
  assert.match(markdown, /### 小工具读取/);
  assert.match(markdown, /\| windows 0\.25\.0 ⚠️旧版 \| 4,000 \| 50\.0 \|/, "4000 reads / 10 devices / 8 h");
  assert.match(markdown, /\*\*小工具读取（REST GET …\/tools\/…）占 26\.7%\*\*/);
  assert.match(markdown, /其中旧版占 100\.0%/);
});

test("the sample generator runs end to end (synthetic traffic → store → report)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lulu-sample-"));
  try {
    const out = join(dir, "SAMPLE.md");
    await run(process.execPath, ["--disable-warning=ExperimentalWarning", SAMPLE, out]);
    const md = readFileSync(out, "utf8");
    assert.match(md, /噜噜中转日报 · 2026-12-10/);
    assert.match(md, /## 优化建议/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("command line: token from a file (never printed), report written, each feedback reported once", async () => {
  const TOKEN = "cli-token-" + "z".repeat(30);
  const srv = await startRelay({ port: 0, log: () => {}, statsToken: TOKEN });
  const dir = mkdtempSync(join(tmpdir(), "lulu-report-"));
  try {
    const tokenFile = join(dir, "token");
    writeFileSync(tokenFile, TOKEN + "\n");
    chmodSync(tokenFile, 0o600);
    const fb = { v: 1, category: "idea", text: "多一点表情", contact: null, app: { platform: "web", version: "0.28.1" }, lang: "zh" };
    assert.equal((await fetch(`${srv.url}/_relay/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fb) })).status, 201);
    await fetch(`${srv.url}/pairs/${"a".repeat(32)}/presence.json`, { headers: { "user-agent": "LuluPet/1234 CFNetwork/1 Darwin/1" } });
    const day = dayHour(Date.now()).day;
    const args = [SCRIPT, "--url", srv.url, "--token-file", tokenFile, "--out-dir", dir, "--day", day];
    const first = await run(process.execPath, args);
    assert.ok(!first.stdout.includes(TOKEN) && !first.stderr.includes(TOKEN), "the token is never printed");
    assert.match(first.stdout, /新反馈 1 条/);
    const md = readFileSync(join(dir, `${day}.md`), "utf8");
    assert.match(md, /多一点表情/);
    assert.ok(existsSync(join(dir, ".feedback-cursor.json")));
    const second = await run(process.execPath, args);
    assert.match(second.stdout, /新反馈 0 条/, "reported once");
    writeFileSync(tokenFile, "wrong");
    await assert.rejects(run(process.execPath, args), /404/);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v0.30 §40: the relay's pushes are listed on their own, not counted as client requests", () => {
  const day = "2026-12-11";
  const x = { "pairs|web|rest.w.messages|2xx": 10, "pairs|relay|push.apple|2xx": 3, "pairs|relay|push.fcm|gone": 1, "pairs|relay|push.coalesced|skip": 2 };
  const distinct = { devices: 1, rooms: { pairs: 1, groups: 0 } };
  const { markdown } = buildReport({ day, dayData: { distinct }, daysData: { days: [{ day, hours: 1, x, distinct }] } });
  assert.match(markdown, /网页推送：发出 4 条（成功 75\.0%）/);
  assert.match(markdown, /\| 请求 \+ 长连接帧 \| 10 /);
});

test("buildReport: an 'other' that is nearly all socket frames (no ws.open) is called out as known clients' sockets", () => {
  const day = "2026-12-11";
  const x = { "pairs|other|ws.w.presence|2xx": 90, "pairs|other|ws.r.tools|2xx": 5, "pairs|windows 0.28.1|ws.open|2xx": 5 };
  const distinct = { rooms: { pairs: 1, groups: 0 }, devices: 1, devicesByClient: { other: 1 } };
  const { markdown } = buildReport({ day, dayData: { day, hours: { 3: { x, cc: {} } }, distinct }, daysData: { days: [{ day, hours: 1, x, distinct }] } });
  assert.match(markdown, /「other」100\.0% 是长连接的帧、没有一次 ws\.open/);
});

test("v0.30.3 report: 7-day trend of devices and rooms, monthly projection against the plan, abnormal single devices, edge-cache hits", () => {
  const day = "2026-12-13";
  const days = [];
  for (let i = 7; i >= 0; i--) {
    const d = addDays(day, -i);
    if (d === "2026-12-09") { days.push({ day: d, hours: 0, x: {}, distinct: { devices: 0, rooms: { pairs: 0, groups: 0 } } }); continue; }   // a day without data
    const x = {
      "pairs|windows 0.25.2|rest.r.tools|2xx": 4_000, "pairs|windows 0.25.2|rest.r.tools|2xxedge": 32_000,
      "pairs|web 0.30.2|ws.w.presence|2xx": 20_000, "pairs|web 0.30.2|ws.open|2xx": 1_000, "-|web|preflight|2xx": 500,
    };
    days.push({ day: d, hours: 24, x, distinct: { devices: 10 + i, rooms: { pairs: 5 + i, groups: i % 2 } } });
  }
  const sources = {
    count: 12, total: 60_000, median: 1_500, p90: 2_500, max: 36_000,
    hist: { "1-9": 0, "10-99": 1, "100-999": 2, "1k-9.9k": 8, "10k+": 1 },
    top: [
      { h: "0a1b2c3d", client: "windows 0.25.2", n: 36_000, kinds: { "rest.r.tools": 36_000 } },
      { h: "99887766", client: "web 0.30.2", n: 2_500, kinds: { "ws.w.presence": 2_400, "ws.open": 100 } },
    ],
  };
  days[days.length - 1].sources = sources;
  const today = days[days.length - 1];
  const { markdown, summary } = buildReport({ day, dayData: { day, hours: { 12: { x: today.x, cc: {} } }, distinct: today.distinct, sources }, daysData: { days } });

  // 4. trend: the 7 days up to the report day, oldest first; a day without data is "–"
  assert.match(markdown, /## 最近 7 天/);
  assert.match(markdown, /\| 12-07 \| 16 \| 11 \| 11 \| 0 \|/);
  assert.match(markdown, /\| 12-09 \| – \| – \| – \| – \|/);
  assert.match(markdown, /\| 12-13（当天） \| 10 \| 5 \| 5 \| 0 \|/);
  assert.match(markdown, /日活设备  ██ ▇▆▆▅  16 → 15 → – → 13 → 12 → 11 → 10/);
  const t = trendDays({ day, byDay: new Map(days.map((d) => [d.day, d])) });
  assert.equal(t.length, 7);
  assert.deepEqual(t.map((x) => x.groups), [0, 1, null, 1, 0, 1, 0]);
  assert.equal(sparkline([0, 0, null]), "▁▁ ");

  // 2. projection: 6 days with data × 30, against the plan's quotas, with the list-price overage
  const D = digest(today.x);
  assert.equal(D.billing.worker, 37_500, "edge hits are Worker requests (socket frames are not)…");
  assert.equal(D.billing.do, 6_000, "…but not Durable Object requests");
  assert.equal(D.edge, 32_000);
  const p = projection({ day, byDay: new Map(days.map((d) => [d.day, d])) });
  assert.equal(p.days, 6);
  assert.equal(p.rows[0].month, 37_500 * 30);
  assert.equal(p.rows[0].over, 0);
  assert.equal(p.rows[1].month, 180_000);
  assert.equal(PLAN.workerIncluded, 10_000_000);
  assert.equal(PLAN.doIncluded, 1_000_000);
  assert.equal(p.cost, 0);
  assert.match(markdown, /## 本月用量预估（Workers Paid）/);
  assert.match(markdown, /按最近 6 天（12-07 – 12-13）的日均 × 30/);
  assert.match(markdown, /\| Worker 请求 \| 37,500 \| 1,125,000 \| 10,000,000 \| 0（11\.3%） \| \$0\.00 \|/);
  assert.match(markdown, /\| Durable Object 请求 \| 6,000 \| 180,000 \| 1,000,000 \| 0（18\.0%） \| \$0\.00 \|/);
  assert.match(markdown, /请在 Cloudflare 后台（Workers & Pages → Plans）核对/);
  assert.match(markdown, /边缘缓存最近 6 天日均省下 32,000 个 DO 请求/);
  // an over-quota month: 400,000 REST writes a day = 12 M Worker + 12 M DO requests a month → 2 M × $0.30 + 11 M × $0.15
  const big = { day, hours: 24, x: { "pairs|web|rest.w.presence|2xx": 400_000 }, distinct: {} };
  const p2 = projection({ day, byDay: new Map([[day, big]]) });
  assert.equal(p2.rows[0].over, 2_000_000);
  assert.equal(p2.rows[1].over, 11_000_000);
  assert.ok(Math.abs(p2.cost - (2 * PLAN.workerPerMillion + 11 * PLAN.doPerMillion)) < 1e-9);

  // 3. abnormal single devices: > 10× the median and ≥ 1,000 a day; client, version, main operation; no ids
  assert.equal(ABNORMAL_FACTOR, 10);
  const ab = abnormalSources(sources);
  assert.equal(ab.flagged.length, 1);
  assert.equal(ab.flagged[0].client, "windows 0.25.2");
  assert.match(markdown, /## 单台设备的请求量/);
  assert.match(markdown, /共 12 个来源，每个来源一天的请求 \+ 帧：中位数 1,500、p90 2,500、最多 36,000/);
  assert.match(markdown, /\| #0a1b2c3d \| windows 0\.25\.2 ⚠️旧版 \| 36,000 \| 1,500 \| 24× \| 62\.6% \| rest\.r\.tools（读取，100\.0%） \|/);
  assert.ok(!markdown.includes("99887766"), "a normal source is not listed");
  assert.match(markdown, /\*\*一台设备（windows 0\.25\.2）一天 36,000 次请求，占全部的 62\.6%\*\*/);
  assert.ok(summary.some((l) => /1 个来源请求量异常/.test(l)));
  assert.ok(summary.some((l) => /本月预估：Worker 1,125,000 \/ 10,000,000/.test(l)));
  assert.equal(abnormalSources(null), null, "an older relay without per-source counts: no section");

  // edge-cache hits: in the tools section and the status table, not errors
  assert.match(markdown, /其中 \*\*32,000 次（88\.9%）由 Worker 的边缘缓存直接回答\*\*/);
  assert.match(markdown, /\| 2xxedge \| 32,000 \| .* \| 成功，Worker 边缘缓存回答/);
  assert.match(markdown, /\| 出错（4xx \/ 429 \/ 5xx） \| 0 \|/);
});

// ---- 升级采用 ----
const adoptDay = (day, devicesByClient) => ({ day, hours: 24, x: {}, distinct: { devices: Object.values(devicesByClient).reduce((a, b) => a + b, 0), rooms: { pairs: 1, groups: 0 }, devicesByClient } });
const adoption = (day, entries, latest) => {
  const byDay = new Map(entries.map((e) => [e.day, e]));
  return upgradeAdoption({ day, byDay, todayDistinct: byDay.get(day)?.distinct, latest });
};
const sectionOf = (md) => /## 升级采用[\s\S]*?(?=\n## |\n### )/.exec(md)?.[0] ?? "";

test("upgrade adoption: normal day (per platform, days since release, trends, reminder suggestion)", () => {
  const latest = { version: "0.32.0", date: "2026-12-10" }, day = "2026-12-14";
  const entries = [
    adoptDay("2026-12-12", { "mac 0.31.0": 8, "mac 0.32.0": 1, "windows 0.31.0": 4 }),
    adoptDay("2026-12-13", { "mac 0.31.0": 7, "mac 0.32.0": 2, "windows 0.31.0": 4 }),
    adoptDay(day, { "mac 0.32.0": 3, "mac 0.31.0": 5, "windows 0.32.0": 1, "windows 0.25.0": 3, "linux 0.30.0": 2, "web 0.32.0": 1, "web": 2, "android app 0.31.0": 1 }),
  ];
  const a = adoption(day, entries, latest);
  assert.equal(a.since, 4);
  assert.deepEqual(a.cur.platforms.mac, { latest: 3, known: 8, unknown: 0 });
  assert.deepEqual(a.cur.platforms.windows, { latest: 1, known: 4, unknown: 0 });
  assert.deepEqual(a.cur.platforms.web, { latest: 1, known: 1, unknown: 2 }, "web without a version: 版本未知, outside the denominator");
  assert.equal(a.cur.latest, 5); assert.equal(a.cur.known, 16); assert.equal(a.cur.old, 3);
  assert.equal(a.trend.latest.filter((t) => t.v !== null).length, 3, "days without data are null");
  assert.ok(Math.abs(a.trend.latest[6].v - 5 / 16) < 1e-9);
  assert.match(a.tip, /建议在评论区发一条升级提醒/);
  assert.match(a.tip, /≤ 0\.25 的旧客户端占 18\.8%/, "3 / 16 > OLD_SHARE_MAX");
  assert.ok(LATEST_SHARE_MIN === 0.3 && LATEST_SHARE_AFTER_DAYS === 3 && OLD_SHARE_MAX === 0.15);
  const { markdown } = buildReport({ day, dayData: { day, hours: {}, distinct: entries[2].distinct }, daysData: { days: entries }, latest });
  const sec = sectionOf(markdown);
  assert.match(sec, /最新版 \*\*0\.32\.0\*\*（2026-12-10 发布，已 4 天）/);
  assert.match(sec, /\| Mac \| 3 \| 8 \| 37\.5% \| 0 \|/);
  assert.match(sec, /\| 网页 \| 1 \| 1 \| 100\.0% \| 2 \|/);
  assert.match(sec, /\| \*\*合计\*\* \| 5 \| 16 \| 31\.3% \| 2 \|/);
  assert.match(sec, /≤ 0\.25（没有退避的旧客户端）：3 台，占 18\.8%/);
  assert.match(sec, /\*\*建议在评论区发一条升级提醒/);
});

test("upgrade adoption: release day 0 never nags about the latest share; old clients still can", () => {
  const latest = { version: "0.32.0", date: "2026-12-14" }, day = "2026-12-14";
  const calm = adoption(day, [adoptDay(day, { "mac 0.31.0": 9, "mac 0.32.0": 1 })], latest);
  assert.equal(calm.since, 0);
  assert.equal(calm.tip, null, "0 days after release, 10% on the latest: too early");
  const old = adoption(day, [adoptDay(day, { "mac 0.31.0": 5, "windows 0.25.0": 2 })], latest);
  assert.match(old.tip, /≤ 0\.25/);
  const { markdown } = buildReport({ day, dayData: { day, hours: {}, distinct: calm.cur && adoptDay(day, { "mac 0.31.0": 9, "mac 0.32.0": 1 }).distinct }, daysData: { days: [adoptDay(day, { "mac 0.31.0": 9, "mac 0.32.0": 1 })] }, latest });
  assert.match(sectionOf(markdown), /今天是发布当天，第 0 天/);
  assert.match(sectionOf(markdown), /升级进度没有触发提醒阈值/);
  // 3 days after release and still under 30% -> suggestion
  const slow = adoption("2026-12-17", [adoptDay("2026-12-17", { "mac 0.31.0": 9, "mac 0.32.0": 1 })], latest);
  assert.match(slow.tip, /发布 3 天了，最新版才 10\.0%/);
});

test("upgrade adoption: no data (no devices, no release date, no release)", () => {
  const latest = { version: "0.32.0", date: "2026-12-10" }, day = "2026-12-14";
  const none = adoption(day, [{ day, hours: 0, x: {}, distinct: {} }], latest);
  assert.equal(none.cur, null);
  assert.equal(none.tip, null);
  const { markdown } = buildReport({ day, dayData: { day, hours: {}, distinct: {} }, daysData: { days: [] }, latest });
  assert.match(sectionOf(markdown), /（当天没有设备数据）/);
  assert.equal(upgradeAdoption({ day, byDay: new Map(), todayDistinct: {}, latest: null }), null);
  assert.ok(!buildReport({ day, dayData: {}, daysData: {}, latest: null }).markdown.includes("## 升级采用"));
  assert.equal(adoption(day, [adoptDay(day, { "mac 0.31.0": 1 })], { version: "0.32.0", date: null }).since, null);
  const real = latestRelease();
  assert.match(real?.version ?? "0.0.0", /^\d+\.\d+\.\d+$/);
});

test("upgrade adoption: unknown versions (dev builds, 0.0.0, source builds, versionless web) are 版本未知, not counted", () => {
  const latest = { version: "0.32.0", date: "2026-12-10" }, day = "2026-12-12";
  const mv = [{ version: "0.31.0", build: 1000 }];
  const distinct = { devices: 14, rooms: { pairs: 1, groups: 0 }, devicesByClient: {
    "mac b1005": 2, "mac b5": 3, "mac 0.0.0": 1, "mac 0.32.0": 1, "windows 0.0.0": 1, web: 4, "android app": 1, "bot": 1 } };
  const byDay = new Map([[day, { day, hours: 24, x: {}, distinct }]]);
  const a = upgradeAdoption({ day, byDay, todayDistinct: distinct, latest, macVersions: mv });
  assert.deepEqual(a.cur.platforms.mac, { latest: 1, known: 3, unknown: 4 }, "b1005 -> 0.31.0 known; b5 source build and 0.0.0 unknown");
  assert.deepEqual(a.cur.platforms.windows, { latest: 0, known: 0, unknown: 1 });
  assert.deepEqual(a.cur.platforms.web, { latest: 0, known: 0, unknown: 4 });
  assert.deepEqual(a.cur.platforms.android, { latest: 0, known: 0, unknown: 1 });
  assert.equal(a.cur.known, 3); assert.equal(a.cur.unknown, 10);
  const md = buildReport({ day, dayData: { day, hours: {}, distinct }, daysData: { days: [{ day, hours: 24, x: {}, distinct }] }, latest, macVersions: mv }).markdown;
  assert.match(sectionOf(md), /\| Windows \| 0 \| 0 \| – \| 1 \|/);
  assert.match(sectionOf(md), /\| Mac \| 1 \| 3 \| 33\.3% \| 4 \|/);
});

test("buildReport: 「只供官方客户端」拦下的请求单独一行，不算出错", () => {
  const x = { "pairs|windows 0.28.1|ws.w.presence|2xx": 900, "pairs|unknown cfnetwork|rest.w.presence|blocked": 80, "pairs|script curl|rest.r.presence|blocked": 20 };
  const distinct = { rooms: { pairs: 1, groups: 0 }, devices: 1, devicesByClient: { "windows 0.28.1": 1 }, final: false };
  const day = "2026-12-20";
  const { markdown } = buildReport({ day, dayData: { day, hours: { 10: { x, cc: {} } }, distinct }, daysData: { days: [{ day, hours: 1, x, distinct }] } });
  assert.match(markdown, /\| 拦下的非官方请求（403） \| 100 \|/);
  assert.match(markdown, /\| 出错（4xx \/ 429 \/ 5xx） \| 0 \|/);
  assert.match(markdown, /\| blocked \| 100 \|/);
  assert.match(markdown, /被挡掉的非官方请求 100（10\.0%），最多的：unknown cfnetwork 80、script curl 20/);
});

test("buildReport: 「获批的第三方 App」 table: requests, % of quota, kinds, over-quota; absent when there are none", () => {
  const day = "2026-12-10";
  const x = {
    "pairs|web|rest.w.presence|2xx": 100,
    "pairs|app lulu-fork|rest.w.presence|2xx": 4000, "pairs|app lulu-fork|sse.messages|2xx": 500, "pairs|app lulu-fork|ws.w.presence|2xx": 99999,
    "pairs|app lulu-fork|rest.w.presence|overquota": 7, "pairs|app other|rest.r.root|2xx": 10,
  };
  const rows = approvedAppRows(x, [{ id: "lulu-fork", name: "Lulu Fork", dailyLimit: 20000 }, { id: "quiet", name: "Quiet", dailyLimit: 100, revoked: true }]);
  assert.deepEqual(rows.map((r) => [r.id, r.served, r.over, r.limit]), [["lulu-fork", 4500, 7, 20000], ["other", 10, 0, null], ["quiet", 0, 0, 100]], "frames and refused requests are not 'served'");
  assert.deepEqual(rows[0].kinds, [["rest.w.presence", 4000], ["sse.messages", 500]]);
  const mk = (xx, apps) => buildReport({ day, dayData: { day, hours: { 20: { x: xx, cc: {} } }, distinct: {} }, daysData: { days: [{ day, hours: 1, x: xx, distinct: {} }] }, apps }).markdown;
  const md = mk(x, [{ id: "lulu-fork", name: "Lulu Fork", dailyLimit: 20000 }, { id: "quiet", name: "Quiet", dailyLimit: 100, revoked: true }]);
  assert.match(md, /## 获批的第三方 App/);
  assert.match(md, /\| lulu-fork（Lulu Fork） \| 4,500 \| 22\.5%（上限 20,000） \| 7 \| rest\.w\.presence 4,000、sse\.messages 500 \|/);
  assert.match(md, /\| other \| 10 \| – \| 0 \|/);
  assert.match(md, /\| quiet（Quiet） 已撤销 \| 0 \| 0\.0%/);
  assert.match(md, /\| overquota \| 7 \|/, "listed under errors and rate limits");
  assert.ok(!mk({ "pairs|web|rest.w.presence|2xx": 5 }, []).includes("获批的第三方 App"));
});

test("feedback section: id, whether it can be replied to, and new follow-ups (§51)", () => {
  const ts = Date.parse("2026-12-10T12:00:00Z");
  const { markdown, summary } = buildReport({
    day: "2026-12-10", dayData: {}, daysData: { days: [] }, latest: null,
    feedback: [{ id: "0123456789abcdef", ts, category: "bug", text: "坏了", platform: "mac", version: "0.34.0", canReply: true, replies: [] },
      { id: "fedcba9876543210", ts, category: "idea", text: "旧的", platform: "web", version: "0.29.0" }],
    followups: [{ id: "0123456789abcdef", ts, text: "还是坏的", itemText: "坏了" }],
  });
  assert.match(markdown, /`0123456789abcdef` · 可回复/);
  assert.match(markdown, /`fedcba9876543210` · 不可回复/);
  assert.match(markdown, /### 新的追问[\s\S]*`0123456789abcdef`[\s\S]*> 还是坏的/);
  assert.match(summary.join("\n"), /新追问 1 条/);
});

test("停用旧版: refused ≤ 0.25 requests are a line of their own, not messages, errors, presence or DO requests (old relay: 4xx, new relay: cutoff)", () => {
  for (const status of ["4xx", "cutoff"]) {
    const x = {
      [`pairs|windows 0.25.0|rest.w.messages|${status}`]: 700, [`pairs|mac b411|rest.w.presence|${status}`]: 200, [`pairs|windows 0.24.0|sse.messages|${status}`]: 100,
      "-|windows 0.25.0|preflight|2xx": 50,
      "pairs|windows 0.37.0|rest.w.messages|2xx": 30, "pairs|windows 0.37.0|rest.w.messages|4xx": 5, "pairs|windows 0.37.0|ws.w.presence|2xx": 200,
    };
    const macVersions = [{ version: "0.25.0", build: 411 }];
    const d = digest(x, macVersions);
    assert.equal(d.refused, 1000);
    assert.equal(d.refusedAs4xx, status === "4xx" ? 1000 : 0);
    assert.deepEqual(d.byStatus, { cutoff: 1000, "2xx": 280, "4xx": 5 });
    assert.equal(Object.entries(d.byCategory).find(([c]) => c.startsWith("消息"))[1], 35);
    assert.equal(d.byCategory["在线心跳"], 200);
    assert.deepEqual(d.billing, { worker: 1085, do: 45 }, "30 + 5 HTTP + 200 frames / 20; the Worker still answers the refused ones");
    const day = "2026-12-30", distinct = { rooms: { pairs: 1, groups: 0 }, devices: 1, devicesByClient: { "windows 0.37.0": 1 }, final: false };
    const { markdown } = buildReport({ day, macVersions, dayData: { day, hours: { 1: { x, cc: {} } }, distinct }, daysData: { days: [
      { day: addDays(day, -1), hours: 24, x: { "pairs|windows 0.25.0|rest.w.messages|4xx": 800 }, distinct }, { day, hours: 1, x, distinct }] } });
    assert.match(markdown, /\| 消息写入 \| 35 \| \+35 \|/);
    assert.match(markdown, /\| 出错（4xx \/ 429 \/ 5xx） \| 5 \|/);
    assert.match(markdown, /\| 旧版被拒（≤ 0\.25 已停用，403） \| 1,000 \| \+200（\+25\.0%） \|/);
    assert.match(markdown, /每台活跃设备每天约 285 次/);
    assert.match(markdown, /已停用的旧版（≤ 0\.25）还在重试 1,000 次/);
    assert.doesNotMatch(markdown, /Retry-After/);
    assert.equal(markdown.includes("这版中转还没把被拒的旧版分开记"), status === "4xx");
  }
  assert.equal(refusedOld("windows 0.26.0", "rest.w.messages", "4xx"), false);
  assert.equal(refusedOld("windows 0.25.0", "rest.w.messages", "429"), false);
  assert.equal(refusedOld("windows 0.25.0", "invalid", "4xx"), false);
});
