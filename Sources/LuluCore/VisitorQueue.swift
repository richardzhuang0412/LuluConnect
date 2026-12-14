// Visitor queue rules (multi-pair phase 3): a second pair's visitor waits for the one on screen.
// Pure logic; VisitController owns the actual walking.
import Foundation

extension Visits {
    /// Longest a queued visitor waits before it is dropped to the away / queued batch instead of walking in late.
    public static let visitorMaxWait: TimeInterval = 120
    /// Most pairs that can wait at once.
    public static let visitorQueueCap = 3

    /// Today's busy check (VisitController.partner): a non-local message from another pair while a visitor is here.
    /// nil incoming pair → false (today's home-pet fallback stays for it).
    public static func queuesBehindVisitor(local: Bool, visitorPresent: Bool, incoming: String?, visitor: String?) -> Bool {
        guard !local, visitorPresent, let incoming else { return false }
        return incoming != visitor
    }
}

public struct VisitorQueue<Item> {
    public enum Offer: Equatable { case queued, joined, overflow }

    private struct Group { var pair: String; var since: TimeInterval; var items: [Item] }
    private var groups: [Group] = []
    public var maxWait: TimeInterval
    private let cap: Int

    public init(maxWait: TimeInterval = Visits.visitorMaxWait, cap: Int = Visits.visitorQueueCap) {
        self.maxWait = maxWait
        self.cap = cap
    }

    /// Waiting order.
    public var pairs: [String] { groups.map(\.pair) }
    public var isEmpty: Bool { groups.isEmpty }

    /// A pair already waiting takes the message into its group; a new pair queues unless the queue is full.
    public mutating func offer(_ item: Item, pair: String, now: TimeInterval) -> Offer {
        if let i = groups.firstIndex(where: { $0.pair == pair }) {
            groups[i].items.append(item)
            return .joined
        }
        guard groups.count < cap else { return .overflow }
        groups.append(Group(pair: pair, since: now, items: [item]))
        return .queued
    }

    /// Stale groups (now − first arrival > maxWait) come out as `late`, in order; then the first fresh group is admitted.
    public mutating func next(now: TimeInterval) -> (admit: (pair: String, items: [Item])?, late: [Item]) {
        var late: [Item] = []
        while let g = groups.first, now - g.since > maxWait {
            late += g.items
            groups.removeFirst()
        }
        guard !groups.isEmpty else { return (nil, late) }
        let g = groups.removeFirst()
        return ((g.pair, g.items), late)
    }

    /// When the oldest waiting group goes stale (its first arrival + maxWait); nil when nobody waits. The visitor on
    /// screen can stay for as long as its pair keeps chatting, so the owner arms a timer for this instead of waiting for it.
    public var nextDeadline: TimeInterval? { groups.map { $0.since + maxWait }.min() }

    /// Takes out every stale group (now − first arrival > maxWait), in waiting order, without admitting anyone.
    public mutating func takeStale(now: TimeInterval) -> [Item] {
        let stale = groups.filter { now - $0.since > maxWait }
        guard !stale.isEmpty else { return [] }
        groups.removeAll { now - $0.since > maxWait }
        return stale.flatMap(\.items)
    }

    /// A pair that was removed: its waiting messages are handed back to be dropped.
    public mutating func drop(pair: String) -> [Item] {
        guard let i = groups.firstIndex(where: { $0.pair == pair }) else { return [] }
        return groups.remove(at: i).items
    }

    /// A waiting message answered / read / deleted elsewhere must not walk in later. A group left empty goes away and frees its slot.
    public mutating func withdraw(id: String, idOf: (Item) -> String) -> Item? {
        for i in groups.indices {
            if let j = groups[i].items.firstIndex(where: { idOf($0) == id }) {
                let item = groups[i].items.remove(at: j)
                if groups[i].items.isEmpty { groups.remove(at: i) }
                return item
            }
        }
        return nil
    }

    public mutating func removeAll() -> [Item] {
        defer { groups = [] }
        return groups.flatMap(\.items)
    }
}
