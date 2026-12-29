// 设置 tab (SettingsWindow 通用 / 小工具 / 表情 as sections of one page, spec §3.3): 连接 · 我 · 显示 · 声音 · 表情 ·
// 通知和活跃检测 · 离线素材 · 待设置 / 更新日志 · 版本. Rendered when shown (cheap; it's text and a few controls).

import { h, setChildren, toast, nameOf, copyText } from "./dom.js";
import { stickerRules, hostedCode } from "./deps.js";
import { deleteRelayData } from "./setup.js";
import { seatRowText } from "../core/seat.js";   // Windows swaps seat.js: no Mac on the seat → just 「噜噜座」
import { stickerList, thumbEl } from "./assets.js";
import { quickBar } from "./compose.js";
import { toggle } from "./tools-tab.js";
import * as notify from "./notify.js";
import * as activity from "./activity.js";
import { prefs, SIZES, VOLUMES } from "./prefs.js";
import { KINDS, FIT_LABELS, DEFAULT_COLOR } from "./backdrop.js";
import { initPush, pushSection } from "./push-section.js";
import { helpButton, downloadButton } from "./help.js";
import { feedbackButton } from "./feedback.js";
import { getLang, t, tk } from "../core/i18n.js";
import { languageChoice, languageSettingVisible, setLanguageChoice } from "./lang.js";

const MODE = { couple: tk("情侣"), friend: tk("朋友"), solo: tk("一个人") };

/** The 「让它一直在线」 hint: a browser tip, so none in the Windows client (its own app, always running). */
export function keepAliveNote(desktop = null) {
  return desktop?.isDesktop ? null : t("让它一直在线：Chrome 设置 → 性能 → 「始终保持这些网站处于活动状态」→ 添加这个网站。");
}

/** The version line at the bottom of 设置: 「网页版 v0.25.0」, or 「Windows 版 v0.25.0」 / 「Linux 版 …」 / 「iOS 版 …」 / 「Android 版 v…（实验版）」 in the apps. */
export function versionLine(webVersion, desktop = null) {
  if (desktop?.isDesktop) {
    const name = t({ android: tk("Android 版"), ios: tk("iOS 版"), linux: tk("Linux 版") }[desktop.platform] || tk("Windows 版"));
    const tag = desktop.platform === "android" ? t("（实验版）") : "";
    return (desktop.version ? `${name} v${desktop.version}` : name) + tag;
  }
  return webVersion ? t("网页版 v{version}", { version: webVersion }) : t("网页版");
}

/**
 * Windows / Linux client with a newer release (windows/update-check.js, via preload getUpdateStateSync): the button
 * under the version line — 「⬆️ 更新到 vX（一键）」 (asks first, then downloads, checks the signature, installs and
 * reopens), 「⬆️ 有新版本 vX · 去下载」 where it can't update itself, or the progress text while it runs. Else null.
 */
export function desktopUpdateAction(desktop = null) {
  if (!desktop?.isDesktop || typeof desktop.getUpdateStateSync !== "function") return null;
  let st = null;
  try { st = desktop.getUpdateStateSync(); } catch { return null; }
  if (!st || !st.version) return null;
  if (st.busy) return { label: st.label, busy: true };
  const label = st.oneClick ? t("⬆️ 更新到 v{version}（一键）", { version: st.version }) : t("⬆️ 有新版本 v{version} · 去下载", { version: st.version });
  return { label, run: () => desktop.installUpdate?.() };
}

/** A row of options, one selected (segmented control). */
export function segmented(label, options, value, onPick) {
  return h("div.segmented", { role: "radiogroup", "aria-label": label }, options.map((o) =>
    h("button.seg", { type: "button", role: "radio", "aria-checked": String(o.value === value), onclick: () => onPick(o.value) }, t(o.label))));
}

