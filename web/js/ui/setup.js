// 连接 (first run, and 设置 → 连接 → 改连接设置): which server (噜噜中转, the default for new pairs / 高级: our own
// Firebase), the pair code, seat confirmation (read both seats first — taking TA's seat is the most likely accident),
// 「清除本机设置」. The config never goes into the URL. First run also offers 「一个人用」 (js/ui/solo-setup.js) next to it.
//   噜噜中转: 「生成配对码」 → an R1 code to copy and send to TA, or paste TA's; no database field
//             (design/hosted/DESIGN.md §1, §6.2). Stored as {server: "hosted", pairCode, seat}.
//   Firebase: database URL + 24-char code, exactly as before. Stored as {databaseURL, pairCode, seat}.

import { h, setChildren, ago, toast, copyText } from "./dom.js";
import { pairCode, checkDatabaseURL, deleteHistory, hostedCode, storedConfig, parseConfig, createPairDb,
  relayNotOpen, partnerTooOldForRelay } from "./deps.js";
import { store, deviceId } from "./store.js";
import { helpButton } from "./help.js";
import { outfitLabel } from "./assets.js";
import { SEAT_NAME, SEAT_UNVERIFIED_KEY, createSeatCheck, seatReadFailure, blindSeatNote, blindSeatLine, initialPick } from "../core/seat-pick.js";
import { loadPairs } from "./pairs-store.js";
import { forgetOtherPairs } from "./pairs-runtime.js";
import * as i18n from "../core/i18n.js";


/** GET /pairs/{code}/presence.json → {lulu, lumei} (10 s timeout). Throws {status} / Error. */
export async function readSeats(db, code) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const r = await fetch(`${db}/pairs/${encodeURIComponent(code)}/presence.json`, { signal: ctl.signal, cache: "no-store" });
    if (!r.ok) throw Object.assign(new Error("http"), { status: r.status });
    const j = await r.json();
    return { lulu: j?.lulu ?? null, lumei: j?.lumei ?? null };
  } finally {
    clearTimeout(t);
  }
}

/** 噜噜中转: both seats, opened (a seat that does not open shows as its online time only). Throws {status} / Error. */
export async function readHostedSeats(config) {
  try {
    const j = await createPairDb(config).get("presence", { timeoutMs: 10_000 });
    return { lulu: j?.lulu ?? null, lumei: j?.lumei ?? null };
  } catch (e) {
    throw Object.assign(new Error("relay"), { status: e?.status ?? null, kind: e?.kind ?? null });
  }
}

function seatLine(seat, p) {
  if (!p || typeof p !== "object") return i18n.t("{seat}：还没人坐过", { seat: i18n.t(SEAT_NAME[seat]) });
  const parts = [];
  const seen = typeof p === "number" ? p : p.lastSeen;
  if (seen > 0) parts.push(Date.now() - seen <= 75_000 ? i18n.t("现在在线") : i18n.t("最后在线 {time}", { time: ago(seen) }));
  else parts.push(i18n.t("已签退"));
  const ch = p.character === "lulu" || p.character === "lumei" ? p.character : seat;
  const ol = typeof p.outfit === "string" ? outfitLabel(ch, p.outfit) : "";
  if (ol) parts.push(i18n.t("造型 {name}", { name: ol }));
  if (typeof p.place?.name === "string") parts.push(p.place.name.slice(0, 64));
  if (typeof p.device === "string" && p.device.startsWith("web-")) parts.push(i18n.t("网页版"));
  return `${i18n.t(SEAT_NAME[seat])}${i18n.getLang() === "en" ? ": " : "："}${parts.join(" · ")}`;
}

/** First use of the relay (DESIGN §6.2): what goes through it, honestly, in a few lines. */
export const RELAY_PRIVACY = [
  i18n.tk("你们的消息会经过作者运行的服务器（噜噜中转）转发，但在离开电脑之前就用配对码加密了，只有你们俩能看：文字、表情、提醒，城市、造型、心情，作者都读不到。"),
  i18n.tk("中转能看到的：你们的 IP 地址（大致能看出城市）、什么时候在线、什么时候发了一条消息（和大概多大）、是消息还是提醒、勿扰 / 专注到几点。"),
  i18n.tk("消息在中转上最多留一年（两边都读过以后才删），设置里随时能「删除我们在中转上的数据」。聊天记录一直留在自己的设备上。"),
  i18n.tk("不想经过别人的服务器？选「高级：自己的 Firebase」。"),
];

