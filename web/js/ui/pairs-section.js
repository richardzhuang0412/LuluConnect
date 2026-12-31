// 设置 → 配对 (multi-pair): the pairs on this device, right after 连接. One pair: 「配对 · 只和噜妹」 and 「添加配对…」
// (a single-pair user's only new thing). Two or more: one row per pair (name, 备注, 情侣 / 朋友, server, 当前) with
// 设为当前 / 改备注 / 解除这个配对. 添加配对… runs the usual pairing form (js/ui/setup.js) with a 情侣 / 朋友 choice and
// saves through the runtime (js/ui/pairs-runtime.js rt.add); never the character, which is the profile's.
// 一个人用 (zero pairs): nothing here; 连接 →「和 TA 配对…」 adds the first pair.

import { h, toast, nameOf } from "./dom.js";
import { createSetup } from "./setup.js";
import { MAX_PAIRS, ALIAS_MAX, pairIdFor } from "../core/pairs.js";
import { storedConfig } from "../core/config.js";
import { SEAT_UNVERIFIED_KEY } from "../core/seat-pick.js";
import { t, tk } from "../core/i18n.js";

const MODE = { couple: tk("情侣"), friend: tk("朋友") };
const otherSeat = (seat) => (seat === "lulu" ? "lumei" : "lulu");

function serverName(config) {
  if (config.server === "hosted") return t("噜噜中转");
  try { return new URL(config.databaseURL).host; } catch { return t("自己的 Firebase"); }
}

/** The pairing form's hooks for a new pair: `exists` (this code is a pair here already, either seat) and `persist`. */
export function addPairHooks(rt) {
  return {
    async exists(cfg) {
      try { return !!rt.get(await pairIdFor(storedConfig(cfg))); } catch { return false; }
    },
    async persist(cfg, { seatUnverified, mode }) {
      const pair = await rt.add({ config: cfg, mode });   // throws "full" / "duplicate"
      if (seatUnverified) pair.store.set(SEAT_UNVERIFIED_KEY, seatUnverified);
      else pair.store.remove(SEAT_UNVERIFIED_KEY);
    },
  };
}

/**
 * 设置 → 连接 →「删除我们在中转上的数据」. One pair (or none): exactly today's — `deleteRelayData(config)` (its own
 * confirm), then `leaveRelay()` (local history kept, back to the welcome page). Two or more: through the runtime, so
 * the next pair is promoted instead of every pair going dormant: confirm → `rt.remove(primary, {relay: true})` (the
 * relay delete first; a failure changes nothing here) → reload. The runtime is spent after it: nothing rewrites
 * `lulupet.config` with the deleted pair before the reload.
 */
export async function deleteOurRelayData({ rt, config, deleteRelayData, leaveRelay, reload = () => globalThis.location.reload(),
  confirm = (text) => globalThis.window.confirm(text), say = (text) => toast(text, 6000), onRemoving = () => {}, onRemoveFailed = () => {} }) {
  if (!rt || rt.count() < 2) {
    if (await deleteRelayData(config, rt?.primary()?.channel)) leaveRelay();
    return;
  }
  const primary = rt.primary();
  const name = primary.name();
  if (!confirm(t("会删掉噜噜中转上你们这对的所有消息和状态，这台设备也解除和{name}的配对（这一对的聊天记录仍留在这台设备上），下一个配对接着用。TA 那边如果还开着，会重新出现在线状态。\n\n确定删除？", { name }))) return;
  onRemoving(primary);
  let r;
  try {
    r = await rt.remove(primary.id, { relay: true });
  } catch (e) {
    if (e?.message === "reload") { reload(); return; }
    onRemoveFailed(primary);
    say(t("没删成（{reason}），这台设备上什么都没动，稍后再试", { reason: e?.status ? "HTTP " + e.status : t("连不上") }));
    return;
  }
  say(t("中转上的数据删掉了，和{name}的配对也解除了", { name }));
  if (r?.reload) reload();
}

/**
 * @param {object} o
 *   rt               the pairs runtime
 *   openSheet / closeSheet   js/ui/sheets.js
 *   rerender         re-draw the 设置 tab
 *   modeOf           (pair) → "couple" | "friend" (the app knows the primary's from my seat)
 *   onRemoving / onRemoveFailed   (pair) → before rt.remove (the app closes the 记录 tab's database) / after it failed
 *   reload           after a removal answered {reload: true}
 * @returns {Node|null}
 */
