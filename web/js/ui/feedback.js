// 💬 意见反馈 sheet (设置 → 更多, and the Windows / Linux tray's 「💬 意见反馈…」). The rules (payload, limits, draft,
// answers) are js/core/feedback.js; this file only draws its state. Sent to the author's relay (relayURL(): the
// built-in 噜噜中转 address or the dev override `lulupet.devRelayURL`), never to a pair's own database.
// §51: 「我的反馈」 (what was sent and the author's replies, js/core/feedback-threads.js) and the reply checks. All
// message text goes in as text nodes; only addresses on app.richzlulupet.com become links.

import { h, setChildren } from "./dom.js";
import { openSheet } from "./sheets.js";
import { store } from "./store.js";
import { relayURL } from "./deps.js";
import { t, tk } from "../core/i18n.js";
import { CATEGORIES, createFeedbackForm, feedbackPlatform, sendFeedback } from "../core/feedback.js";
import { REPLY_NOTICE, beginSend, createReplyNotice, deleteThread, endSend, isUnread, linkParts, loadThreads, markRead,
  pollThreads, sendFollowup } from "../core/feedback-threads.js";

const TICK_MS = 30_000;   // a local look only (so a notice held by 勿扰 / focus comes soon after); the relay is asked at launch and every 6 h, with an open ticket only
let redraw = () => {};        // the open sheet's, after a check brought something

const relayOptions = () => ({ storage: store, base: relayURL(), fetchFn: (...a) => fetch(...a), online: globalThis.navigator?.onLine !== false });

/**
 * The reply checks of a running app: one at launch, then every 6 hours (nothing at all without a sent feedback), and
 * one notice per new reply. `show({header, line, tag, onShown, buttons})` → Promise<button index> (the pet's bubble),
 * `quiet()` → true while it should wait (hidden, 勿扰, focus), `open(secret)` shows the sheet at that thread.
 */
export function startFeedbackReplies({ show, quiet, open }) {
  const notice = createReplyNotice({
    storage: store, quiet, open,
    show: (thread, onShown) => show({ header: t("💬 意见反馈"), line: t(REPLY_NOTICE), tag: "feedback-reply-" + thread.ts, onShown,
      buttons: [{ title: t("看看"), primary: true }, { title: t("知道啦") }] }),
  });
  const run = async (force) => {
    if (await pollThreads({ ...relayOptions(), force })) redraw();
    notice();
  };
  run(true);
  const timer = setInterval(() => run(false), TICK_MS);
  return { check: notice, run, stop: () => clearInterval(timer) };
}

const linked = (text) => linkParts(text).map((p) => (p.link ? h("a", { href: p.link, target: "_blank", rel: "noopener" }, p.link) : p.text));
const day = (ts) => { const d = new Date(ts); return t("{m} 月 {d} 日", { m: d.getMonth() + 1, d: d.getDate() }); };
const icon = (category) => CATEGORIES.find((c) => c.value === category)?.label.split(" ")[0] ?? "💬";
const UNCONFIRMED = tk("还没确认发出去。同样的内容再发一次，不会重复。");
const SURE_DELETE = tk("再点一次：只删这台设备上的（中转上的 180 天后自动删除），之后收不到回复了");
const FOLLOWUP_MESSAGES = {
  offline: tk("没连上网，稍后再试"), tooMany: tk("发得有点多啦，过一会儿再试"), gone: tk("这条反馈已经过期了，重新写一条吧"),
  full: tk("这条已经聊得够长啦，重新写一条吧"), empty: tk("先写点什么吧"), tooLong: tk("最多 {n} 个字"), error: tk("没发出去，稍后再试"),
};

/** Opens the sheet (at a thread when `thread` is its secret). `version()` → this app's version ("0.28.1"; the web reads
 * version.json, the apps their own). */