export function createSettingsTab({ config, me, seatInfo, editConnection, leaveRelay = () => {},
  deleteRelay = async () => { if (await deleteRelayData(config)) leaveRelay(); }, setCharacter = () => {}, placeWindow, canPlaceWindow, openTodos, openChangelog, todoCount, version, appVersion = () => null, onPrefs, downloadAll, intimate, friendFirst = () => false,
  backdrop, layout, canChooseLayout, setLayout, canChooseBackdrop = () => false, modeSection = () => null, minimal = false, groupSection = () => null,
  pairsSection = () => null, pushPairs = [],
  outfitLabel = () => "", openWardrobe = null }) {
  const el = h("div.settings");
  let visible = false;
  let showAllStickers = false;
  const section = (title, ...children) => h("section.set-section", h("h3.set-title", title), children);
  /** A name for a section that code looks for (windows/renderer/desktop-early.js): the title gets translated. */
  const named = (id, el) => { if (el?.dataset) el.dataset.sec = id; return el; };
  const row = (label, ...right) => h("div.set-row", h("span.set-label", label), h("span.set-right", right));
  const note = (text) => h("div.set-note", text);
  initPush(pushPairs, () => render());   // 噜噜中转: the relay's push key arrives a moment later; every pair on the same sender

  function connection() {
    // 一个人用: no pair yet; 「和 TA 配对…」 opens the usual pairing form (js/ui/setup.js)
    if (config.server === "solo") {
      return section(t("连接"),
        row(t("配对"), t("还没有（一个人用）")),
        note(t("传话、串门、偷看要两个人配对。群不用配对：在下面「群」里建一个或加入。")),
        h("div.set-actions", h("button.pill-btn.filled", { type: "button", onclick: editConnection }, t("和 TA 配对…"))));
    }
    if (config.server === "hosted") {
      const secret = hostedCode.parse(config.pairCode);
      const shown = hostedCode.format(secret);
      const copy = async () => {
        try { await copyText(shown); toast(t("配对码复制好啦")); } catch { toast(t("没复制上，稍后再试")); }
      };
      return section(t("连接"),
        row(t("服务器"), t("噜噜中转（加密）")),
        row(t("配对码"), h("span.mono", shown.slice(0, 7) + " •••• " + shown.slice(-4))),
        row(t("座位"), t("{name}座", { name: nameOf(me) })),
        note(t("消息在这台设备上就加密了，作者的服务器读不到内容；它只知道你们什么时候在线、什么时候发了消息。")),
        h("div.set-actions",
          h("button.pill-btn", { type: "button", onclick: editConnection }, t("改连接设置…")),
          h("button.pill-btn", { type: "button", onclick: copy }, t("复制配对码")),
          h("button.pill-btn", { type: "button", onclick: () => deleteRelay() }, t("删除我们在中转上的数据"))));
    }
    const host = (() => { try { return new URL(config.databaseURL).host; } catch { return config.databaseURL; } })();
    return section(t("连接"),
      row(t("数据库"), h("span.mono", host)),
      row(t("配对码"), h("span.mono", config.pairCode.slice(0, 4) + " •••• " + config.pairCode.slice(-4))),
      row(t("座位"), seatRowText(nameOf(me))),
      h("div.set-actions", h("button.pill-btn", { type: "button", onclick: editConnection }, t("改连接设置…"))));
  }

  /** v0.30: 「造型」 row → 👗 造型衣橱 (pictures of every outfit). */
  const outfitRow = () => (openWardrobe ? row(t("造型@@one"), h("span.wd-row",
    h("span.wd-row-label", outfitLabel() || ""),
    h("button.pill-btn", { type: "button", onclick: () => openWardrobe() }, t("👗 造型衣橱…")))) : null);

  function meSection() {
    const s = seatInfo();
    if (config.server === "solo") {
      return section(t("我"),
        row(t("角色"), segmented(t("角色"), [{ value: "lulu", label: t("噜噜") }, { value: "lumei", label: t("噜妹") }], s.character, (v) => { if (v !== s.character) setCharacter(v); })),
        row(t("模式"), t(MODE.solo)),
        outfitRow(),
        note(t("换角色会重新打开页面。造型在「造型衣橱」里看着图挑，🍊 菜单 →「选择造型」也能换。")));
    }
    return section(t("我"),
      row(t("角色"), t("我是{name}", { name: nameOf(s.character) })),
      row(t("模式"), t(MODE[s.mode] ?? tk("情侣"))),
      outfitRow(),
      s.mode === "friend" ? note(t("朋友模式：可以选同一个角色；朋友动作优先，亲密动作也能用。")) : null,
      row(t("城市"), s.place?.name ?? t("还没设置")),
      note(t("角色、模式和城市跟着家里的 Mac 走（Mac 上 🍊 → 设置 → 通用）。")));
  }

  /** 语言 (docs/i18n.md): hidden until English is complete (developer flag). Choosing reloads the page. */
  const languageRow = () => (languageSettingVisible()
    ? row(t("语言"), segmented(t("语言"), [{ value: "system", label: t("跟随系统") }, { value: "zh", label: "中文" },   // i18n-ignore: a language names itself
      { value: "en", label: "English" }], languageChoice() ?? "zh", (v) => { if (v !== languageChoice()) setLanguageChoice(v); }))
    : null);

  function display() {
    const p = prefs.get();
    return section(t("显示@@section"),
      row(t("宠物大小"), segmented(t("宠物大小"), SIZES, SIZES.find((x) => Math.abs(x.value - p.petScale) < 0.01)?.value ?? null, (v) => { prefs.set({ petScale: v }); onPrefs(); render(); })),
      note(SIZES.some((x) => Math.abs(x.value - p.petScale) < 0.01)
        ? t("也可以把鼠标放到宠物身上，拖它右下角的小角。")
        : t("现在是拖出来的大小（×{n}），点上面的选项可以换回来。", { n: p.petScale.toFixed(2) })),
      canPlaceWindow() ? h("div.set-actions", h("button.pill-btn", { type: "button", onclick: () => { placeWindow(true); toast(t("放回右下角啦")); } }, t("放回右下角"))) : null,
      languageRow());
  }

  /** 桌宠模式 / 展开面板 (installed app only) and what the pet stands on (桌宠小窗 / the pet window / 置顶小窗). */
  function windowSection() {
    const styles = canChooseLayout();
    if (!backdrop || !(styles || canChooseBackdrop())) return null;
    const b = backdrop.settings();
    const kind = b.kind;
    const picker = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
      const f = picker.files?.[0];
      if (!f) return;
      try { await backdrop.setWallpaper(f); toast(t("对齐好啦：把窗口拖到别处试试")); } catch (e) { toast(e?.message || t("这张图片打不开")); }
      render();
    } });
    const has = backdrop.hasWallpaper();
    const size = backdrop.pictureSize();
    return section(styles ? t("窗口") : t("小窗"),
      styles ? row(t("样式"), segmented(t("窗口样式"), [{ value: "pet", label: t("桌宠模式") }, { value: "panel", label: t("展开面板") }], layout(), (v) => { if (v !== layout()) setLayout(v); })) : null,
      styles ? note(layout() === "pet"
        ? t("窗口只有宠物那么大：拖宠物 = 挪窗口，双击宠物打开面板，右键是 🍊 菜单。")
        : t("宠物和面板在同一个窗口里（以前的样子）。"))
        : note(t("桌宠小窗和置顶小窗里，噜噜站在什么背景上。拖噜噜 = 挪小窗，双击打开面板，右键是 🍊 菜单。")),
      row(t("背景"), segmented(t("背景"), KINDS, kind, (v) => { backdrop.set({ kind: v }); render(); })),
      kind === "wallpaper" ? h("div.wall-box",
        h("div.set-note", has
          ? t("用的是你选的桌面壁纸{size}，窗口画的是它背后那一块，看起来就像透明的。只存在这台电脑的浏览器里，不会上传。", { size: size ? (getLang() === "en" ? ` (${size.width}×${size.height})` : `（${size.width}×${size.height}）`) : "" })
          : t("选一下你现在的桌面壁纸图片（只要一次），窗口就会画上它背后那一块，看起来像透明的。图片只存在这台电脑的浏览器里，不会上传。")),
        h("div.set-actions",
          h("button.pill-btn" + (has ? "" : ".filled"), { type: "button", onclick: () => picker.click() }, has ? t("换一张…") : t("选择壁纸图片…")),
          has ? h("button.btn.small", { type: "button", onclick: async () => { await backdrop.clearWallpaper(); render(); } }, t("不用了")) : null,
          picker),
        has ? row(t("壁纸显示方式"), segmented(t("壁纸显示方式"), FIT_LABELS, b.fit, (v) => { backdrop.set({ fit: v }); render(); })) : null,
        note(t("找不到图片？Mac：系统设置 → 墙纸 看是哪张；自带的在 Finder 里 ⌘⇧G → /System/Library/Desktop Pictures。要和系统设置里的「填充屏幕」等选项一致。"))) : null,
      kind === "solid" ? row(t("颜色"), h("input.color-input", { type: "color", value: b.color, "aria-label": t("背景颜色"),
        oninput: (e) => backdrop.set({ color: e.target.value }) }), h("button.link", { type: "button", onclick: () => { backdrop.set({ color: DEFAULT_COLOR }); render(); } }, t("默认"))) : null);
  }

  function sound() {
    const p = prefs.get().sound;
    const set = (patch) => { prefs.set({ sound: { ...p, ...patch } }); onPrefs({ preview: patch.volume != null }); render(); };
    return section(t("声音"),
      h("label.set-row.check-row", h("span.set-label", t("声音（串门、爱心、气泡……会有小小的提示音）")), toggle(p.on, t("声音"), (v) => set({ on: v }))),
      row(t("音量"), segmented(t("音量"), VOLUMES.map((v) => ({ value: v.value, label: v.key })), p.volume, (v) => set({ volume: v }))),
      h("label.set-row.check-row", h("span.set-label", t("背景音乐（打开页面后放一首，不循环）")), toggle(p.bgm, t("背景音乐"), (v) => set({ bgm: v }))),
      h("div.set-actions", h("button.pill-btn", { type: "button", disabled: !p.on, onclick: () => onPrefs({ preview: true }) }, t("试听"))));
  }

  function stickers() {
    const bar = quickBar();
    const visible = stickerRules.visibleIds(stickerList(), intimate(), friendFirst());   // v0.26 friend: intimate ones last
    const demoted = stickerRules.demotedIds(stickerList(), friendFirst());
    const on = new Set(bar.stored());
    const byId = new Map(stickerList().map((s) => [s.id, s]));
    const flip = (s) => { toast(bar.toggle(s, visible)); render(); };
    const slots = bar.shown(visible, demoted).map((id) => byId.get(id)).filter(Boolean);
    return section(t("表情"),
      note(t("快捷栏放 8 个最爱。点下面的表情放进 / 拿下。")),
      h("div.sticker-grid.bar-edit", slots.map((s) => h("button.sticker.on-bar", { type: "button", title: t("从快捷栏拿下「{label}」", { label: t(s.label) }), onclick: () => flip(s) }, thumbEl(s, 40), h("span.sticker-label", t(s.label))))),
      h("button.link", { type: "button", "aria-expanded": String(showAllStickers), onclick: () => { showAllStickers = !showAllStickers; render(); } }, showAllStickers ? t("收起全部表情") : t("全部表情…")),
      showAllStickers ? h("div.sticker-grid", visible.map((id) => byId.get(id)).filter(Boolean).map((s) =>
        h("button.sticker", { type: "button", class: on.has(s.id) ? "on-bar" : null, title: on.has(s.id) ? t("从快捷栏拿下") : t("放进快捷栏"), onclick: () => flip(s) }, thumbEl(s, 40), h("span.sticker-label", t(s.label))))) : null);
  }

  function perms() {
    const n = notify.permission();
    const nLine = n === "granted" ? t("通知：已允许 ✓（TA 来消息、提醒你的时候，页面在后台也会弹通知）")
      : n === "denied" ? t("通知：被拒绝了。点地址栏左边的图标 → 网站设置 → 通知 → 允许，然后刷新页面。")
        : n === "unsupported" ? t("通知：这个浏览器不支持") : t("通知：还没允许。允许后，页面在后台也能提醒你。");
    const iLine = h("div.set-note", t("在不在电脑前：…"));
    const iBtn = h("button.pill-btn", { type: "button", hidden: true, onclick: async () => { await activity.requestIdle(); render(); } }, t("允许检测我在不在电脑前"));
    activity.idlePermission().then((i) => {
      iBtn.hidden = i !== "prompt";
      iLine.textContent = i === "granted" ? t("在不在电脑前：已允许 ✓（离开 5 分钟以上会重新计时）")
        : i === "denied" ? t("在不在电脑前：被拒绝了。地址栏左边的图标 → 网站设置 → 设备使用情况检测 → 允许。没有它时，按窗口是否在前台来算。")
          : i === "unsupported" ? t("在不在电脑前：这个浏览器不支持，按窗口是否在前台来算。")
            : t("在不在电脑前：允许后，喝水 / 站立 / 眼药水提醒只在你真的在用电脑时出现。");
    });
    return section(t("通知和活跃检测"),
      note(nLine),
      n === "default" ? h("div.set-actions", h("button.pill-btn", { type: "button", onclick: async () => { await notify.requestPermission(); render(); } }, t("允许通知"))) : null,
      iLine, h("div.set-actions", iBtn),
      keepAliveNote(globalThis.window?.luluDesktop) ? note(keepAliveNote(globalThis.window?.luluDesktop)) : null);
  }

  function offline() {
    if (globalThis.window?.luluDesktop?.platform === "ios") return null;   // the app already holds every asset (App 包里自带 web/assets); no cache to fill
    const status = h("div.set-note", t("宠物的动作会边用边下载；也可以一次下完，没网也能用。"));
    const btn = h("button.pill-btn", { type: "button", onclick: async () => {
      btn.disabled = true;
      await downloadAll((done, total, bytes) => { status.textContent = t("下载中 {done}/{total}", { done, total }) + (bytes ? ` · ${(bytes / 1048576).toFixed(1)} MB` : ""); });
      status.textContent = t("全部素材都在这台电脑上了 ✓");
      btn.disabled = false;
    } }, t("下载全部素材（离线可用）"));
    return section(t("离线素材"), status, h("div.set-actions", btn));
  }

  function more() {
    const n = todoCount();
    return section(t("更多"),
      h("div.set-actions",
        h("button.pill-btn", { type: "button", onclick: () => openTodos("todo") }, n ? t("待设置（{n}）", { n }) : t("待设置")),
        h("button.pill-btn", { type: "button", onclick: () => openTodos("set") }, t("已设置")),
        h("button.pill-btn", { type: "button", onclick: openChangelog }, t("更新日志")),
        downloadButton(),
        helpButton(t("帮助 / 常见问题")),
        feedbackButton(appVersion)),
      h("div.set-version", version()),
      updateButton());
  }

  function updateButton() {
    const u = desktopUpdateAction(globalThis.window?.luluDesktop);
    if (!u) return null;
    if (u.busy) return h("div.set-note", u.label);
    return h("div.set-actions", h("button.pill-btn.filled", { type: "button", onclick: u.run }, u.label));
  }

  // Background refreshes (heartbeats, presence, group events) rebuild the whole tab; while the person is typing in one
  // of its fields that would throw the caret out (and anything a field does not keep), so they wait until focus leaves
  // the tab. Clicks inside the tab re-render at once (`renderNow`, what the sections get).
  const typing = () => {
    const a = el.ownerDocument.activeElement;
    return !!a && el.contains(a) && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !/^(button|checkbox|radio|file|color|range|submit)$/.test(a.type)));
  };
  let pending = false;
  el.addEventListener("focusout", (e) => {
    if (pending && !(e.relatedTarget && el.contains(e.relatedTarget))) { pending = false; renderNow(); }
  });
  function render() {
    if (visible && typing()) { pending = true; return; }
    renderNow();
  }

  function renderNow() {
    if (!visible) return;
    pending = false;
    const y = el.scrollTop;
    // 极简模式: no pet, so no size / window / character sounds / sticker pictures / sprite downloads.
    if (minimal) setChildren(el, modeSection(), perms(), pushSection(renderNow), connection(), pairsSection(renderNow), groupSection(renderNow), named("me", meSection()), more());
    else setChildren(el, connection(), pairsSection(renderNow), groupSection(renderNow), named("me", meSection()), modeSection(), named(canChooseLayout() ? "window" : "backdrop", windowSection()), display(), sound(), stickers(), perms(), pushSection(renderNow), offline(), more());
    el.scrollTop = y;
  }

  return { el, show() { visible = true; renderNow(); }, hide() { visible = false; }, render };
}