export function pairsSection({ rt, openSheet, rerender, closeSheet = () => {}, modeOf = (p) => (p.item.mode === "friend" ? "friend" : "couple"),
  onRemoving = () => {}, onRemoveFailed = () => {}, reload = () => globalThis.location.reload() }) {
  const pairs = rt.list();
  if (pairs.length === 0) return null;
  const full = pairs.length >= MAX_PAIRS;
  const addBtn = h("button.pill-btn", { type: "button", disabled: full, onclick: () => addPair() }, t("添加配对…"));
  const actions = h("div.set-actions", addBtn);
  const fullNote = full ? h("div.set-note", t("最多 {n} 个配对", { n: MAX_PAIRS })) : null;

  function addPair() {
    const { exists, persist } = addPairHooks(rt);
    const onSave = () => { closeSheet(); toast(t("添加好啦：🍊 →「和谁玩」里可以换")); rerender(); };
    openSheet({ icon: "➕", title: t("添加配对"),
      body: createSetup({ current: null, heading: t("添加配对"), askMode: true, persist, exists, onSave }).el });
  }

  if (pairs.length === 1) {
    return h("section.set-section.pairs-one",
      h("div.set-row", h("span.set-label", t("配对 · 只和{name}", { name: pairs[0].name() }))),
      actions, fullNote);
  }

  const current = rt.current();
  const rowOf = (pair) => {
    const ch = pair.st.partner?.character === "lulu" || pair.st.partner?.character === "lumei" ? pair.st.partner.character : otherSeat(pair.config.seat);
    const alias = pair.item.alias;
    const meta = [alias ? nameOf(ch) : null, t(MODE[modeOf(pair)]), serverName(pair.config), pair === current ? t("当前") : null].filter(Boolean).join(" · ");
    return h("div.pair-row",
      h("div.set-row", h("span.set-label", h("b", pair.name())), h("span.set-right.muted.small", meta)),
      h("div.set-actions",
        pair === current ? null : h("button.pill-btn", { type: "button", onclick: () => {
          rt.setCurrent(pair.id).then(() => rerender()).catch((e) => console.error(e));
        } }, t("设为当前")),
        h("button.pill-btn", { type: "button", onclick: () => rename(pair) }, t("改备注")),
        h("button.pill-btn", { type: "button", onclick: () => confirmRemove(pair) }, t("解除这个配对"))));
  };

  function rename(pair) {
    const v = globalThis.prompt?.(t("给{name}起个备注（最多 {n} 个字，留空就不用备注）", { name: pair.name(), n: ALIAS_MAX }), pair.item.alias ?? "");
    if (v == null) return;
    rt.setAlias(pair.id, v).then(() => rerender()).catch((e) => console.error(e));
  }

  function confirmRemove(pair) {
    const name = pair.name();
    const relayBox = pair.config.server === "hosted" ? h("input", { type: "checkbox" }) : null;
    const msg = h("div.field-msg.bad", { hidden: true });
    const go = h("button.btn.danger", { type: "button", onclick: async () => {
      go.disabled = true;
      msg.hidden = true;
      onRemoving(pair);
      let r;
      try {
        r = await rt.remove(pair.id, { relay: !!relayBox?.checked });
      } catch (e) {
        if (e?.message === "reload") { closeSheet(); reload(); return; }   // an earlier removal already needs a reload
        onRemoveFailed(pair);
        // rt.remove rejects before any local change when the relay delete fails (the only expected failure)
        msg.textContent = relayBox?.checked
          ? t("没解除：中转上的数据没删成（{reason}），这台设备上什么都没动，稍后再试", { reason: e?.status ? "HTTP " + e.status : t("连不上") })
          : t("没解除成功，稍后再试");
        msg.hidden = false;
        go.disabled = false;
        return;
      }
      closeSheet();
      if (r?.reload) { reload(); return; }
      toast(t("和{name}的配对解除了", { name }));
      rerender();
    } }, t("解除"));
    openSheet({ icon: "✂️", title: t("解除配对"), body: h("div.pair-remove",
      h("p", t("解除和{name}的配对？这台设备不再收发这一对的消息，聊天记录仍留在这台设备上。", { name })),
      relayBox ? h("label.set-row.check-row", relayBox, h("span.set-label", t("同时删掉中转上的数据"))) : null,
      msg,
      h("div.row-end", h("button.btn", { type: "button", onclick: () => closeSheet() }, t("取消")), go)) });
  }

  return h("section.set-section", h("h3.set-title", t("配对")), pairs.map(rowOf), actions, fullNote);
}
