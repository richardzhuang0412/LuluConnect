// MARK: PairsState (multi-pair phase 1: the list of pairs one profile holds)
import Foundation
import LuluCore
import LuluSync

func runPairsTests() {
    let hostedA = AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .couple)
    let fbB = AppConfig(role: .lumei, pairCode: PairCode.generate(), databaseURL: "https://x.firebaseio.com/", mode: .friend)
    check(PairsState.pairId(for: hostedA) == PairKeys(code: hostedA.pairCode)!.routingId, "pairs: hosted id is the routing id")
    let fbId = PairsState.pairId(for: fbB)!
    check(fbId.hasPrefix("fb") && fbId.count == 32 && !fbId.contains(fbB.pairCode), "pairs: firebase id is a hash, not the code")
    check(PairsState.pairId(for: fbB) == PairsState.pairId(for: { var c = fbB; c.databaseURL = "https://x.firebaseio.com"; return c }()), "pairs: id ignores a trailing slash")
    check(PairsState.pairId(for: AppConfig(role: .lulu, pairCode: "", databaseURL: "", mode: .solo)) == nil, "pairs: solo has no id")
    var s = PairsState()
    check(try s.add(hostedA, alias: nil, now: 1).get().id == s.current && s.primary?.config == hostedA, "pairs: first add is primary and current")
    check(s.add(hostedA, alias: nil, now: 2) == .failure(.duplicate), "pairs: same code twice is refused")
    check(s.add({ var c = hostedA; c.role = .lumei; return c }(), alias: nil, now: 2) == .failure(.duplicate), "pairs: same code on the other seat is refused")
    check(s.add(AppConfig(role: .lulu, pairCode: "x", databaseURL: ""), alias: nil, now: 2) == .failure(.incomplete), "pairs: incomplete refused")
    check(s.add(AppConfig(role: .lulu, pairCode: "", databaseURL: "", mode: .solo), alias: nil, now: 2) == .failure(.notPaired), "pairs: solo refused")
    _ = s.add(fbB, alias: "  小C的备注超过十二个字了吧真的  ", now: 3)
    check(s.items[1].alias == "小C的备注超过十二个字了", "pairs: alias trimmed and cut to 12")
    for _ in 0..<3 { _ = s.add(AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .friend), alias: nil, now: 4) }
    check(s.isFull && s.add(AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .friend), alias: nil, now: 5) == .failure(.full), "pairs: max 5")
    let second = s.items[1].id
    check(s.setCurrent(second) && s.currentEntry?.id == second && !s.setCurrent("nope"), "pairs: set current")
    let r = s.remove(s.items[0].id)!
    check(r.wasPrimary && r.newPrimary?.id == second && s.primary?.id == second && s.current == second, "pairs: removing the primary promotes the next")
    check(s.remove("nope") == nil, "pairs: removing an unknown id does nothing")
    var one = PairsState(); _ = one.add(hostedA, alias: nil, now: 1)
    check(one.remove(one.items[0].id)?.newCurrent == nil && one.items.isEmpty && one.current == nil, "pairs: removing the last leaves none")
    var ch = PairsState(); _ = ch.add(hostedA, alias: nil, now: 1); _ = ch.add(fbB, alias: nil, now: 2)
    check(ch.setCharacter(.lumei) == [ch.items[0].id] && ch.items[0].config.role == .lumei && ch.items[1].config.role == .lumei && ch.items.allSatisfy { $0.config.character == .lumei }, "pairs: character moves couple seats only")
    var n = PairsState(); _ = n.add(fbB, alias: nil, now: 1); _ = n.add(hostedA, alias: nil, now: 2)
    check(n.displayNames(characters: [n.items[0].id: .lumei, n.items[1].id: .lumei]).values.sorted() == ["噜妹", "噜妹2"], "pairs: duplicate names get a number")
    n.setAlias("阿梅", for: n.items[1].id)
    check(n.displayNames(characters: [:])[n.items[1].id] == "阿梅", "pairs: alias wins")
    n.setAlias("   ", for: n.items[1].id)
    check(n.items[1].alias == nil, "pairs: empty alias clears it")
    // replaceConfig keeps position, alias, addedAt and current-ness; the id may change.
    var rc = PairsState(); _ = rc.add(hostedA, alias: "甲", now: 7); _ = rc.add(fbB, alias: nil, now: 8)
    let oldId = rc.items[0].id
    let newHosted = AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .couple)
    let rep = try? rc.replaceConfig(of: oldId, with: newHosted).get()
    check(rep?.id == PairsState.pairId(for: newHosted) && rc.items[0].id != oldId && rc.items[0].alias == "甲" && rc.items[0].addedAt == 7 && rc.current == rc.items[0].id, "pairs: replaceConfig keeps position, alias, time, current")
    check(rc.replaceConfig(of: rc.items[0].id, with: fbB) == .failure(.duplicate), "pairs: replaceConfig onto another entry is refused")
    check(rc.replaceConfig(of: "nope", with: newHosted) == .failure(.unknownPair), "pairs: replaceConfig of an unknown id")
    let json = try! JSONEncoder().encode(s)
    check(try! JSONDecoder().decode(PairsState.self, from: json) == s, "pairs: roundtrip")
    let withBad = #"{"v":2,"current":"zz","items":[{"id":"zz","config":{"role":"lulu"},"addedAt":1},"# + String(data: try! JSONEncoder().encode(s.items[0]), encoding: .utf8)! + "]}"
    check((try? JSONDecoder().decode(PairsState.self, from: Data(withBad.utf8)))?.items.count == 1, "pairs: a bad item is skipped, newer v still read")
    check(!Redact.pairId(second).contains(second) && Redact.pairId(second).hasPrefix("pair-"), "pairs: redacted id")
    // Persistence, scopes, migration v2, launch decision.
    let ps = ConfigStore(profile: "test-\(UUID().uuidString)")
    let legacy = AppConfig(role: .lumei, pairCode: HostedCode.generate(), databaseURL: "")   // pre-v0.11: no mode / character
    ps.save(legacy)
    let before = ps.defaults.data(forKey: "config")
    ps.lastReadTs = 77
    check(ps.runMigrations() == [2], "pairs: migration v2 runs once")
    check(ps.pairs?.items.map(\.config) == [legacy] && ps.pairs?.current == ps.pairs?.items.first?.id, "pairs: legacy config becomes the primary and current")
    check(ps.defaults.data(forKey: "config") == before, "pairs: migration leaves config bytes untouched")
    check(ps.profileCharacter == .lumei && ps.lastReadTs(.primary) == 77, "pairs: character from the seat, primary keeps lastReadTs")
    check(ps.runMigrations().isEmpty, "pairs: migration does not run twice")
    let solo = ConfigStore(profile: "test-\(UUID().uuidString)")
    solo.save(AppConfig(role: .lulu, pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ", databaseURL: "https://k.firebaseio.com", mode: .solo, character: .lumei))
    solo.runMigrations()
    check(solo.pairs?.items.isEmpty == true && solo.profileCharacter == .lumei && solo.load()?.effectiveMode == .solo, "pairs: solo migrates to zero pairs, config kept")
    let fresh = ConfigStore(profile: "test-\(UUID().uuidString)"); fresh.runMigrations()
    check(fresh.pairs == nil && fresh.profileCharacter == nil, "pairs: fresh install writes nothing")
    let x = PairScope.extra("abc")
    check(x.lastReadTsKey == "pairs/abc/lastReadTs" && PairScope.primary.lastReadTsKey == "lastReadTs", "pairs: scoped keys")
    check(x.directory(profileDir: URL(fileURLWithPath: "/p")).path == "/p/pairs/abc" && PairScope.primary.directory(profileDir: URL(fileURLWithPath: "/p")).path == "/p", "pairs: scoped dirs")
    ps.setLastReadTs(5, x); ps.setUpgradeNudgedFor("0.30.0", x)
    ps.moveScopedKeys(from: x, to: .primary)
    check(ps.lastReadTs(.primary) == 5 && ps.upgradeNudgedFor(.primary) == "0.30.0" && ps.defaults.object(forKey: x.lastReadTsKey) == nil, "pairs: keys move to the primary")
    ps.setUpgradePingSent("0.30.1", .primary)
    ps.moveScopedKeys(from: x, to: .primary)
    check(ps.lastReadTs(.primary) == 5 && ps.upgradePingSent(.primary) == "0.30.1", "pairs: moving from an absent source leaves the target alone")
    ps.removeScopedKeys(.primary)
    check(ps.lastReadTs(.primary) == 0 && ps.upgradeNudgedFor(.primary) == nil && ps.upgradePingSent(.primary) == nil, "pairs: removeScopedKeys")
    // Review Focus 5
    var st = ps.pairs!; _ = st.add(AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .friend), alias: "友", now: 9); ps.pairs = st
    let edited = AppConfig(role: .lumei, pairCode: HostedCode.generate(), databaseURL: "")
    ps.save(edited); ps.reconcilePairs()
    check(ps.pairs?.items.first?.config == edited && ps.pairs?.items.count == 2 && ps.pairs?.items[1].alias == "友", "pairs: reconcile adopts a config an older build changed")
    let friendCfg = ps.pairs!.items[1].config
    ps.save(friendCfg)   // an older build re-paired onto a pair already held as a friend
    let dupRemovals = ps.reconcilePairs()
    check(ps.pairs?.items.count == 1 && ps.pairs?.items[0].config == friendCfg && ps.pairs?.items[0].alias == nil && dupRemovals.count == 1 && !dupRemovals[0].wasPrimary, "pairs: reconcile removes an entry elsewhere with the same new id")
    ps.save(AppConfig(role: .lumei, pairCode: edited.pairCode, databaseURL: "", mode: .solo))
    st = ps.pairs!; _ = st.add(edited, alias: "友", now: 9); ps.pairs = st
    ps.save(AppConfig(role: .lumei, pairCode: edited.pairCode, databaseURL: "", mode: .solo))
    let soloRemovals = ps.reconcilePairs()
    check(ps.pairs?.items.count == 1 && ps.pairs?.items[0].alias == "友" && soloRemovals.count == 1 && soloRemovals[0].wasPrimary && soloRemovals[0].newPrimary?.alias == "友", "pairs: reconcile, an older build chose 一个人: the primary goes")
    check(ps.load() == ps.pairs?.items[0].config, "pairs: the promoted pair's config is mirrored")
    // F3: zero pairs (solo migrated) but an older build chose 情侣
    let adopted = AppConfig(role: .lulu, pairCode: HostedCode.generate(), databaseURL: "", mode: .couple)
    solo.save(adopted)
    solo.reconcilePairs()
    check(solo.pairs?.items.map(\.config) == [adopted] && solo.pairs?.current == solo.pairs?.items[0].id, "pairs: reconcile adopts a paired config when no pair is held")
    solo.save(AppConfig(role: .lulu, pairCode: "", databaseURL: "", mode: .solo)); solo.pairs = PairsState()
    solo.reconcilePairs()
    check(solo.pairs?.items.isEmpty == true, "pairs: reconcile does not adopt a solo config")
    ps.pairs = nil
    check(ps.pairs == nil, "pairs: setting nil removes the key")
    check(PairsLaunch.decide(pairs: nil, legacy: nil) == .welcome && PairsLaunch.decide(pairs: PairsState(), legacy: AppConfig(role: .lulu, pairCode: "", databaseURL: "", mode: .solo)) == .solo
          && PairsLaunch.decide(pairs: st, legacy: nil) == .paired && PairsLaunch.decide(pairs: PairsState(), legacy: AppConfig(role: .lulu, pairCode: "x", databaseURL: "", mode: .couple)) == .settings
          && PairsLaunch.decide(pairs: nil, legacy: AppConfig(role: .lulu, pairCode: "x", databaseURL: "")) == .welcome, "pairs: launch decision")
    [ps, solo, fresh].forEach { $0.wipe() }
    // Task 3: per-pair files and primary promotion
    let pfTmp = FileManager.default.temporaryDirectory.appendingPathComponent("lulutest-pairs-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: pfTmp) }
    let root = pfTmp.appendingPathComponent("pf-\(UUID().uuidString)")
    let h0 = HistoryStore(directory: root); _ = h0.append(.text("old primary", from: .lulu, ts: 1))
    let h1 = HistoryStore(directory: root.appendingPathComponent("pairs/B")); _ = h1.append(.text("friend", from: .lumei, ts: 2))
    try! PairFiles.promote(root: root, promotedId: "B", archiveAs: "A")
    check(HistoryStore(directory: root).all().map(\.text) == ["friend"], "files: promoted history is at the root")
    check(HistoryStore(directory: root.appendingPathComponent("pairs/A")).all().map(\.text) == ["old primary"], "files: old primary archived, not deleted")
    check(!FileManager.default.fileExists(atPath: root.appendingPathComponent("pairs/B").path) && !FileManager.default.fileExists(atPath: root.appendingPathComponent(PairFiles.journalName).path), "files: promoted dir and journal gone")
    // Review Focus 4: crash after archiving, before the promoted files moved
    let r2 = pfTmp.appendingPathComponent("pf-\(UUID().uuidString)")
    _ = HistoryStore(directory: r2.appendingPathComponent("pairs/B")).append(.text("friend", from: .lumei, ts: 2))
    try! FileManager.default.createDirectory(at: r2.appendingPathComponent("pairs"), withIntermediateDirectories: true)
    try! Data(#"{"promoted":"B","archiveAs":"A"}"#.utf8).write(to: r2.appendingPathComponent(PairFiles.journalName))
    check(try! PairFiles.resumePromotion(root: r2) && HistoryStore(directory: r2).all().map(\.text) == ["friend"], "files: an interrupted promotion resumes")
    check(try! PairFiles.resumePromotion(root: r2) == false, "files: nothing to resume afterwards")
    // Review fix: a crash after the promoted files reached the root must not archive them again.
    let r3 = pfTmp.appendingPathComponent("pf-\(UUID().uuidString)")
    let fm3 = FileManager.default
    try! fm3.createDirectory(at: r3.appendingPathComponent("pairs/A"), withIntermediateDirectories: true)
    try! fm3.createDirectory(at: r3.appendingPathComponent("pairs/B"), withIntermediateDirectories: true)
    // old primary was archived (history only); the friend's history already moved to the root, its pruned marker and outbox have not
    _ = HistoryStore(directory: r3.appendingPathComponent("pairs/A")).append(.text("old primary", from: .lulu, ts: 1))
    _ = HistoryStore(directory: r3).append(.text("friend", from: .lumei, ts: 2))
    try! Data("{}".utf8).write(to: r3.appendingPathComponent("pairs/B/history.pruned.json"))
    try! Data("[]".utf8).write(to: r3.appendingPathComponent("pairs/B/outbox.json"))
    try! Data("{}".utf8).write(to: r3.appendingPathComponent("history.pruned.json"))   // landed in the root before the crash
    try! Data(#"{"promoted":"B","archiveAs":"A","archived":true}"#.utf8).write(to: r3.appendingPathComponent(PairFiles.journalName))
    check(try! PairFiles.resumePromotion(root: r3), "files: archived-phase journal resumes")
    check(HistoryStore(directory: r3).all().map(\.text) == ["friend"] && fm3.fileExists(atPath: r3.appendingPathComponent("outbox.json").path) && fm3.fileExists(atPath: r3.appendingPathComponent("history.pruned.json").path), "files: resume keeps the friend's files at the root")
    check(!fm3.fileExists(atPath: r3.appendingPathComponent("pairs/A/history.pruned.json").path) && !fm3.fileExists(atPath: r3.appendingPathComponent("pairs/A/outbox.json").path) && HistoryStore(directory: r3.appendingPathComponent("pairs/A")).all().map(\.text) == ["old primary"], "files: resume does not archive the friend's files")

    // MARK: small pure rules (Task 5)
    var u = PairUnread(); u.delivered("m1", pair: "a"); u.delivered("m2", pair: "a"); u.delivered("m3", pair: "b"); u.read("m1", pair: "a")
    check(u.count("a") == 1 && u.count("b") == 1 && u.total == 2, "unread: per pair")
    u.read("m1", pair: "a"); u.clear(pair: "b")
    check(u.count("a") == 1 && u.total == 1, "unread: read twice / clear")
    var v = PairUnread(); v.delivered("m1", pair: "a"); v.delivered("m2", pair: "a"); v.delivered("m3", pair: "b")
    check(v.readAll(pair: "a") == ["m1", "m2"] && v.count("a") == 0 && v.count("b") == 1 && v.total == 1, "unread: readAll empties only that pair")
    check(v.readAll(pair: "a").isEmpty && v.readAll(pair: "gone").isEmpty && v.total == 1, "unread: readAll again / an unknown pair changes nothing")
    check(AwaySummary.title(senders: []) == AwaySummary.title && AwaySummary.title(senders: ["噜妹", "小C"]) == "你不在的时候，噜妹、小C来过～", "away: title names other pairs")
    // Regression guard only (passes before the change): the real fix is `me: nil` at the AppDelegate call site.
    let mixed = [Message.text("a", from: .lumei, ts: 1), Message.text("b", from: .lulu, ts: 2)]
    check(AwaySummary.build(mixed, me: nil, stickerLabel: { _ in nil })?.texts == 2, "away: messages from another pair's seat are counted")
    var p2 = PetLocation()
    _ = p2.planSend(kind: .poke, now: 0, visitorHere: false, reachable: true)
    p2.sent(ts: 1000)
    p2.reachedAway(now: 2)
    let theirs = Message(from: .lumei, kind: .text, ts: 500, trip: "deliver")
    check(p2.incoming(theirs) == .collision && p2.incoming(theirs, fromTripTarget: false) == .queueForCard, "visits: no collision with a pair my pet is not visiting")
}

// MARK: PairChannel scope (per-pair read cursor, parallel sign-off)
@MainActor
func runPairsSyncTests() async {
    let cfg = URLSessionConfiguration.ephemeral
    cfg.protocolClasses = [StubProtocol.self]
    let fb2 = FirebaseClient(databaseURL: "https://stub.firebaseio.com/", pairCode: "PAIR2", session: URLSession(configuration: cfg))
    StubProtocol.replies = [
        "PUT /pairs/PAIR2/presence/lulu.json": .init(status: 200, body: "{}"),
        "PATCH /pairs/PAIR2/presence/lulu.json": .init(status: 200, body: "{}"),
        "PUT /pairs/PAIR2/read/lulu.json": .init(status: 200, body: "{}"),
    ]
    StubProtocol.requests = []
    let st = ConfigStore(profile: "test-\(UUID().uuidString)")
    st.lastReadTs = 1_000
    let ch2 = PairChannel(config: AppConfig(role: .lulu, pairCode: "PAIR2", databaseURL: "https://stub.firebaseio.com"), store: st, client: fb2, history: nil, scope: .extra("p2"))
    ch2.markRead(Message.text("x", from: .lumei, ts: 50))
    check(st.lastReadTs(.extra("p2")) == 50 && st.lastReadTs == 1_000, "channel: an extra pair's cursor never moves the primary's")
    check(ch2.markAllRead().isEmpty && st.lastReadTs(.extra("p2")) == 50, "channel: markAllRead with nothing unread keeps the cursor")
    let t0 = Date(); let sem = ch2.beginSignOff(timeout: 1.5)
    check(Date().timeIntervalSince(t0) < 0.2, "channel: beginSignOff returns at once")
    check(sem.wait(timeout: .now() + 2) == .success, "channel: sign-off completes")
    // Final review I2: a stopped channel (its relay data being deleted) writes nothing into its room.
    ch2.stop()
    let before = StubProtocol.requests.count
    check(ch2.beginSignOff(timeout: 1.5).wait(timeout: .now()) == .success, "channel: a stopped channel's sign-off is done at once")
    try? await Task.sleep(nanoseconds: 200_000_000)
    check(StubProtocol.requests.count == before, "channel: a stopped channel's sign-off writes nothing")
    st.wipe()
}
