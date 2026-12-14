import CryptoKit
import Foundation

// Multi-pair (多个配对), phase 1: one profile holds up to `PairsState.maxPairs` pairs. `items[0]` is the primary
// (it keeps every legacy key and file); `current` is the pair sends go to. Pure data and rules, no I/O.

public struct PairEntry: Codable, Equatable, Sendable {
    public var id: String
    public var config: AppConfig
    public var alias: String?
    public var addedAt: Int64

    public init(id: String, config: AppConfig, alias: String? = nil, addedAt: Int64) {
        self.id = id
        self.config = config
        self.alias = alias
        self.addedAt = addedAt
    }

    private enum CodingKeys: String, CodingKey { case id, config, alias, addedAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        config = try c.decode(AppConfig.self, forKey: .config)
        alias = (try? c.decodeIfPresent(String.self, forKey: .alias)) ?? nil
        addedAt = (try? c.decodeIfPresent(Int64.self, forKey: .addedAt)) ?? 0
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(config, forKey: .config)
        try c.encodeIfPresent(alias, forKey: .alias)
        try c.encode(addedAt, forKey: .addedAt)
    }
}

public enum PairsError: Error, Equatable, Sendable {
    case full, duplicate, incomplete, notPaired, unknownPair
}

public struct PairRemoval: Equatable, Sendable {
    public var removed: PairEntry
    public var wasPrimary: Bool
    /// Set when the primary was removed: the entry that is now `items[0]` (nil when none is left).
    public var newPrimary: PairEntry?
    /// The current pair's id after the removal (nil when no pair is left).
    public var newCurrent: String?
}

public struct PairsState: Codable, Equatable, Sendable {
    public static let maxPairs = 5
    public static let aliasMaxLength = 12

    public var v: Int
    public var current: String?
    public var items: [PairEntry]

    public init(v: Int = 1, current: String? = nil, items: [PairEntry] = []) {
        self.v = v
        self.current = current
        self.items = items
    }

    public var primary: PairEntry? { items.first }
    /// The current pair; the primary when `current` names none.
    public var currentEntry: PairEntry? { current.flatMap(entry) ?? primary }
    public var isFull: Bool { items.count >= Self.maxPairs }
    public func entry(_ id: String) -> PairEntry? { items.first { $0.id == id } }
    public func isPrimary(_ id: String) -> Bool { primary?.id == id }

    // MARK: ids

    /// The pair's stable id: the routing id for a hosted code, a salted hash for a Firebase pair (the code itself
    /// never becomes an id). nil for a solo or incomplete config.
    public static func pairId(for config: AppConfig) -> String? {
        guard config.effectiveMode.isPaired, config.isComplete else { return nil }
        if config.isHosted { return PairKeys(code: config.pairCode)?.routingId }
        let input = "lulupet/pair-id/v1|" + config.normalizedDatabaseURL + "|" + PairCode.normalize(config.pairCode)
        let hex = SHA256.hash(data: Data(input.utf8)).map { String(format: "%02x", $0) }.joined()
        return "fb" + hex.prefix(30)
    }

    private static func validate(_ config: AppConfig) -> Result<String, PairsError> {
        guard config.effectiveMode.isPaired else { return .failure(.notPaired) }
        guard config.isComplete, let id = pairId(for: config) else { return .failure(.incomplete) }
        return .success(id)
    }

    private static func cleaned(_ alias: String?) -> String? {
        let t = (alias ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : String(t.prefix(aliasMaxLength))
    }

    // MARK: editing

    /// Appends a pair. The first one also becomes current.
    public mutating func add(_ config: AppConfig, alias: String?, now: Int64) -> Result<PairEntry, PairsError> {
        let id: String
        switch Self.validate(config) {
        case .failure(let e): return .failure(e)
        case .success(let v): id = v
        }
        if entry(id) != nil { return .failure(.duplicate) }
        if isFull { return .failure(.full) }
        let e = PairEntry(id: id, config: config, alias: Self.cleaned(alias), addedAt: now)
        items.append(e)
        if current == nil { current = id }
        return .success(e)
    }

    @discardableResult
    public mutating func setCurrent(_ id: String) -> Bool {
        guard entry(id) != nil else { return false }
        current = id
        return true
    }

    public mutating func setAlias(_ alias: String?, for id: String) {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        items[i].alias = Self.cleaned(alias)
    }

    /// Swaps an entry's config (re-pairing). The id may change; position, alias, addedAt and current-ness stay.
    public mutating func replaceConfig(of id: String, with config: AppConfig) -> Result<PairEntry, PairsError> {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return .failure(.unknownPair) }
        let newId: String
        switch Self.validate(config) {
        case .failure(let e): return .failure(e)
        case .success(let v): newId = v
        }
        if newId != id, entry(newId) != nil { return .failure(.duplicate) }
        items[i].id = newId
        items[i].config = config
        if current == id { current = newId }
        return .success(items[i])
    }

