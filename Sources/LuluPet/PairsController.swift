import Foundation
import LuluCore
import LuluSync

/// One row of the 「和谁玩」 submenu.
struct PairMenuRow: Equatable {
    var id: String
    var title: String
    var online: Bool?
    var unread: Int
    var isCurrent: Bool
}

/// Multi-pair (多个配对), phase 1: one `PairChannel` per pair of the profile. Every channel publishes my presence;
/// the current one (`current`) is the pair the menu bar, the visitor and sends follow. The primary (`items[0]`) keeps
/// the legacy keys and the profile root's files; every other pair lives under `pairs/<id>/`.
@MainActor
final class PairsController {
    struct Env {
        var store: ConfigStore
        var profileDir: URL
        /// The profile root's history (the primary's files). The app reads the same object, so it is shared, never
        /// opened twice.
        var primaryHistory: HistoryStore
        /// A channel was built (not started yet): wire its callbacks and give it my presence.
        var configure: (PairChannel, _ pairId: String) -> Void
        /// Presence, online state or unread of some pair changed (or the list / the current pair).
        var changed: () -> Void
        /// The current pair changed: the user switched (`setCurrent`, no channel restarted), or `remove` took the
        /// current pair away or rebuilt it as the new primary. `old` is the previous current pair.
        var currentChanged: (_ old: String?) -> Void
        /// `remove` promoted another pair to primary (its keys and files are on the legacy places now).
        var primaryPromoted: () -> Void
    }

    final class PairRuntime {
        let id: String
        var entry: PairEntry
        let scope: PairScope
        let history: HistoryStore
        let channel: PairChannel
        /// The outfit this pair's partner wore in their newest message (the recipient picker's thumbnail).
        var lastPartnerOutfit: String?

        init(entry: PairEntry, scope: PairScope, history: HistoryStore, channel: PairChannel) {
            self.id = entry.id
            self.entry = entry
            self.scope = scope
            self.history = history
            self.channel = channel
        }
    }

    private let env: Env
    private(set) var state = PairsState()
    private(set) var unread = PairUnread()
    private var runtimes: [String: PairRuntime] = [:]
    /// The loaded state is for this run only (`--demo`, `--role`): switching the current pair is never persisted.
    private(set) var runOnly = false
    /// Pairs whose relay data is being deleted (`AppDelegate.performPairRemoval`): their channel stays stopped and is
    /// never re-paired, rebuilt into a running channel or signed off until the removal finishes or fails.
    private(set) var pendingRemoval = Set<String>()

    func beginRemoval(_ id: String) { pendingRemoval.insert(id) }
    func endRemoval(_ id: String) { pendingRemoval.remove(id) }

    init(env: Env) {
        self.env = env
    }

    // MARK: Lookup

    /// The runtimes in list order (the primary first).
    var all: [PairRuntime] { state.items.compactMap { runtimes[$0.id] } }
    var current: PairRuntime? { state.currentEntry.flatMap { runtimes[$0.id] } }
    var primary: PairRuntime? { state.primary.flatMap { runtimes[$0.id] } }

    func runtime(_ id: String) -> PairRuntime? { runtimes[id] }
    func runtime(of ch: PairChannel) -> PairRuntime? { runtimes.values.first { $0.channel === ch } }
    func isCurrent(_ ch: PairChannel) -> Bool { current?.channel === ch }

    func forEachChannel(_ body: (PairChannel) -> Void) { all.forEach { body($0.channel) } }

    /// Which pair's history holds the message (nil = none).
    func pairId(containing messageId: String) -> String? { all.first { $0.history.contains(id: messageId) }?.id }