/**
 * Today's save: the pair becomes `lulupet.config`; a seat picked without seeing the seats is flagged for the app to
 * check once it can read them (js/ui/seat-check.js).
 */
export function defaultPersist(cfg, { seatUnverified }) {
  store.set("config", cfg.server === "hosted" ? storedConfig(cfg) : cfg);
  if (seatUnverified) store.set(SEAT_UNVERIFIED_KEY, seatUnverified);
  else store.remove(SEAT_UNVERIFIED_KEY);
}

const MODE_LABEL = { couple: i18n.tk("情侣"), friend: i18n.tk("朋友") };
const SAVE_FAILED = { full: i18n.tk("最多 5 个配对"), duplicate: i18n.tk("已经和这个配对码配对了") };

/**
 * The settings form. `onSave(config)` when a seat is confirmed; `seatsReader(db, code)` (dev swaps a fake one) for
 * Firebase, `hostedSeatsReader(config)` for the relay. v0.26.1: when the seats can't be read (relay busy / down, no
 * network) both seats are still offered, without their state; the pick is checked once the app can read them.
 * 添加配对 (js/ui/pairs-section.js): `persist(cfg, {seatUnverified, mode})` saves instead of `lulupet.config`;
 * `exists(cfg)` true → 「已经和这个配对码配对了」, nothing saved; `askMode` adds 情侣 / 朋友 under the seats.
 */