    public mutating func remove(_ id: String) -> PairRemoval? {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return nil }
        let removed = items.remove(at: i)
        if current == id || current.flatMap(entry) == nil { current = items.first?.id }
        return PairRemoval(removed: removed, wasPrimary: i == 0, newPrimary: i == 0 ? items.first : nil, newCurrent: current)
    }

    /// The profile's character applies to every pair. A couple pair's seat follows it (`PairingDraft.seat`).
    /// Returns the ids whose seat moved.
    public mutating func setCharacter(_ c: PetCharacter) -> [String] {
        var moved: [String] = []
        for i in items.indices {
            items[i].config.character = c
            guard items[i].config.effectiveMode == .couple, let seat = Role(rawValue: c.rawValue),
                  items[i].config.role != seat else { continue }
            items[i].config.role = seat
            moved.append(items[i].id)
        }
        return moved
    }

    // MARK: names

    /// What each pair is called: the alias, else the partner's character name; a repeated name gets 2, 3… in list
    /// order. `characters` maps pair id to the partner's character; a missing one falls back to the other of mine.
    public func displayNames(characters: [String: PetCharacter]) -> [String: String] {
        var out: [String: String] = [:]
        var seen: [String: Int] = [:]
        for e in items {
            if let a = e.alias { out[e.id] = a; continue }
            let base = (characters[e.id] ?? e.config.myCharacter.other).displayName
            let k = (seen[base] ?? 0) + 1
            seen[base] = k
            out[e.id] = k == 1 ? base : base + String(k)
        }
        return out
    }

    // MARK: Codable (tolerant, like AppConfig)

    private enum CodingKeys: String, CodingKey { case v, current, items }
    private struct Lenient: Decodable {
        let entry: PairEntry?
        init(from decoder: Decoder) throws { entry = try? PairEntry(from: decoder) }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        v = (try? c.decodeIfPresent(Int.self, forKey: .v)) ?? 1
        current = (try? c.decodeIfPresent(String.self, forKey: .current)) ?? nil
        items = ((try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil)?.compactMap(\.entry) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(v, forKey: .v)
        try c.encodeIfPresent(current, forKey: .current)
        try c.encode(items, forKey: .items)
    }
}

extension Redact {
    /// For logs: a pair id is as sensitive as the routing id, so only a short hash of it is written.
    public static func pairId(_ id: String) -> String {
        "pair-" + SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined().prefix(6)
    }
}

// MARK: Persistence, scopes, migration (multi-pair phase 1, Task 2)

/// Which pair a per-pair value belongs to. The primary keeps every legacy key and path; extra pairs live under
/// `pairs/<id>/`.
public struct PairScope: Equatable, Sendable {
    public let id: String?
    public static let primary = PairScope(id: nil)
    public static func extra(_ id: String) -> PairScope { PairScope(id: id) }

    private func key(_ name: String) -> String { id.map { "pairs/\($0)/\(name)" } ?? name }
    public var lastReadTsKey: String { key("lastReadTs") }
    public var upgradeNudgedForKey: String { key("upgradeNudgedFor") }
    public var upgradePingSentKey: String { key("upgradePingSent") }

    public func directory(profileDir: URL) -> URL {
        id.map { profileDir.appendingPathComponent("pairs").appendingPathComponent($0) } ?? profileDir
    }
}

extension ConfigStore {
    public static let pairsKey = "pairs"
    public static let characterKey = "character"

    /// The profile's pair list. Setting a non-empty list also mirrors the primary's config into `config` (so an
    /// older build keeps reading it), but only when the stored one differs, leaving its bytes alone otherwise.
    public var pairs: PairsState? {
        get { defaults.data(forKey: Self.pairsKey).flatMap { try? JSONDecoder().decode(PairsState.self, from: $0) } }
        nonmutating set {
            guard let newValue else { defaults.removeObject(forKey: Self.pairsKey); return }
            defaults.set(try? JSONEncoder().encode(newValue), forKey: Self.pairsKey)
            if let primary = newValue.primary, load() != primary.config { save(primary.config) }
        }
    }

