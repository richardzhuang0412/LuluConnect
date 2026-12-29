// 「表情」 in the reply bubble: the 传话 sticker list (快捷栏 = my favourites and recents first, 全部表情, 搜表情) alone in a
// sheet. `replySheet` is the same with 传话's text box on top, for where the bubble cannot take the keyboard (the
// Android floating pet). Nothing is sent from here: what was chosen is handed back.
import { openSheet, closeSheet, setSheetDoc } from "./sheets.js";
import { createCompose } from "./compose.js";
import { toast } from "./dom.js";
import { t } from "../core/i18n.js";

/** → {done: Promise<result | null>, close()}; null = closed without choosing: ✕, Esc, outside tap, another sheet. */
function open({ title, subtitle = null, intimate = true, friend = false, doc = null, withText = false, partner = "TA", draft = "", onDraft }) {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let result = null;
  let closed = false;
  let sheet = null;
  const finish = (value) => {
    result = value;
    resolve(result);
    if (!closed) closeSheet();
  };
  const compose = createCompose({
    onText: onDraft,   // typed words outlive the sheet (✕, Esc, Android Back): the next one starts with them
    send: (p) => {
      const typed = compose.el.querySelector?.("textarea")?.value ?? "";
      // 发送 is off over 500 (the counter says so); a sticker must not send the words cut short either.
      if (withText && typed.length > 500) { toast(t("太长啦：最多 500 个字")); compose.focus(); return false; }
      if (p.kind === "text") finish({ text: p.text, sticker: null });
      else finish(withText ? { text: typed, sticker: { id: p.stickerId, label: p.label } } : { id: p.stickerId, label: p.label });
      return true;   // counted as used, like a sticker sent from 传话
    },
    act: () => {},
  });
  compose.el.classList.add("sticker-pick");
  if (withText) {
    compose.el.classList.add("with-text");
    compose.setPartner(partner, null);
    compose.setText(draft);
  }
  compose.setPolicy(intimate, friend);
  compose.render();
  const was = doc ? setSheetDoc(doc) : null;
  try {
    sheet = openSheet({ icon: withText ? "💬" : "😊", title, subtitle, body: [compose.el], onClose: () => { closed = true; resolve(result); } });
  } finally {
    if (doc) setSheetDoc(was);
  }
  doc?.defaultView?.addEventListener("pagehide", () => resolve(result), { once: true });
  compose.showAll(true);
  if (withText) compose.focus();
  return { done, close: () => { if (!closed && sheet) closeSheet(); } };
}

/** → {done: Promise<{id, label} | null>, close()}. intimate / friend: the rules of the person being answered.
 *  doc: open it in that document (the 置顶小窗). */
export const pickSticker = (options) => open(options);

/** → {done: Promise<{text, sticker: {id, label} | null} | null>, close()}. quote: the line being answered. */
export const replySheet = ({ quote = null, ...options }) => open({ ...options, withText: true, subtitle: quote ? `↩ ${quote}` : null });