    /// What the pair is called: its alias, else the partner's character name (numbered when repeated).
    func displayName(_ id: String) -> String {
        let characters = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0.channel.partnerIdentity.character) })
        return state.displayNames(characters: characters)[id] ?? "TA"
    }

    /// The 「和谁玩」 rows, in list order.
    var menuRows: [PairMenuRow] {
        let names = state.displayNames(characters: Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0.channel.partnerIdentity.character) }))
        let cur = current?.id
        return all.map { rt in
            PairMenuRow(id: rt.id, title: names[rt.id] ?? "TA", online: rt.channel.partnerOnline,
                        unread: unread.count(rt.id), isCurrent: rt.id == cur)
        }
    }

    // MARK: Current pair

    /// Makes `id` the current pair (the menu bar, the visitor and sends follow it). Every channel keeps running: nothing
    /// reconnects. Persisted unless the state is run-only. false: unknown pair, or it already is the current one.
    @discardableResult
    func setCurrent(_ id: String) -> Bool {
        let old = current?.id
        guard id != old, runtimes[id] != nil, state.setCurrent(id) else { return false }
        if !runOnly, var stored = env.store.pairs, stored.setCurrent(id) { env.store.pairs = stored }
        env.currentChanged(old)
        env.changed()
        return true
    }

    /// Some pair's partner presence / identity / online state changed (the 「和谁玩」 rows show them).
    func partnerChanged() { env.changed() }

    // MARK: Editing the list (Settings 「配对」 / 通用, 添加配对)
    // A run-only state (`--demo`, `--role`) is never persisted and no key or file moves for it; the app refuses
    // these edits then (`AppDelegate.pairsEditable`).

    /// Adds a pair with the profile's character, persists it and starts its channel. The first pair of a profile
    /// becomes the primary and current; it also fixes the profile character when none was set (the caller drops its
    /// 一个人 config and re-applies the profile).
    func add(_ cfg: AppConfig, alias: String?) -> Result<PairRuntime, PairsError> {
        let store = env.store
        if state.items.isEmpty, store.profileCharacter == nil { store.profileCharacter = cfg.myCharacter }
        var cfg = cfg
        cfg.character = store.profileCharacter ?? cfg.myCharacter
        var next = state
        let e: PairEntry
        switch next.add(cfg, alias: alias, now: Int64(Date().timeIntervalSince1970 * 1000)) {
        case .failure(let err): return .failure(err)
        case .success(let v): e = v
        }
        state = next
        persist()
        let rt = makeRuntime(e, primary: state.isPrimary(e.id))
        env.configure(rt.channel, rt.id)
        rt.channel.start()
        NSLog("[lulu] pairs: added %@ (%ld pairs)", Redact.pairId(e.id), state.items.count)
        env.changed()
        return .success(rt)
    }

    func setAlias(_ alias: String?, for id: String) {
        guard runtimes[id] != nil else { return }
        state.setAlias(alias, for: id)
        if let e = state.entry(id) { runtimes[id]?.entry = e }
        persist()
        env.changed()
    }

    /// Re-pairs one entry (Settings 通用 edits the current pair). Its channel restarts; the seat it leaves is signed
    /// off. A new id moves an extra pair's keys and `pairs/<old>/` files to the new id; the primary keeps the legacy
    /// ones.
    func replaceConfig(of id: String, with cfg: AppConfig) -> Result<PairRuntime, PairsError> {
        guard let old = runtimes[id], !pendingRemoval.contains(id) else { return .failure(.unknownPair) }
        var next = state
        let e: PairEntry
        switch next.replaceConfig(of: id, with: cfg) {
        case .failure(let err): return .failure(err)
        case .success(let v): e = v
        }
        if e == old.entry { return .success(old) }
        if e.id != id || e.config.role != old.entry.config.role { signOff([old.channel]) }
        old.channel.stop()
        state = next
        runtimes[id] = nil
        if e.id != id { unread.clear(pair: id) }
        persist()
        let primary = state.isPrimary(e.id)
        if !primary, e.id != id, !runOnly {
            env.store.moveScopedKeys(from: .extra(id), to: .extra(e.id))
            moveDirectory(PairScope.extra(id), to: PairScope.extra(e.id))
        }
        let rt = makeRuntime(e, primary: primary, history: e.id == id ? old.history : nil)
        env.configure(rt.channel, rt.id)
        rt.channel.start()
        NSLog("[lulu] pairs: %@ re-paired%@", Redact.pairId(id), e.id == id ? "" : " as " + Redact.pairId(e.id))
        env.changed()
        return .success(rt)
    }

    /// Takes a pair away. Its channel is signed off (unless `signOff` is false: the relay data was just deleted, so
    /// nothing may be written there again) and stopped. Removing the primary promotes the next pair: the state is
    /// persisted first, then its keys and files take the legacy places (the old primary's are archived under
    /// `pairs/<id>/`). `wipeLocal` empties the removed pair's history (archived or extra directory); otherwise it is
    /// kept there.
    func remove(_ id: String, wipeLocal: Bool, signOff signOffFirst: Bool = true) -> PairRemoval? {
        guard let rt = runtimes[id] else { return nil }
        let oldCurrent = current
        if signOffFirst { signOff([rt.channel]) }
        rt.channel.stop()
        guard let removal = state.remove(id) else { return nil }
        runtimes[id] = nil
        unread.clear(pair: id)
        if removal.wasPrimary, let np = removal.newPrimary, let promoted = runtimes[np.id] {
            promoted.channel.stop()   // its files move under it
            persist()   // before the journaled file moves (a crash in between resumes consistently)
            if !runOnly { promote(np.id, replacing: id) }
            let rebuilt = makeRuntime(np, primary: !runOnly)   // run-only: its files stay where they are
            env.configure(rebuilt.channel, rebuilt.id)
            rebuilt.channel.start()
            env.primaryPromoted()
        }
        if !runOnly {
            if wipeLocal { HistoryStore(directory: PairScope.extra(id).directory(profileDir: env.profileDir)).wipe() }
            env.store.removeScopedKeys(.extra(id))
        }
        persist()
        NSLog("[lulu] pairs: removed %@ (%@ local history)%@", Redact.pairId(id), wipeLocal ? "wiped" : "kept",
              removal.newPrimary.map { ", " + Redact.pairId($0.id) + " is the primary now" } ?? "")
        if current !== oldCurrent { env.currentChanged(oldCurrent?.id) }
        env.changed()
        return removal
    }

    /// 我的角色 (the profile's): every pair's config follows; a couple pair's seat moves with it (those seats are
    /// signed off). Every channel restarts with the new character. Returns the ids whose seat moved.
    @discardableResult
    func setCharacter(_ c: PetCharacter) -> [String] {
        var next = state
        let moved = next.setCharacter(c)
        if !runOnly { env.store.profileCharacter = c }
        guard next != state else { return moved }
        let wasRunOnly = runOnly
        if !runOnly { env.store.pairs = next }
        load(next, runOnly: wasRunOnly)
        NSLog("[lulu] pairs: character %@, %ld seat(s) moved", c.rawValue, moved.count)
        return moved
    }

    private func persist() {
        if !runOnly { env.store.pairs = state }
    }

    private func makeRuntime(_ e: PairEntry, primary: Bool, history: HistoryStore? = nil) -> PairRuntime {
        let scope: PairScope = primary ? .primary : .extra(e.id)
        let h = history ?? (primary ? env.primaryHistory : HistoryStore(directory: scope.directory(profileDir: env.profileDir)))
        let rt = PairRuntime(entry: e, scope: scope, history: h, channel: PairChannel(config: e.config, store: env.store, history: h, scope: scope))
        runtimes[e.id] = rt
        return rt
    }

    /// An extra pair's id changed: its files follow (nothing is moved onto an existing directory).
    private func moveDirectory(_ from: PairScope, to: PairScope) {
        let fm = FileManager.default
        let src = from.directory(profileDir: env.profileDir), dst = to.directory(profileDir: env.profileDir)
        guard fm.fileExists(atPath: src.path), !fm.fileExists(atPath: dst.path) else { return }
        do { try fm.moveItem(at: src, to: dst) } catch { NSLog("[lulu] pairs: moving a pair's files failed (%@)", Self.errorCode(error)) }
    }

    /// A file error for the log: domain and code only. Its description holds paths with pair ids (`pairs/<id>/…`).
    private static func errorCode(_ error: Error) -> String {
        let e = error as NSError
        return "\(e.domain) \(e.code)"
    }

    // MARK: Loading

    /// Replaces every runtime with one per entry of `next` and starts them. A crashed promotion is finished first.
    /// `signOffLeaving`: tell the partners of the seats being left (pair gone, or my seat in it changed) right away.
    /// `runOnly`: `next` is not the stored state (`--demo`, `--role`), so nothing about it is ever persisted.
    func load(_ next: PairsState, signOffLeaving: Bool = true, runOnly: Bool = false) {
        if signOffLeaving {
            let leaving = all.filter { rt in next.entry(rt.id).map { $0.config.role != rt.entry.config.role } ?? true }
            signOff(leaving.map(\.channel))
        }
        stopAll()
        runtimes = [:]
        do {
            if try PairFiles.resumePromotion(root: env.profileDir) { NSLog("[lulu] pairs: finished an interrupted promotion") }
        } catch {
            NSLog("[lulu] pairs: resuming a promotion failed (%@)", Self.errorCode(error))
        }
        for id in state.items.map(\.id) where next.entry(id) == nil { unread.clear(pair: id) }
        state = next
        self.runOnly = runOnly
        for (i, e) in next.items.enumerated() {
            let scope: PairScope = i == 0 ? .primary : .extra(e.id)
            let history = i == 0 ? env.primaryHistory : HistoryStore(directory: scope.directory(profileDir: env.profileDir))
            let ch = PairChannel(config: e.config, store: env.store, history: history, scope: scope)
            runtimes[e.id] = PairRuntime(entry: e, scope: scope, history: history, channel: ch)
        }
        all.forEach { env.configure($0.channel, $0.id) }   // every runtime exists first (`current` is known)
        if next.items.count > 1 { NSLog("[lulu] pairs: %ld channels, current %@", next.items.count, next.currentEntry.map { Redact.pairId($0.id) } ?? "-") }
        for rt in all {   // a pair being removed keeps a stopped channel: nothing heartbeats into its emptied room
            if pendingRemoval.contains(rt.id) { rt.channel.stop() } else { rt.channel.start() }
        }
        env.changed()
    }

    /// `promoted` (an extra pair until now) became the primary: its keys and files take the legacy places, and the old
    /// primary's are archived under `pairs/<old>/` (never deleted). The state must already be persisted (journaled
    /// file moves resume at the next `load`).
    func promote(_ promoted: String, replacing old: String) {
        env.store.moveScopedKeys(from: .primary, to: .extra(old))
        env.store.moveScopedKeys(from: .extra(promoted), to: .primary)
        do {
            try PairFiles.promote(root: env.profileDir, promotedId: promoted, archiveAs: old)
            NSLog("[lulu] pairs: %@ is the primary now, %@ archived", Redact.pairId(promoted), Redact.pairId(old))
        } catch {
            NSLog("[lulu] pairs: promotion interrupted (%@), resumed at the next load", Self.errorCode(error))
        }
        // The root history object is shared and re-reads only when the file's inode changes: a promoted pair without a
        // history file gets an empty one, so the old primary's messages are not shown as its own.
        let root = env.profileDir.appendingPathComponent("history.jsonl")
        if !FileManager.default.fileExists(atPath: root.path) {
            FileManager.default.createFile(atPath: root.path, contents: nil, attributes: [.posixPermissions: 0o600])
        }
    }

    // MARK: Messages

    func send(_ m: Message, to id: String) -> Message? { runtimes[id]?.channel.send(m) }

    func markRead(_ m: Message, pair id: String) {
        runtimes[id]?.channel.markRead(m)
        unread.read(m.id, pair: id)
        env.changed()
    }

    /// The 记录 showing `id` is being looked at: every unread message of that pair is read, as if each bubble had been
    /// acknowledged (its channel's cursor moves the same way, no other pair is touched). Returns how many were unread.
    @discardableResult
    func readAll(pair id: String) -> Int {
        let ids = Set(runtimes[id]?.channel.markAllRead() ?? []).union(unread.readAll(pair: id))
        if !ids.isEmpty { env.changed() }
        return ids.count
    }

    func noteDelivered(_ m: Message, pair id: String) {
        unread.delivered(m.id, pair: id)
        env.changed()
    }

    // MARK: Sign-off / sleep / quit

    /// Signs every channel off at once and waits for all of them against one deadline (quit / sleep).
    func signOffAll(timeout: TimeInterval = 1.5) { signOff(all.map(\.channel), timeout: timeout) }

    func resumeAll() { forEachChannel { $0.resumeAfterSignOff() } }

    func stopAll() { forEachChannel { $0.stop() } }

    private func signOff(_ channels: [PairChannel], timeout: TimeInterval = 1.5) {
        guard !channels.isEmpty else { return }
        let deadline = DispatchTime.now() + timeout
        let pending = channels.map { $0.beginSignOff(timeout: timeout) }
        for s in pending { _ = s.wait(timeout: deadline) }
    }
}
