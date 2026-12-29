// The reply bubble's rules (「回复」 on TA's bubble). Port of Sources/LuluCore/QuickReply.swift. No DOM, no network.
import { clipUTF16, field, graphemes } from "./wire.js";
import { tk } from "./i18n.js";

/** Said when the bubble's pair was removed meanwhile (= QuickReply.pairGone). */
export const PAIR_GONE = tk("这个配对已经解除了，没发出去");
/** Most characters of the quoted line. */
export const PREVIEW_LENGTH = 24;

/** The one-line quote of the message being answered (null = nothing to quote). `label` = a sticker's name. */
export function replyPreview(msg, label = null) {
  let raw = null;
  if (msg.kind === "text") raw = msg.text;
  else if (msg.kind === "sticker") raw = label || msg.stickerId ? `［${label || msg.stickerId}］` : null;
  if (typeof raw !== "string") return null;
  const chars = graphemes(raw.replace(/\n/g, " ").trim());
  return chars.length > PREVIEW_LENGTH ? chars.slice(0, PREVIEW_LENGTH).join("") + "…" : chars.join("");
}

/**
 * What a reply sends, in order (send() partials). No wire format carries words and a sticker in one, so they are two:
 * the words (with the quote) first, then a plain sticker. A sticker alone carries the quote itself (optional fields
 * older versions keep and ignore). Nothing typed and no sticker = [].
 */
export function replyParts({ text = "", sticker = null }, targetId, preview) {
  const quote = {};
  if (field(targetId) != null) quote.replyTo = targetId;
  if (preview != null) quote.replyPreview = clipUTF16(preview, 64);
  const out = [];
  const words = text.trim();
  if (words) out.push({ kind: "text", text: words, extra: quote });
  if (sticker) out.push({ kind: "sticker", stickerId: sticker.id, label: sticker.label, ...(out.length ? {} : { extra: quote }) });
  return out;
}