    /// The profile's character (applies to every pair).
    public var profileCharacter: PetCharacter? {
        get { defaults.string(forKey: Self.characterKey).flatMap(PetCharacter.init(rawValue:)) }
        nonmutating set {
            if let newValue { defaults.set(newValue.rawValue, forKey: Self.characterKey) } else { defaults.removeObject(forKey: Self.characterKey) }
        }
    }

    public func lastReadTs(_ s: PairScope) -> Int64 {
        (defaults.object(forKey: s.lastReadTsKey) as? NSNumber)?.int64Value ?? 0
    }
    public func setLastReadTs(_ v: Int64, _ s: PairScope) { defaults.set(NSNumber(value: v), forKey: s.lastReadTsKey) }

    public func upgradeNudgedFor(_ s: PairScope) -> String? { defaults.string(forKey: s.upgradeNudgedForKey) }
    public func setUpgradeNudgedFor(_ v: String?, _ s: PairScope) { setString(v, s.upgradeNudgedForKey) }
    public func upgradePingSent(_ s: PairScope) -> String? { defaults.string(forKey: s.upgradePingSentKey) }
    public func setUpgradePingSent(_ v: String?, _ s: PairScope) { setString(v, s.upgradePingSentKey) }

    private func setString(_ v: String?, _ key: String) {
        if let v { defaults.set(v, forKey: key) } else { defaults.removeObject(forKey: key) }
    }

    private func scopedKeys(_ s: PairScope) -> [String] { [s.lastReadTsKey, s.upgradeNudgedForKey, s.upgradePingSentKey] }

    /// Copies each value present in `from` to `to` and removes it from `from`; an absent source leaves `to` alone.
    public func moveScopedKeys(from: PairScope, to: PairScope) {
        for (src, dst) in zip(scopedKeys(from), scopedKeys(to)) {
            guard let v = defaults.object(forKey: src) else { continue }
            defaults.set(v, forKey: dst)
            defaults.removeObject(forKey: src)
        }
    }

    public func removeScopedKeys(_ s: PairScope) { scopedKeys(s).forEach { defaults.removeObject(forKey: $0) } }

    /// Migration v2: the existing config becomes the primary pair. Only adds data; `config` is left as it is.
    public func migratePairsV1() {
        guard pairs == nil, let config = load() else { return }
        if profileCharacter == nil { profileCharacter = config.myCharacter }
        var state = PairsState()
        if let id = PairsState.pairId(for: config) {
            state = PairsState(current: id, items: [PairEntry(id: id, config: config, alias: nil, addedAt: 0)])
        }
        pairs = state
    }

    /// Run every launch after migrations: an older build may have changed `config` since (re-paired, or chose
    /// 一个人). The legacy config wins. Returns the entries removed so the caller can move files and log.
    @discardableResult
    public func reconcilePairs() -> [PairRemoval] {
        guard var state = pairs, let config = load() else { return [] }
        var removals: [PairRemoval] = []
        guard let primary = state.primary else {
            // Zero pairs but a complete paired config: an older build chose 情侣 / 朋友 after 一个人 migrated.
            if let id = PairsState.pairId(for: config) {
                state = PairsState(current: id, items: [PairEntry(id: id, config: config, alias: nil, addedAt: 0)])
                pairs = state
            }
            return []
        }
        guard primary.config != config else { return [] }
        if let newId = PairsState.pairId(for: config) {
            if newId != primary.id, state.entry(newId) != nil, let r = state.remove(newId) { removals.append(r) }
            _ = state.replaceConfig(of: primary.id, with: config)
        } else if config.effectiveMode == .solo, let r = state.remove(primary.id) {
            removals.append(r)
        } else {
            return []
        }
        pairs = state
        return removals
    }
}

extension ConfigStore.Migration {
    /// v2: the single config becomes the first entry of the pair list.
    public static let pairsV1 = ConfigStore.Migration(version: 2) { $0.migratePairsV1() }
}

/// What launch shows, matching the branches `applicationDidFinishLaunching` used before pairs.
public enum PairsLaunch: Equatable, Sendable {
    case welcome, solo, paired, settings

    public static func decide(pairs: PairsState?, legacy: AppConfig?) -> PairsLaunch {
        if pairs?.items.isEmpty == false { return .paired }
        guard let legacy else { return .welcome }
        if legacy.effectiveMode == .solo { return .solo }
        if legacy.mode == nil && !legacy.isComplete { return .welcome }
        return .settings
    }
}

