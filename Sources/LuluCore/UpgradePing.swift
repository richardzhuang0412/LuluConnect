import Foundation

/// v0.15.5 「📣 叫 TA 升级」: a normal TEXT message (every older version shows it as a regular text bubble + visit)
/// plus the additive field `upgradeTo` = the sender's app version. Older clients keep the field in `Message.extra`
/// and just show the text; a newer client whose own version is below `upgradeTo` adds a 「一键更新」 button.
public enum UpgradePing {
    /// Wire key (additive, docs/upgrade-compat.md §14).
    public static let field = "upgradeTo"

    /// v0.33: platform-neutral (the partner may be on a Mac, Windows, Linux, the web or Android; each updates its own way).
    /// The web sends the same words (web/js/core/upgrade.js pingText).
    public static func text(version: String) -> String {
        "我升级到 v\(version) 啦，你也更新一下吧～"  // i18n-ignore: wire text: old partners read it as is
    }

    /// The words shown for a text message: a ping with the usual sentence in the UI language, anything else as typed
    /// (web/js/core/upgrade.js pingShown).
    public static func shown(_ m: Message) -> String {
        guard L10n.language != "zh", let v = m.upgradeTo, m.text == text(version: v) else { return m.text ?? "" }
        return L("我升级到 v{version} 啦，你也更新一下吧～", ["version": v])
    }

    /// The ping message; nil when `version` is not a parseable version (nothing is sent then).
    /// `words` replaces the usual sentence for a partner on a version being stopped (CutoffNotice.oldPartnerText).
    public static func message(from: Role, version: String?, words: String? = nil, ts: Int64 = nowMs()) -> Message? {
        guard let v = AppVersion(version)?.description else { return nil }
        return Message(from: from, kind: .text, text: words ?? text(version: v), ts: ts, extra: [field: .string(v)])
    }

    /// Already pinged for my current version (`upgradePingSent` = the version I last pinged from).
    public static func alreadySent(mine: String?, sent: String?) -> Bool {
        guard let m = AppVersion(mine), let s = AppVersion(sent) else { return false }
        return s >= m
    }

    /// The button is offered only while the partner's version is known and older than mine and I have not pinged
    /// for this version yet (an upgrade of mine re-arms it).
    public static func canPing(mine: String?, partner: String?, sent: String?) -> Bool {
        guard let m = AppVersion(mine), let p = AppVersion(partner), p < m else { return false }
        return !alreadySent(mine: mine, sent: sent)
    }

    /// 「一键更新」 on a received ping: only when it names a version newer than mine (unparseable → plain text).
    public static func shouldShowUpdateButton(message: Message, mine: String?) -> Bool {
        guard message.kind == .text, let target = AppVersion(message.upgradeTo), let m = AppVersion(mine) else { return false }
        return target > m
    }
}

extension Message {
    /// v0.15.5 (optional, kind `text`): the sender's version in a 叫 TA 升级 ping. Lives in `extra`
    /// (older clients keep it there too); non-string values read as nil.
    public var upgradeTo: String? {
        if case .string(let s)? = extra[UpgradePing.field] { return s }
        return nil
    }
}