export function openFeedback({ version = () => null, thread = null } = {}) {
  const desktop = globalThis.window?.luluDesktop ?? null;
  const platform = feedbackPlatform(desktop);
  let closed = false, current = thread, sureDelete = false;
  const sheet = openSheet({ icon: "💬", title: t("意见反馈"), subtitle: t("遇到问题、想要的功能、想夸夸，都可以告诉作者"), body: [],
    onClose: () => { closed = true; redraw = () => {}; card.ownerDocument?.removeEventListener("visibilitychange", onVisible); } });
  const card = sheet.el;
  // a reply counts as read only while its page is on screen (the sheet may sit in a hidden tab or panel window)
  const visible = () => (card.ownerDocument ?? document).visibilityState !== "hidden";
  const onVisible = () => { if (!closed && visible()) drawThreads(); };
  const form = createFeedbackForm({
    storage: store,
    platform,
    version: () => (desktop?.isDesktop ? desktop.version : null) || version(),
    send: (payload, meta) => sendFeedback(payload, { base: relayURL(), fetchFn: (...a) => fetch(...a), online: globalThis.navigator?.onLine !== false, meta }),
    begin: (draft) => beginSend(store, draft),
    end: (ticket, fate) => endSend(store, ticket, fate),
    onChange: () => update(),
  });

  // Built once; edits only update text / attributes, so typing never loses the caret.
  const segs = CATEGORIES.map((c) => h("button.seg", { type: "button", role: "radio", dataset: { value: c.value },
    onclick: () => form.setCategory(c.value) }, c.label));
  const text = h("textarea.fb-text", { rows: 6, maxlength: 2000, "aria-label": t("想说的话"), oninput: (e) => form.setText(e.target.value) });
  const counter = h("span.fb-count", { "aria-live": "off" });
  const contact = h("input.fb-contact", { type: "text", maxlength: 100, autocomplete: "off", placeholder: t("比如小红书昵称 / 邮箱"),
    "aria-label": t("联系方式（选填）"), oninput: (e) => form.setContact(e.target.value) });
  const along = h("div.set-note.fb-along");
  const status = h("div.fb-status", { role: "status", "aria-live": "polite" });
  const send = h("button.pill-btn.filled.fb-send", { type: "button", onclick: () => form.submit() }, t("发送"));
  const formBox = h("div.fb-form",
    h("div.segmented.fb-cats", { role: "radiogroup", "aria-label": t("反馈类型") }, segs),
    text,
    h("div.fb-row", counter),
    h("label.fb-label", t("联系方式（选填，比如小红书昵称 / 邮箱）"), contact),
    h("div.set-note.fb-hint", t("作者的回复会出现在这里；想让作者在别的地方找你时再填。")),
    along,
    h("div.fb-actions", status, send));
  const thanksLine = h("div.fb-thanks-line");
  const thanksNote = h("div.set-note", t("作者会看到的～"));
  const thanks = h("div.fb-thanks", { hidden: true },
    h("div.fb-thanks-big", "🥰"),
    thanksLine,
    thanksNote,
    h("div.fb-actions", h("button.pill-btn", { type: "button", onclick: () => form.again() }, t("再写一条"))));
  const rows = h("div.fb-list");
  const mine = h("div.fb-mine", { hidden: true }, h("div.fb-mine-title", t("我的反馈")), rows);
  // one thread: built once, so a check that lands while someone is typing keeps their words
  const msgs = h("div.fb-msgs");
  const answer = h("textarea.fb-text.fb-answer", { rows: 3, maxlength: 2000, "aria-label": t("回复作者"), placeholder: t("想再说点什么？") });
  const answerStatus = h("div.fb-status", { role: "status", "aria-live": "polite" });
  const answerSend = h("button.pill-btn.filled", { type: "button", onclick: () => followup() }, t("发送"));
  const remove = h("button.link.fb-delete", { type: "button", onclick: () => {
    if (!sureDelete) { sureDelete = true; remove.textContent = t(SURE_DELETE); return; }
    deleteThread(store, current);
    show(null);
  } });
  const threadBox = h("div.fb-thread", { hidden: true },
    h("button.link.fb-back", { type: "button", onclick: () => show(null) }, t("‹ 返回")),
    msgs, answer, h("div.fb-actions", answerStatus, answerSend), remove);
  sheet.set([formBox, thanks, mine, threadBox]);

  function show(secret) {
    current = secret;
    sureDelete = false;
    answer.value = "";
    answerStatus.textContent = "";
    update();
    latest();
  }

  /** A thread opens at its newest message (like the Mac's), not at what I wrote first. */
  function latest() {
    if (current) msgs.lastElementChild?.scrollIntoView?.({ block: "nearest" });
  }

  async function followup() {
    const secret = current;
    answerSend.disabled = true;
    answerStatus.textContent = t("正在发送…");
    answerStatus.classList.remove("err");
    const r = await sendFollowup({ ...relayOptions(), secret, text: answer.value });
    answerSend.disabled = false;
    if (current !== secret) return;
    answerStatus.textContent = r === "sent" ? t("发出去啦") : t(FOLLOWUP_MESSAGES[r] ?? FOLLOWUP_MESSAGES.error, { n: 2000 });
    answerStatus.classList.toggle("err", r !== "sent");
    if (r === "sent") answer.value = "";
    drawThreads();
  }

  const bubble = (from, ts, text) => h(`div.fb-msg.${from}`,
    h("div.fb-msg-who", `${from === "author" ? t("作者") : t("你")} · ${day(ts)}`),
    h("div.fb-msg-text", from === "author" ? linked(text) : text));

  /** The list and the open thread, from the store. */
  function drawThreads() {
    if (current && !closed && visible()) markRead(store, current);
    const list = loadThreads(store);
    const thread = list.find((x) => x.secret === current);
    if (!thread) current = null;
    setChildren(rows, list.map((x) => h("button.fb-item", { type: "button", onclick: () => show(x.secret) },
      h("span.fb-item-icon", { "aria-hidden": "true" }, icon(x.category)),
      h("span.fb-item-text", x.text),
      h("span.fb-item-date", day(x.ts)),
      isUnread(x) ? h("span.fb-dot", { role: "img", "aria-label": t("有新回复") }) : null)));
    threadBox.hidden = !thread;
    mine.hidden = !!thread || !list.length;
    if (!thread) return;
    const unsure = thread.state === "sending";   // saved before sending, never confirmed
    setChildren(msgs, bubble("user", thread.ts, thread.text), thread.messages.map((m) => bubble(m.from, m.ts, m.text)),
      unsure ? h("div.set-note", t(UNCONFIRMED)) : thread.messages.length ? null : h("div.set-note", t("还没有回复。作者回复后会显示在这里。")));
    answer.hidden = answerSend.hidden = unsure;
    if (!sureDelete) remove.textContent = t("删除这台设备上的记录");
  }

  function update() {
    const st = form.state();
    const sent = st.status === "sent";
    drawThreads();
    formBox.hidden = sent || !!current;
    thanks.hidden = !sent || !!current;
    thanksLine.textContent = st.replyable ? st.message ?? "" : t("谢谢！已经收到啦");
    thanksNote.hidden = st.replyable;
    for (const b of segs) b.setAttribute("aria-checked", String(b.dataset.value === st.category));
    if (text.value !== st.text) text.value = st.text;
    if (contact.value !== st.contact) contact.value = st.contact;
    text.placeholder = st.placeholder;
    counter.textContent = `${st.count} / ${st.max}`;
    counter.classList.toggle("over", st.count > st.max);
    along.textContent = st.sentAlong;
    const err = !["idle", "sending", "sent"].includes(st.status);
    status.textContent = st.status === "idle" ? "" : (st.message ?? "");
    status.classList.toggle("err", err);
    send.disabled = !st.canSend;
    send.textContent = st.status === "sending" ? t("发送中…") : t("发送");
    text.disabled = contact.disabled = st.status === "sending";
  }
  redraw = () => { if (!closed) drawThreads(); };
  card.ownerDocument?.addEventListener("visibilitychange", onVisible);
  update();
  latest();
  pollThreads({ ...relayOptions(), force: true }).then((got) => { if (got) { redraw(); latest(); } });   // no request without an open ticket
  if (!current && !form.state().text) text.focus({ preventScroll: true });
  return { el: card, form };
}

/** The 「💬 意见反馈」 button in 设置 → 更多. */
export function feedbackButton(version) {
  return h("button.pill-btn", { type: "button", onclick: () => openFeedback({ version }) }, t("💬 意见反馈"));
}
