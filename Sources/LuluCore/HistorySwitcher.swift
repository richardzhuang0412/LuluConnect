// 记录 person switcher rules (multi-pair phase 3): with 2+ pairs the user can read any pair's history
// without changing the current pair. Pure logic; the panel lives in the app target.
import Foundation

public enum HistorySwitcher {
    public static func shows(pairCount: Int) -> Bool { pairCount >= 2 }

    /// The pair 记录 opens on: `requested` if it is still a pair, else the current one, else the first.
    public static func initial(requested: String?, current: String?, ids: [String]) -> String? {
        if let requested, ids.contains(requested) { return requested }
        if let current, ids.contains(current) { return current }
        return ids.first
    }

    /// After the pair list / current pair changed: the viewed pair if it still exists, else `initial(nil, …)`.
    public static func after(viewed: String?, current: String?, ids: [String]) -> String? {
        if let viewed, ids.contains(viewed) { return viewed }
        return initial(requested: nil, current: current, ids: ids)
    }

    /// Where the 记录 chat bar sends: the viewed pair if it still exists, nil = drop (never redirected).
    public static func chatTarget(viewed: String?, ids: [String]) -> String? {
        guard let viewed, ids.contains(viewed) else { return nil }
        return viewed
    }

    /// A live text / sticker while 记录 is key and in use is read without a bubble only if it is the viewed pair's.
    public static func liveRead(incoming: String?, viewed: String?) -> Bool {
        incoming != nil && incoming == viewed
    }

    /// Looking at 记录 is reading it: while the panel is open on 「记录」 the pair it shows (opened on it, picked on the
    /// switcher, or a message of that pair arriving meanwhile) has everything read, as if each bubble had been
    /// acknowledged. Only that pair, never another; with one pair the same. nil = nothing to read.
    public static func readOnView(showingHistory: Bool, viewed: String?, ids: [String]) -> String? {
        guard showingHistory, let viewed, ids.contains(viewed) else { return nil }
        return viewed
    }

    /// A card's 「看看」: the single pair its messages came from, else the current pair.
    public static func cardPair(_ pairs: [String?], current: String?) -> String? {
        guard let first = pairs.first, let id = first, pairs.allSatisfy({ $0 == id }) else { return current }
        return id
    }
}