export function createSetup({ current, onSave, heading = null, seatsReader = readSeats, hostedSeatsReader = readHostedSeats,
  isOnline = () => globalThis.navigator?.onLine !== false, persist = defaultPersist, askMode = false, exists = async () => false,
  onClear = async () => {} }) {
  // The character this person already uses (一个人用 → 和 TA 配对): preselected when the seats can't be read.
  const preferred = current?.server === "solo" && (current.character === "lulu" || current.character === "lumei") ? current.character : null;
  // 一个人用 (no pair yet): adding a pair is a new pair, exactly like the first run (设置 → 连接 →「和 TA 配对…」).
  if (current?.server === "solo") current = null;
  // Existing pairs keep their server; a new pair starts on 噜噜中转.
  let server = current && current.server !== "hosted" ? "firebase" : "hosted";

  // ---- 自己的 Firebase (unchanged) ----
  const dbInput = h("input#db", { type: "url", inputmode: "url", autocomplete: "off", spellcheck: "false",
    placeholder: i18n.t("https://<项目>.firebaseio.com"), value: current?.server !== "hosted" ? current?.databaseURL ?? "" : "" });
  const codeInput = h("input#code", { type: "text", autocomplete: "off", spellcheck: "false", autocapitalize: "characters",
    placeholder: i18n.t("24 位配对码"), value: current?.server !== "hosted" ? current?.pairCode ?? "" : "", maxlength: "40" });
  const dbMsg = h("div.field-msg");
  const codeMsg = h("div.field-msg");

  // ---- 噜噜中转 ----
  const currentSecret = current?.server === "hosted" ? hostedCode.parse(current.pairCode) : null;
  const rcodeInput = h("input#rcode", { type: "text", autocomplete: "off", spellcheck: "false", autocapitalize: "characters",
    placeholder: "R1-XXXXXX-XXXXXX-XXXXXX-XXXXXX", value: currentSecret ? hostedCode.format(currentSecret) : "", maxlength: "48" });
  const rcodeMsg = h("div.field-msg");
  const copyBtn = h("button.btn.small", { type: "button", hidden: true, onclick: () => copyCode() }, i18n.t("复制"));
  const genBtn = h("button.btn.small", { type: "button", onclick: () => {
    rcodeInput.value = hostedCode.generate();
    checkRcode();
    copyBtn.hidden = false;
    rcodeMsg.textContent = i18n.t("新的配对码 ✓ 复制给 TA（微信等），TA 在自己的噜噜里选「噜噜中转」粘贴进去。");
    rcodeMsg.className = "field-msg ok";
  } }, i18n.t("生成配对码"));

  const seatBox = h("div.seat-box", { hidden: true });
  const readBtn = h("button.btn.primary", { type: "button", onclick: () => read() }, i18n.t("下一步：选座位"));

  function checkDb() {
    const raw = dbInput.value.trim();
    const v = raw ? checkDatabaseURL(raw) : null;
    dbMsg.textContent = !raw ? "" : v.url ? i18n.t("数据库地址没问题 ✓") : v.reason;
    dbMsg.className = "field-msg " + (!raw ? "" : v.url ? "ok" : "bad");
    return v?.url ?? null;
  }
  function checkCode() {
    const raw = codeInput.value;
    const n = pairCode.normalize(raw);
    const ok = n && pairCode.isValid(n);
    const hostedHint = !ok && hostedCode.parse(raw) ? i18n.t("这是噜噜中转的配对码（R1- 开头）：上面选「噜噜中转」再粘贴") : null;
    codeMsg.textContent = !raw.trim() ? "" : ok ? i18n.t("配对码没问题 ✓") : hostedHint ?? i18n.t("配对码要 24 位：大写字母和数字，不含 0、O、1、I（大小写、空格没关系）");
    codeMsg.className = "field-msg " + (!raw.trim() ? "" : ok ? "ok" : "bad");
    return ok ? n : null;
  }
  function checkRcode() {
    const raw = rcodeInput.value;
    const secret = hostedCode.parse(raw);
    const selfHint = !secret && pairCode.isValid(pairCode.normalize(raw)) ? i18n.t("这是自己的 Firebase 用的 24 位配对码：选「高级：自己的 Firebase」") : null;
    rcodeMsg.textContent = !raw.trim() ? "" : secret ? i18n.t("配对码没问题 ✓") : selfHint ?? i18n.t("噜噜中转的配对码是 R1- 开头、后面 24 位字母和数字（不含 0、O、1、I）");
    rcodeMsg.className = "field-msg " + (!raw.trim() ? "" : secret ? "ok" : "bad");
    copyBtn.hidden = !secret;
    return secret;
  }
  async function copyCode() {
    const secret = checkRcode();
    if (!secret) return;
    try { await copyText(hostedCode.format(secret)); toast(i18n.t("配对码复制好啦，发给 TA 吧")); }
    catch { rcodeInput.select(); toast(i18n.t("没复制上：手动选中复制一下")); }
  }
  dbInput.addEventListener("input", checkDb);
  codeInput.addEventListener("input", checkCode);
  rcodeInput.addEventListener("input", checkRcode);

  // The seat picked so far for `code` (kept when the seats are read again); failed reads of `code` in a row.
  let pick = { code: null, seat: null };
  let failures = 0;
  let mode = "couple";   // askMode: 情侣 / 朋友 (the character is the profile's, never asked)
  let saving = false;

  async function read() {
    let pending;   // {make(seat), seats(), code, hosted}
    if (server === "hosted") {
      const secret = checkRcode();
      if (!secret) { rcodeMsg.textContent ||= i18n.t("请先生成或粘贴配对码"); rcodeMsg.className = "field-msg bad"; return; }
      const cfg = parseConfig({ server: "hosted", pairCode: hostedCode.stored(secret), seat: "lulu" });
      pending = { make: (seat) => ({ ...cfg, seat }), seats: () => hostedSeatsReader(cfg), code: cfg.pairCode, hosted: true };
    } else {
      const db = checkDb(), code = checkCode();
      if (!db || !code) {
        if (!db) dbMsg.textContent ||= i18n.t("请先填数据库地址");
        if (!code) codeMsg.textContent ||= i18n.t("请先填配对码");
        return;
      }
      pending = { make: (seat) => ({ databaseURL: db, pairCode: code, seat }), seats: () => seatsReader(db, code), code, hosted: false };
    }
    const sameCode = pick.code === pending.code;
    if (!sameCode) { pick = { code: pending.code, seat: null }; failures = 0; }
    readBtn.disabled = true;
    // Reading again (「再读一次」): the seats stay as they are (and stay pickable) until the answer is in.
    if (sameCode && !seatBox.hidden && seatBox.querySelector(".seat-option")) setReading(true);
    else { setChildren(seatBox, h("div.muted", i18n.t("正在读两个座位…"))); seatBox.hidden = false; }
    try {
      const seats = await pending.seats();
      failures = 0;
      showSeats(pending, seats, null);
    } catch (e) {
      failures += 1;
      const why = seatReadFailure(e, { hosted: pending.hosted, online: isOnline(), failures });
      if (why.blocking) setChildren(seatBox, h("div.field-msg.bad", i18n.t("未连接：{reason}", { reason: why.text })));
      else showSeats(pending, null, why.text);
    } finally {
      readBtn.disabled = false;
    }
  }

  function setReading(on) {
    for (const b of seatBox.querySelectorAll("button.reread")) { b.disabled = on; b.textContent = on ? i18n.t("正在读…") : i18n.t("再读一次"); }
  }

  /** `seats` null = they could not be read (`reason` says why): both are offered anyway; 「再读一次」 fills them in. */
  function showSeats(pending, seats, reason) {
    const hosted = pending.hosted;
    const known = seats != null;
    if (pick.seat == null) pick.seat = initialPick({ current, code: pending.code, preferred, read: known });
    const saveMsg = h("div.field-msg.bad", { hidden: true });
    const confirm = h("button.btn.primary", { type: "button", disabled: !pick.seat, onclick: async () => {
      if (!pick.seat || saving) return;
      const cfg = pending.make(pick.seat);
      saving = true;
      confirm.disabled = true;
      saveMsg.hidden = true;
      try {
        if (await exists(cfg)) return say(i18n.t(SAVE_FAILED.duplicate));
        // Picked without seeing the seats: the app checks the pick once it can read them (js/ui/seat-check.js).
        await persist(cfg, { seatUnverified: known ? null : { seat: pick.seat, character: preferred }, ...(askMode ? { mode } : {}) });
      } catch (e) {
        return say(i18n.t(SAVE_FAILED[e?.message] ?? i18n.tk("没保存上，稍后再试")));
      } finally {
        saving = false;
        confirm.disabled = !pick.seat;
      }
      onSave(cfg);
    } }, current ? i18n.t("保存") : i18n.t("开始"));
    function say(text) { saveMsg.textContent = text; saveMsg.hidden = false; }
    const options = ["lulu", "lumei"].map((seat) => {
      const radio = h("input", { type: "radio", name: "seat", value: seat, checked: pick.seat === seat });
      radio.addEventListener("change", () => { pick.seat = seat; confirm.disabled = false; });
      return h("label.seat-option", radio, h("span.seat-text", known ? seatLine(seat, seats[seat]) : blindSeatLine(seat)));
    });
    const old = known && ["lulu", "lumei"].some((s) => partnerTooOldForRelay(seats[s]));
    const reread = known ? null : h("button.btn.small.reread", { type: "button", onclick: () => read() }, i18n.t("再读一次"));
    setChildren(seatBox,
      h("div.seat-q", hosted ? i18n.t("我坐哪一边？") : i18n.t("我的 Mac 坐的是哪一边？")),
      h("div.muted.small", hosted
        ? i18n.t("两个人各坐一边。家里有 Mac 的话，选你自己那台 Mac 的座位（看「最后在线」和造型认一下）；新配对就选你的角色那边。")
        : i18n.t("选你自己那台 Mac 的座位（看「最后在线」和造型认一下）。选错会抢 TA 的座位。")),
      options,
      known ? null : h("div.field-msg.seat-unread", blindSeatNote(reason, { hosted })),
      // 「再读一次」 that failed again (or was held back by the relay's "wait") still visibly did something.
      !known && failures > 1 ? h("div.muted.small", i18n.t("又读了一次，还是读不到（第 {n} 次）。不用等，选好就可以开始", { n: failures })) : null,
      hosted && old ? h("div.field-msg.bad", i18n.t("有一边的噜噜桌宠版本太旧，需要升级才能用噜噜中转。")) : null,
      askMode ? modeChoice() : null,
      saveMsg,
      h("div.row-end", reread, confirm));
  }

  /** 添加配对: 情侣 / 朋友 for this pair (default 情侣). */
  function modeChoice() {
    return h("div.field", h("span.field-label", i18n.t("这一对是")),
      ["couple", "friend"].map((value) => {
        const radio = h("input", { type: "radio", name: "mode", value, checked: mode === value });
        radio.addEventListener("change", () => { mode = value; });
        return h("label.seat-option", radio, h("span.seat-text", i18n.t(MODE_LABEL[value])));
      }));
  }

  // `onClear` (the running app): every pair's channel stops and the other pairs' push goes first (at most 8 s); then
  // every pair's chat history and push key record go with the settings (the list is read before it is cleared).
  const clearBtn = h("button.btn.danger", { type: "button", onclick: async () => {
    if (!window.confirm(i18n.t("清除这个浏览器里的噜噜设置（数据库地址、配对码、座位、已读位置、未发出的消息、聊天记录）？"))) return;
    const pairs = loadPairs();
    await Promise.race([Promise.resolve().then(onClear).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
    store.clearAll();
    Promise.allSettled([deleteHistory(), forgetOtherPairs({ pairs })]).finally(() => location.reload());
  } }, i18n.t("清除本机设置"));

  const firebasePanel = h("div.setup-panel",
    h("p.muted", i18n.t("和 Mac 上 🍊 → 设置 → 通用 里填的一样。只存在这个浏览器里，不会出现在网址里。")),
    h("div.row-end", helpButton(i18n.t("还没有数据库？看怎么建（约 10 分钟）"), "firebase", "button.link")),
    h("label.field", h("span.field-label", i18n.t("Firebase 数据库地址")), dbInput, dbMsg),
    h("label.field", h("span.field-label", i18n.t("配对码")), codeInput, codeMsg));
  const notOpen = relayNotOpen();
  const hostedPanel = h("div.setup-panel",
    h("div.set-note", RELAY_PRIVACY.map((line) => h("p.small", i18n.t(line)))),
    notOpen ? h("div.field-msg.bad", i18n.t("噜噜中转还在准备中，现在还连不上；着急的话先用「高级：自己的 Firebase」。")) : null,
    h("label.field", h("span.field-label", i18n.t("配对码")), rcodeInput, rcodeMsg),
    h("div.row-end", genBtn, copyBtn),
    h("p.muted.small", i18n.t("一个人生成，复制给另一个人粘贴；两个人（和各自所有的设备）用同一个码。配对码只存在这个浏览器里，不会出现在网址里。")));

  const choice = (value, title, sub) => {
    const radio = h("input", { type: "radio", name: "server", value, checked: server === value });
    radio.addEventListener("change", () => { server = value; seatBox.hidden = true; showPanel(); });
    return h("label.seat-option", radio, h("span.seat-text", h("b", title), sub ? h("div.muted.small", sub) : null));
  };
  function showPanel() {
    hostedPanel.hidden = server !== "hosted";
    firebasePanel.hidden = server === "hosted";
  }

  const el = h("section.setup", { "aria-label": i18n.t("设置") },
    h("h2", heading ?? (current ? i18n.t("连接") : i18n.t("第一次用：连上你们的噜噜"))),
    h("div.field", h("span.field-label", i18n.t("服务器")),
      choice("hosted", i18n.t("噜噜中转（推荐，什么都不用设置）"), i18n.t("作者运行的服务器，消息加密后才经过它")),
      choice("firebase", i18n.t("高级：自己的 Firebase"), i18n.t("你们自己建的数据库（和以前一样）"))),
    hostedPanel,
    firebasePanel,
    h("div.row-end", readBtn),
    seatBox,
    current ? h("div.row-end", clearBtn) : null);

  showPanel();
  checkDb();
  checkCode();
  checkRcode();
  return { el };
}

/**
 * 设置 → 连接, hosted pairs: 「删除我们在中转上的数据」 (DESIGN §6.3). Resolves true when deleted. `channel`: the pair's
 * running one, silent meanwhile (net/channel.js whileSilent).
 */
export async function deleteRelayData(config, channel) {
  if (config?.server !== "hosted") return false;
  if (!window.confirm(i18n.t("会删掉噜噜中转上你们这对的所有消息和状态，这台设备回到连接页面（要重新配对）；各自设备上的聊天记录不受影响。TA 那边如果还开着，会重新出现在线状态。\n\n确定删除？"))) return false;
  try {
    const del = () => createPairDb(config).delPair({ timeoutMs: 15_000 });
    await (channel ? channel.whileSilent(del) : del());
    toast(i18n.t("中转上的数据删掉了，这台设备要重新配对"));
    return true;
  } catch (e) {
    toast(i18n.t("没删成（{reason}），稍后再试", { reason: e?.status ? "HTTP " + e.status : i18n.t("连不上") }), 6000);
    return false;
  }
}

let warnedOld = false;
/** Hosted pairs: TA's Mac is older than the hosted protocol needs → say so once per page (DESIGN §8.4). */
export function noteHostedPartner(config, presence) {
  if (warnedOld || config?.server !== "hosted" || !partnerTooOldForRelay(presence)) return;
  warnedOld = true;
  toast(i18n.t("TA 需要升级噜噜桌宠才能继续用噜噜中转"), 8000);
}

/**
 * After a seat was picked without reading the seats (v0.26.1): once both seats can be read, one hint if someone
 * else's device is on my seat and the other seat was never used (core/seat-pick.js). Feed it the channel's
 * `mySeat` / `partner` presences.
 */
export function watchBlindSeat(config, st = store) {   // st: the pair's own keys (ui/pairs-store.js scopedStore)
  return createSeatCheck({ config, myDevice: deviceId(), st, show: (text) => toast(text, 15_000) });
}
