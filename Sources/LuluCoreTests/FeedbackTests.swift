import Foundation
import LuluCore

/// v0.29 💬 意见反馈: the payload is exactly the relay contract (same as web/js/core/feedback.js), validation, the draft,
/// and the answers over a stubbed URLSession (201 / 429 / 413 / 500) and a closed port (offline).
func runFeedbackTests() async {
    func json(_ p: FeedbackPayload) -> [String: Any]? {
        (try? p.jsonData()).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    }

    // payload
    let d = FeedbackDraft(category: .idea, text: "  想要一个睡觉的动作\n", contact: "  小红书 噜噜粉 ")
    let p = Feedback.payload(d, version: "0.29.0")
    check(p != nil, "feedback: payload built")
    if let p {
        let s = String(data: (try? p.jsonData()) ?? Data(), encoding: .utf8)
        check(s == #"{"app":{"platform":"mac","version":"0.29.0"},"category":"idea","contact":"小红书 噜噜粉","lang":"zh","text":"想要一个睡觉的动作","v":1}"#,
              "feedback: exact contract JSON (keys sorted, trimmed) — got \(s ?? "nil")")
    }
    let noContact = Feedback.payload(FeedbackDraft(category: .bug, text: "x", contact: "   "), version: nil)
    let o = noContact.flatMap(json)
    check(o?["contact"] is NSNull, "feedback: empty contact is null (key present)")
    check((o?["app"] as? [String: String]) == ["platform": "mac", "version": "0.0.0"], "feedback: no bundle version → 0.0.0")
    check(Set(o?.keys.map { $0 } ?? []) == ["v", "category", "text", "contact", "app", "lang"], "feedback: nothing else goes along")
    check(Feedback.payload(FeedbackDraft(text: " \n "), version: "1.0.0") == nil, "feedback: blank text → no payload")

    // validation (UTF-16 units, like the web)
    check(Feedback.validate(text: "", contact: "") == .empty, "feedback: empty")
    check(Feedback.validate(text: String(repeating: "字", count: 2000), contact: "") == nil, "feedback: 2000 ok")
    check(Feedback.validate(text: String(repeating: "字", count: 2001), contact: "") == .tooLong, "feedback: 2001 too long")
    check(Feedback.validate(text: "  " + String(repeating: "a", count: 2000) + "  ", contact: "") == nil, "feedback: spaces around don't count")
    check(Feedback.validate(text: "a", contact: String(repeating: "c", count: 101)) == .contactTooLong, "feedback: contact ≤ 100")
    check(Feedback.length("🍊") == 2, "feedback: counts like JavaScript .length")
    check(FeedbackCategory.allCases.map(\.rawValue) == ["bug", "idea", "praise", "other"], "feedback: categories")
    check(FeedbackCategory.allCases.map(\.label) == ["🐞 有 bug", "💡 想要的功能", "🥰 夸夸", "💬 其他"], "feedback: category labels")
    check(Feedback.version("v1.2.3-beta") == "1.2.3" && Feedback.version("1.2") == "0.0.0" && Feedback.version("0.28.1") == "0.28.1", "feedback: version x.y.z")
    check(Feedback.sentAlongLine(version: "0.29.0") == "会一起发送：平台和版本（Mac 0.29.0），以及一个只对应这条反馈的随机回复码（收回复用，认不出你是谁）。服务器还会记下国家或地区（两个字母）。不会发送聊天记录、配对码或其他任何内容。", "feedback: privacy line")
    check(Feedback.url(base: "https://relay.richzlulupet.com/")?.absoluteString == "https://relay.richzlulupet.com/_relay/feedback", "feedback: url")
    check(Feedback.message(.offline) == "没连上网，稍后再试" && Feedback.message(.tooMany) == "发得有点多啦，过一会儿再试" && Feedback.message(.sent) == "谢谢！已经收到啦", "feedback: messages")
    // goes to the author's relay even with a pair's own relayURL in the config
    check(HostedRelay.url(config: nil, defaults: nil, arguments: []) == "https://relay.richzlulupet.com", "feedback: author's relay by default")

    // draft in defaults
    let suite = "lulupet.test-feedback-\(UUID().uuidString)"
    if let defaults = UserDefaults(suiteName: suite) {
        check(FeedbackDraft.load(from: defaults) == FeedbackDraft(), "feedback: no draft → empty")
        d.save(to: defaults)
        check(FeedbackDraft.load(from: defaults) == d, "feedback: draft round trip")
        FeedbackDraft.clear(in: defaults)
        check(FeedbackDraft.load(from: defaults) == FeedbackDraft(), "feedback: draft cleared")
        defaults.set(Data("{\"category\":\"rant\"}".utf8), forKey: FeedbackDraft.defaultsKey)
        check(FeedbackDraft.load(from: defaults) == FeedbackDraft(), "feedback: broken draft ignored")
        defaults.removePersistentDomain(forName: suite)
    }

    // send over a stubbed session
    guard let payload = p else { return }
    let base = "https://feedback-stub.test"
    for (status, want) in [(201, Feedback.Outcome.sent), (429, .tooMany), (413, .tooLarge), (400, .error), (500, .error)] {
        StubProtocol.lock.lock()
        StubProtocol.replies["POST /_relay/feedback"] = .init(status: status, body: status == 429 ? #"{"error":"too many"}"# : #"{"ok":true}"#,
                                                               headers: status == 429 ? ["Retry-After": "60"] : [:])
        StubProtocol.requests.removeAll()
        StubProtocol.lock.unlock()
        let got = await Feedback.send(payload, base: base, session: stubSession)
        check(got == want, "feedback: \(status) → \(want) (got \(got))")
        StubProtocol.lock.lock()
        let r = StubProtocol.requests.last
        StubProtocol.lock.unlock()
        if status == 201 {
            check(r?.method == "POST" && r?.url.absoluteString == "https://feedback-stub.test/_relay/feedback", "feedback: POST to /_relay/feedback")
            let sent = r?.body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            check(sent?["text"] as? String == "想要一个睡觉的动作" && sent?["category"] as? String == "idea", "feedback: body on the wire")
        }
    }
    StubProtocol.lock.lock(); StubProtocol.replies["POST /_relay/feedback"] = nil; StubProtocol.lock.unlock()
    let ticketed = Feedback.payload(d, version: "0.29.0", reply: FeedbackThreads.makeTicket().reply)!
    for (status, want, unsure) in [(201, Feedback.Outcome.sentReply, false), (200, .error, true)] {
        StubProtocol.lock.lock()
        StubProtocol.replies["POST /_relay/feedback"] = .init(status: status, body: "<html>", headers: [:])
        StubProtocol.lock.unlock()
        let got = await Feedback.deliver(ticketed, base: base, session: stubSession)
        check(got.outcome == want && got.unknown == unsure, "feedback: unreadable \(status) → \(want) (got \(got))")
    }
    StubProtocol.lock.lock(); StubProtocol.replies["POST /_relay/feedback"] = nil; StubProtocol.lock.unlock()
    let closed = await Feedback.send(payload, base: "http://127.0.0.1:9", session: URLSession(configuration: .ephemeral), timeout: 5)
    check(closed == .offline, "feedback: nothing listening → offline (got \(closed))")

    // §51: replies. The ticket, the body, polling rules, one notice per reply, plain text.
    do {
        let t = FeedbackThreads.makeTicket()
        check(t.secret.count == 43 && t.reply.count == 43 && t.reply == FeedbackThreads.hash(t.secret), "feedback: ticket = 32 random bytes + their SHA-256")
        check(FeedbackThreads.hash("abc") == "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0", "feedback: the hash the relay and the web compute")
        let with = Feedback.payload(FeedbackDraft(text: "x"), version: "1.0.0", reply: t.reply)
        let body = (try? with?.jsonData()).flatMap { $0 }.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        check(body.contains("\"reply\":\"\(t.reply)\"") && !body.contains(t.secret), "feedback: only the hash goes with the send")
        check(Feedback.message(.sentReply) == "收到啦！作者回复后会在这里告诉你", "feedback: the new thanks line")

        let suite = "lulupet.feedbacktests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let now = 1_800_000_000_000.0
        check(FeedbackThreads.load(from: defaults).due(now: now, lastChecked: 0, force: true).isEmpty, "feedback: nothing sent → no request")
        FeedbackThreads.change(in: defaults) { $0.add(secret: t.secret, category: .bug, text: "卡住了", now: now) }
        var all = FeedbackThreads.load(from: defaults)
        check(all.due(now: now, lastChecked: 0, force: false) == [t.secret], "feedback: an open ticket is asked about")
        check(all.due(now: now + 1000, lastChecked: now, force: false).isEmpty, "feedback: not again within 6 h")
        check(all.due(now: now + 1000, lastChecked: now, force: true) == [t.secret], "feedback: at launch")
        check(all.due(now: now + FeedbackThreads.openMs, lastChecked: 0, force: true).isEmpty, "feedback: closed 30 days after the last activity")

        all.merge(secrets: [t.secret], answers: [[FeedbackMessage(from: "author", ts: now + 5, text: "修好了")]])
        check(all.list[0].isUnread && all.list[0].needsNotice, "feedback: a new reply is unread and to be announced")
        all.markNoticed(t.secret)
        check(all.list[0].isUnread && !all.list[0].needsNotice, "feedback: announced once")
        all.save(to: defaults)
        check(!FeedbackThreads.load(from: defaults).list[0].needsNotice, "feedback: remembered across launches")
        all.merge(secrets: [t.secret], answers: [[]])
        check(all.list[0].messages.count == 1, "feedback: an empty answer erases nothing")
        all.markRead(t.secret)
        check(!all.list[0].isUnread, "feedback: read")
        all.addOwn(t.secret, text: "谢谢", now: now + 10)
        check(!all.list[0].needsNotice && all.list[0].active == now + 10, "feedback: my follow-up is activity, not a reply")
        all.delete(t.secret)
        all.save(to: defaults)
        check(defaults.data(forKey: FeedbackThreads.defaultsKey) == nil, "feedback: deleting removes the secret")

        let links = { (s: String) in FeedbackThreads.linkParts(s).compactMap { $0.link?.absoluteString } }
        let joined = { (s: String) in FeedbackThreads.linkParts(s).map(\.text).joined() }
        let text = "下载：https://app.richzlulupet.com/download。装好再试"
        check(links(text) == ["https://app.richzlulupet.com/download"] && joined(text) == text, "feedback: our own address is a link")
        for bad in ["<a href=\"javascript:alert(1)\">x</a>", "**[x](https://evil.example)**", "http://app.richzlulupet.com/x",
                    "https://app.richzlulupet.com.evil.example/", "https://evil.example/?u=https://app.richzlulupet.com/x",
                    "https://app.richzlulupet.com@evil.test/"] {
            check(links(bad).isEmpty && joined(bad) == bad, "feedback: plain text stays plain — \(bad)")
        }
        check(FeedbackThreads.followupOutcome(status: 410, body: Data()) == .gone
              && FeedbackThreads.followupOutcome(status: 429, body: Data("{\"error\":\"thread full\"}".utf8)) == .full
              && FeedbackThreads.followupOutcome(status: 429, body: Data()) == .tooMany, "feedback: follow-up answers")
    }

    // §51 review fixes: every open thread is asked about, stale answers keep my follow-up, the ticket is saved first.
    do {
        let now = 1_800_000_000_000.0
        var all = FeedbackThreads()
        for i in 0..<12 { all.add(secret: "s\(i)", category: .bug, text: "t\(i)", now: now + Double(i)) }
        let due = all.due(now: now + 100, lastChecked: 0, force: true)
        check(due.count == 12 && FeedbackThreads.batches(due).map(\.count) == [10, 2], "feedback: 12 threads → two requests")
        check(FeedbackThreads.batches(due)[1].contains("s0"), "feedback: the oldest is asked about too")

        all.addOwn("s0", text: "追问", now: now + 50)
        let old = FeedbackMessage(from: "author", ts: now + 20, text: "回复")
        all.merge(secrets: ["s0"], answers: [[old]])
        let mine = { all.list.first { $0.secret == "s0" }!.messages }
        check(mine().map(\.text) == ["回复", "追问"], "feedback: an older answer does not wipe my follow-up")
        all.merge(secrets: ["s0"], answers: [[old, FeedbackMessage(from: "user", ts: now + 51, text: "追问")]])
        check(mine().count == 2 && mine()[1].pending == nil, "feedback: handed back once, no duplicate")
        all.merge(secrets: ["s0"], answers: [[old]])
        check(mine().count == 2, "feedback: a stale answer after that keeps it too")

        var t = FeedbackThreads()
        let first = t.begin(category: .bug, text: "a", now: now)
        t.end(first.secret, fresh: first.fresh, .unknown)
        let again = t.begin(category: .bug, text: "a", now: now + 1)
        check(again.secret == first.secret && !again.fresh && t.list.count == 1, "feedback: a retry reuses the ticket, one thread")
        t.end(again.secret, fresh: again.fresh, .refused)
        check(t.list.count == 1, "feedback: refused after an unanswered try keeps the ticket")
        t.end(again.secret, fresh: again.fresh, .kept)
        check(!t.list[0].isUnconfirmed, "feedback: confirmed")
        let next = t.begin(category: .bug, text: "b", now: now + 2)
        t.end(next.secret, fresh: next.fresh, .refused)
        check(next.secret != first.secret && t.list.count == 1, "feedback: a definite refusal drops the new ticket")

        var u = FeedbackThreads()
        let a = u.begin(category: .bug, text: "A", now: now)
        u.end(a.secret, fresh: a.fresh, .unknown)
        let b = u.begin(category: .bug, text: "B", now: now + 1)
        check(b.secret != a.secret && b.fresh && u.list.map(\.text) == ["B", "A"], "feedback: other words get a new ticket, A stays")
        check(u.begin(category: .idea, text: "A", now: now + 2).secret != a.secret, "feedback: another category too")
        let retry = u.begin(category: .bug, text: "A", now: now + 3)
        u.end(retry.secret, fresh: retry.fresh, .unsupported)
        check(retry.secret == a.secret && !u.list.first { $0.secret == a.secret }!.isUnconfirmed,
              "feedback: resent to a relay without replies → no longer unconfirmed")
    }
}
