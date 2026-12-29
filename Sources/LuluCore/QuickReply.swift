import Foundation

/// The reply bubble's rules (「回复」 on TA's bubble): what goes out for typed words and / or a sticker.
/// Web counterpart: web/js/core/reply.js (same cases in both test suites).
public enum QuickReply {
    /// Said when the bubble's pair was removed meanwhile (= web/js/core/reply.js PAIR_GONE).
    public static var pairGone: String { L("这个配对已经解除了，没发出去") }
    /// Most characters of the quoted line.
    public static let previewLength = 24

    /// The quote of a reminder being answered. Wire text (always Chinese); `shownQuote` translates it where it is shown.
    public static func remindQuote(_ kind: ReminderKind?) -> String? {
        switch kind {
        case .water?: return LK("💧 喝水提醒")
        case .stand?: return LK("🧍 站立提醒")
        default: return nil
        }
    }
    /// A received quote as shown: a reminder's in the UI language, anything else as sent.
    public static func shownQuote(_ quote: String) -> String {
        quote == remindQuote(.water) || quote == remindQuote(.stand) ? L(quote) : quote
    }

    /// The one-line quote of the message being answered (nil = nothing to quote).
    public static func preview(_ raw: String?) -> String? {
        raw.map { s in
            let oneLine = s.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
            return oneLine.count > previewLength ? String(oneLine.prefix(previewLength)) + "…" : oneLine
        }
    }

    /// The messages a reply is, in send order. No wire format carries words and a sticker in one, so they are two:
    /// the words (with the quote) first, then a plain sticker. A sticker alone carries the quote itself (`replyTo`,
    /// an optional field older versions keep and ignore: they show an ordinary sticker). Nothing typed and no
    /// sticker = [].
    public static func messages(text: String, stickerId: String?, stickerLabel: String?, to targetId: String,
                                preview: String?, from: Role, ts: Int64 = nowMs()) -> [Message] {
        var out: [Message] = []
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { out.append(.reply(words, to: targetId, preview: preview, from: from, ts: ts)) }
        if let stickerId {
            var m = Message.sticker(stickerId, from: from, ts: ts, label: stickerLabel)
            if out.isEmpty {
                m.replyTo = WireLimits.field(targetId)
                m.replyPreview = preview.map { WireLimits.clipUTF16($0, max: WireLimits.maxField) }
            }
            out.append(m)
        }
        return out
    }
}
