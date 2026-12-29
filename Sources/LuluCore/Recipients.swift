// Recipient picker rules (multi-pair phase 2): which pair an explicit send goes to.
// Pure logic; the window lives in the app target.
import Foundation

/// What the user is about to send explicitly. Only the log name and the picker title depend on it.
public enum SendItem: Equatable, Sendable {
    case text, heart, visit
    case remind(ReminderKind)
    case sticker(String)

    public var logName: String {
        switch self {
        case .text: return "text"
        case .heart: return "heart"
        case .visit: return "visit"
        case .remind: return "remind"
        case .sticker: return "sticker"
        }
    }
}

/// One pair as the picker sees it, before the rules run.
public struct RecipientCandidate: Equatable, Sendable {
    public var id: String
    public var name: String
    public var character: PetCharacter
    public var outfit: String?
    public var online: Bool?
    /// Effective mode is couple (only decides the tag).
    public var couple: Bool

    public init(id: String, name: String, character: PetCharacter, outfit: String?, online: Bool?, couple: Bool) {
        self.id = id; self.name = name; self.character = character
        self.outfit = outfit; self.online = online; self.couple = couple
    }
}

public struct RecipientRow: Equatable, Sendable {
    public var id: String
    public var name: String
    public var character: PetCharacter
    public var outfit: String?
    public var online: Bool?
    /// "情侣" | "朋友": information only, every row is selectable.
    public var tag: String
    public var isCurrent: Bool
}

public enum RecipientPicker {
    public static func needsPicker(pairCount: Int) -> Bool { pairCount >= 2 }

    public static func title(for item: SendItem) -> String {
        if case .visit = item { return L("去找谁串门？") }
        return L("发给谁？")
    }

    /// Candidate order is kept. The item never changes a row (a friend pair can receive an
    /// explicitly sent intimate sticker), it only sets the title.
    public static func rows(_ c: [RecipientCandidate], current: String?, item: SendItem) -> [RecipientRow] {
        c.map {
            RecipientRow(id: $0.id, name: $0.name, character: $0.character, outfit: $0.outfit,
                         online: $0.online, tag: $0.couple ? L("情侣") : L("朋友"), isCurrent: $0.id == current)
        }
    }

    public static func initialSelection(_ rows: [RecipientRow]) -> String? {
        (rows.first(where: \.isCurrent) ?? rows.first)?.id
    }

    /// Up / down by `delta`, clamped at both ends (no wrap).
    public static func move(_ selected: String?, by delta: Int, in rows: [RecipientRow]) -> String? {
        guard !rows.isEmpty else { return nil }
        let i = rows.firstIndex(where: { $0.id == selected }) ?? 0
        return rows[min(max(i + delta, 0), rows.count - 1)].id
    }

    /// nil = the set of pair ids changed (the picker cancels); else the id to keep selected.
    public static func reselect(previous: String?, oldRows: [RecipientRow], newRows: [RecipientRow]) -> String?? {
        guard Set(oldRows.map(\.id)) == Set(newRows.map(\.id)) else { return nil }
        return .some(previous)
    }

    /// A visitor from another pair is on the desk, so the send goes out directly
    /// instead of making my pet travel. A nil `visitorPair` means the current pair.
    public static func sendsDirect(target: String, current: String?, visitorHere: Bool, visitorPair: String?) -> Bool {
        visitorHere && (visitorPair ?? current) != target
    }

    /// Whether a Return in the picker sends. Not a key-repeat (Return held down since compose's 传话 / 搜表情), and not
    /// a key-down from before the picker was on screen (queued for the panel that asked): the user has to see the
    /// choice first. `keyDownAt` / `shownAt` are system-uptime seconds; nil `shownAt` = not shown yet.
    public static func returnConfirms(isRepeat: Bool, keyDownAt: TimeInterval, shownAt: TimeInterval?) -> Bool {
        guard !isRepeat, let shownAt else { return false }
        return keyDownAt >= shownAt
    }

    /// The draft of a compose panel that opens (⌃⌥M, double-click, Dock) while a 传话 picker is still open: the
    /// picker is cancelled and its text moves into the new panel; an explicit `requested` draft wins.
    public static func composeDraft(requested: String, pickerDraft: String?) -> String {
        requested.isEmpty ? pickerDraft ?? "" : requested
    }
}
