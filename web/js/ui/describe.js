// Text for a message (notifications, the away card, the 记录 tab); moved out of the v1 stage.js.

import { nameOf } from "./dom.js";
import { stickerById } from "./assets.js";
import { UNKNOWN_KIND, decodeReply, replyLine, unknownStickerText, reminderKind, remindBubble } from "./deps.js";
import { t } from "../core/i18n.js";
import { pingShown } from "../core/upgrade.js";

/** Text for a message bubble (also used by notifications and the away card). */
export function describe(msg) {
  const name = nameOf(msg.character || msg.from);
  if (msg.kind === "text") return { line: pingShown(msg) };
  if (msg.kind === "sticker") {
    const s = stickerById(msg.stickerId);
    return s ? { line: t(s.label), sticker: s } : { line: unknownStickerText(msg) };
  }
  if (msg.kind === "poke") return { line: t("{name}给你发了一颗爱心 ❤️", { name }) };
  if (msg.kind === "visit") return { line: t("{name}跑来找你玩啦", { name }) };
  const kind = reminderKind(msg);
  if (kind) {
    const b = remindBubble(kind, name);
    return { line: b.line, header: b.header, remind: kind };
  }
  const reply = decodeReply(msg);
  if (reply) return { line: replyLine(reply) };
  return { line: t(UNKNOWN_KIND) };
}