// MARK: Per-pair files and primary promotion
/// The primary pair's files live in the profile root; every other pair's under `pairs/<id>/`.
/// Promoting a friend to primary archives the old primary's files (never deletes them) and
/// moves the friend's into the root. A journal makes the multi-step move resumable after a crash.
public enum PairFiles {
    public static let names = ["history.jsonl", "history.pruned.json", "outbox.json"]
    public static let journalName = "pairs/promote.json"

    /// `archived` flips once the old primary's files are safely in their archive. After that a
    /// replay must never run the archive step again: the root then holds the promoted pair's files.
    private struct Journal: Codable { var promoted: String; var archiveAs: String; var archived: Bool? }

    public static func promote(root: URL, promotedId: String, archiveAs oldPrimaryId: String) throws {
        try run(root: root, Journal(promoted: promotedId, archiveAs: oldPrimaryId, archived: false))
    }

    private static func run(root: URL, _ start: Journal) throws {
        let fm = FileManager.default
        let ids = [start.promoted, start.archiveAs]
        guard start.promoted != start.archiveAs, !ids.contains(where: { $0.isEmpty || $0.contains("/") || $0 == ".." || $0 == "." }) else { return }
        let pairsDir = root.appendingPathComponent("pairs")
        let promotedDir = pairsDir.appendingPathComponent(start.promoted)
        let archiveDir = pairsDir.appendingPathComponent(start.archiveAs)
        let journal = root.appendingPathComponent(journalName)
        var j = start
        try fm.createDirectory(at: pairsDir, withIntermediateDirectories: true)
        try JSONEncoder().encode(j).write(to: journal, options: .atomic)
        if j.archived != true {
            try move(names, from: root, to: archiveDir)
            j.archived = true
            try JSONEncoder().encode(j).write(to: journal, options: .atomic)
        }
        try move(names, from: promotedDir, to: root)
        // Only an empty directory goes: contentsOfDirectory is empty or the directory is already gone.
        if let left = try? fm.contentsOfDirectory(atPath: promotedDir.path), left.isEmpty {
            try fm.removeItem(at: promotedDir)
        }
        try? fm.removeItem(at: journal)
    }

    /// Finishes a promotion a crash interrupted. Returns true when there was one.
    public static func resumePromotion(root: URL) throws -> Bool {
        let journal = root.appendingPathComponent(journalName)
        guard let data = try? Data(contentsOf: journal) else { return false }
        guard let j = try? JSONDecoder().decode(Journal.self, from: data) else {
            try? FileManager.default.removeItem(at: journal)   // unreadable: nothing safe to replay
            return false
        }
        try run(root: root, j)
        return true
    }

    /// Moves each named file; skips a missing source or an existing destination (idempotent).
    private static func move(_ files: [String], from src: URL, to dst: URL) throws {
        let fm = FileManager.default
        for name in files {
            let from = src.appendingPathComponent(name), to = dst.appendingPathComponent(name)
            guard fm.fileExists(atPath: from.path), !fm.fileExists(atPath: to.path) else { continue }
            try fm.createDirectory(at: dst, withIntermediateDirectories: true)
            try fm.moveItem(at: from, to: to)
        }
    }
}

// MARK: Per-pair unread (multi-pair phase 1, Task 5)

/// Unread message ids per pair, for the picker badge and the per-pair counts. Reading an id twice, or one that
/// was never delivered, changes nothing.
public struct PairUnread: Equatable, Sendable {
    private var ids: [String: Set<String>] = [:]

    public init() {}

    public mutating func delivered(_ messageId: String, pair: String) { ids[pair, default: []].insert(messageId) }

    public mutating func read(_ messageId: String, pair: String) {
        ids[pair]?.remove(messageId)
        if ids[pair]?.isEmpty == true { ids[pair] = nil }
    }

    public mutating func clear(pair: String) { ids[pair] = nil }

    /// Every unread id of `pair` read at once (its 记录 is being looked at); returns them.
    @discardableResult
    public mutating func readAll(pair: String) -> Set<String> {
        defer { ids[pair] = nil }
        return ids[pair] ?? []
    }

    public func count(_ pair: String) -> Int { ids[pair]?.count ?? 0 }

    public var total: Int { ids.values.reduce(0) { $0 + $1.count } }
}
