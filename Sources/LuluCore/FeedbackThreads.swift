import CryptoKit
import Foundation

/// 「我的反馈」 (§51): the sender's side of the author's replies. Same rules as web/js/core/feedback-threads.js.
///
/// A ticket is a random secret made on this Mac. The relay gets only its SHA-256 with the feedback; the secret is sent
/// (in a POST body, never a URL or a log) to read the thread or to write again. It is not derived from, or linked to,
/// the pair, the device or push. Threads live in the profile's defaults; nobody who never sent feedback has any, so
/// nothing is ever polled for them.
public struct FeedbackMessage: Codable, Equatable, Sendable {
    public var from: String   // "author" | "user"
    public var ts: Double     // ms
    public var text: String
    /// A follow-up of mine the relay has not handed back yet.
    public var pending: Bool?
    public init(from: String, ts: Double, text: String, pending: Bool? = nil) {
        self.from = from; self.ts = ts; self.text = text; self.pending = pending
    }
}

public struct FeedbackThread: Codable, Equatable, Sendable, Identifiable {
    public var secret: String
    public var category: FeedbackCategory
    public var text: String
    public var ts: Double
    /// The last activity (sent / a message).
    public var active: Double
    public var messages: [FeedbackMessage] = []
    /// ts of the newest author reply read / announced.
    public var seen: Double = 0
    public var noticed: Double = 0
    /// "sending" = saved before the send and not (yet) known to have arrived.
    public var state: String?
    public var id: String { secret }
    public var isUnconfirmed: Bool { state == "sending" }

    public var lastAuthorTs: Double { messages.filter { $0.from == "author" }.map(\.ts).max() ?? 0 }
    public var isUnread: Bool { lastAuthorTs > seen }
    public var needsNotice: Bool { lastAuthorTs > max(seen, noticed) }
}

public struct FeedbackThreads: Equatable, Sendable {
    public static let defaultsKey = "feedbackThreads"
    public static let checkedKey = "feedbackChecked"
    public static let pollMs: Double = 6 * 3_600_000
    public static let openMs: Double = 30 * 86_400_000
    public static let maxSecrets = 10   // per request; more open threads go in further requests
    /// How a send went: the relay has the ticket / no usable answer / definitely not stored.
    public enum Fate: Sendable { case kept, unknown, refused, unsupported }
    public static let maxThreads = 20
    public static var replyNotice: String { L("作者回复了你的反馈 💬") }
    public static let linkHost = "app.richzlulupet.com"

    public var list: [FeedbackThread]
    public init(list: [FeedbackThread] = []) { self.list = list }

    public static func load(from d: UserDefaults) -> FeedbackThreads {
        guard let data = d.data(forKey: defaultsKey), let list = try? JSONDecoder().decode([FeedbackThread].self, from: data) else { return FeedbackThreads() }
        return FeedbackThreads(list: list)
    }

    public func save(to d: UserDefaults) {
        if list.isEmpty {
            d.removeObject(forKey: Self.defaultsKey)
            d.removeObject(forKey: Self.checkedKey)
        } else if let data = try? JSONEncoder().encode(list) {
            d.set(data, forKey: Self.defaultsKey)
        }
    }

    /// Re-reads, changes, writes back (so a thread deleted meanwhile stays deleted).
    public static func change(in d: UserDefaults, _ body: (inout FeedbackThreads) -> Void) {
        var t = load(from: d)
        body(&t)
        t.save(to: d)
    }

    private mutating func edit(_ secret: String, _ body: (inout FeedbackThread) -> Void) {
        if let i = list.firstIndex(where: { $0.secret == secret }) { body(&list[i]) }
    }

    /// Newest first.
    public mutating func add(secret: String, category: FeedbackCategory, text: String, now: Double) {
        list.removeAll { $0.secret == secret }
        list.insert(FeedbackThread(secret: secret, category: category, text: text, ts: now, active: now), at: 0)
        list = Array(list.prefix(Self.maxThreads))
    }

    /// Saves the ticket BEFORE the request, so an answer that never comes does not lose it. A retry of the same words
    /// (category and text) uses that unconfirmed thread's secret again (the relay stores them once); anything else gets
    /// a new ticket and the unconfirmed thread stays.
    public mutating func begin(category: FeedbackCategory, text: String, now: Double) -> (secret: String, reply: String, fresh: Bool) {
        let was = list.first { $0.isUnconfirmed && $0.category == category && $0.text == text }
        let secret = was?.secret ?? Self.makeTicket().secret
        var t = was ?? FeedbackThread(secret: secret, category: category, text: text, ts: now, active: now)
        t.category = category; t.text = text; t.active = now; t.state = "sending"
        list.removeAll { $0.secret == secret }
        list.insert(t, at: 0)
        return (secret, Self.hash(secret), was == nil)
    }

    /// "refused" drops the thread, unless an earlier unanswered try may have got through. "unsupported" (sent, to a
    /// relay without replies) does too, and an earlier one is no longer shown as unconfirmed.
    public mutating func end(_ secret: String, fresh: Bool, _ fate: Fate) {
        switch fate {
        case .kept:
            edit(secret) { $0.state = nil }
            list = Array(list.prefix(Self.maxThreads))
        case .refused:
            if fresh { list.removeAll { $0.secret == secret && $0.isUnconfirmed } }
        case .unsupported:
            if fresh { list.removeAll { $0.secret == secret && $0.isUnconfirmed } } else { edit(secret) { $0.state = nil } }
        case .unknown: break
        }
    }

    public mutating func delete(_ secret: String) { list.removeAll { $0.secret == secret } }
    public mutating func markRead(_ secret: String) { edit(secret) { $0.seen = $0.lastAuthorTs; $0.noticed = $0.seen } }
    public mutating func markNoticed(_ secret: String) { edit(secret) { $0.noticed = $0.lastAuthorTs } }
    public mutating func addOwn(_ secret: String, text: String, now: Double) {
        edit(secret) { $0.messages.append(FeedbackMessage(from: "user", ts: now, text: text, pending: true)); $0.active = now }
    }

    /// Still worth asking about: 30 days from the last activity.
    public func open(now: Double) -> [FeedbackThread] {
        list.filter { now - $0.active < Self.openMs }.sorted { $0.active > $1.active }
    }

    /// The secrets to ask about now ([] = no request): only with an open thread, and unless `force` every 6 hours.
    public func due(now: Double, lastChecked: Double, force: Bool) -> [String] {
        let secrets = open(now: now).map(\.secret)
        if secrets.isEmpty { return [] }
        if !force && now >= lastChecked && now - lastChecked < Self.pollMs { return [] }
        return secrets
    }

    /// The server's messages for `secrets` (same order). An empty answer never erases what is already here.
    public mutating func merge(secrets: [String], answers: [[FeedbackMessage]]) {
        for (secret, messages) in zip(secrets, answers) {
            let good = messages.filter { $0.from == "author" || $0.from == "user" }
            guard !good.isEmpty else { continue }
            edit(secret) { t in
                t.messages = Self.combine(t.messages, good)
                t.state = nil   // there are messages under this ticket: it arrived
                t.active = max(t.active, good.map(\.ts).max() ?? 0)
            }
        }
    }

    /// The relay's messages plus what only this Mac has yet (an answer can be older than my last follow-up).
    static func combine(_ local: [FeedbackMessage], _ server: [FeedbackMessage]) -> [FeedbackMessage] {
        var rest = server
        func take(_ match: (FeedbackMessage) -> Bool) -> Bool {
            guard let i = rest.firstIndex(where: match) else { return false }
            rest.remove(at: i)
            return true
        }
        var extra = local.filter { $0.pending != true }.filter { m in !take { $0.from == m.from && $0.ts == m.ts && $0.text == m.text } }
        extra += local.filter { $0.pending == true }.filter { m in !take { $0.from == "user" && $0.text == m.text } }
        return server + extra
    }

    /// What the relay does to a text, done here too so my copy can be recognised.
    static func tidy(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").unicodeScalars
        where u == "\t" || u == "\n" || (u.value >= 32 && u.value != 127) { out.append(u) }
        return String(out).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: ticket, links, network

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func hash(_ secret: String) -> String { base64url(Data(SHA256.hash(data: Data(secret.utf8)))) }

    /// (secret, what the relay stores). 32 random bytes.
    public static func makeTicket() -> (secret: String, reply: String) {
        let secret = base64url(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
        return (secret, hash(secret))
    }

    /// Plain text with only `https://app.richzlulupet.com/…` marked as a link; everything else stays as typed.
    public static func linkParts(_ s: String) -> [(text: String, link: URL?)] {
        let urlChars = "A-Za-z0-9\\-._~/?#&=%+"
        guard let re = try? NSRegularExpression(pattern: "(?<![\(urlChars):@])https://app\\.richzlulupet\\.com/[\(urlChars)]*") else { return [(s, nil)] }
        let ns = s as NSString
        var out: [(text: String, link: URL?)] = []
        var from = 0
        for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            var link = ns.substring(with: m.range)
            while let c = link.last, ".?&#+=~-".contains(c) { link.removeLast() }
            guard let url = URL(string: link), url.scheme == "https", url.host == linkHost else { continue }
            if m.range.location > from { out.append((ns.substring(with: NSRange(location: from, length: m.range.location - from)), nil)) }
            out.append((link, url))
            from = m.range.location + (link as NSString).length
        }
        if from < ns.length { out.append((ns.substring(from: from), nil)) }
        return out
    }

    private static func post(_ path: String, base: String, body: [String: Any], session: URLSession, timeout: TimeInterval) async throws -> (Int, Data) {
        guard let url = Feedback.url(base: base)?.appendingPathComponent(path) else { throw URLError(.badURL) }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpShouldHandleCookies = false
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await session.data(for: req)
        return ((resp as? HTTPURLResponse)?.statusCode ?? 0, data)
    }

    public static func batches(_ secrets: [String]) -> [[String]] {
        stride(from: 0, to: secrets.count, by: maxSecrets).map { Array(secrets[$0..<min($0 + maxSecrets, secrets.count)]) }
    }

    /// Asks the relay about the open threads. No request without one. → true when an answer was stored. Never throws;
    /// a failure changes no thread.
    @MainActor
    public static func poll(defaults d: UserDefaults, base: String, force: Bool,
                            now: Double = Date().timeIntervalSince1970 * 1000, session: URLSession = .shared) async -> Bool {
        let secrets = load(from: d).due(now: now, lastChecked: d.double(forKey: checkedKey), force: force)
        guard !secrets.isEmpty else { return false }
        d.set(now, forKey: checkedKey)   // the try counts: offline or refused, the next one is 6 h later (or at launch)
        struct Answer: Decodable {
            struct Thread: Decodable { var messages: [FeedbackMessage] }
            var threads: [Thread]
        }
        var stored = false
        for batch in batches(secrets) {
            guard let (status, data) = try? await post("thread", base: base, body: ["v": 1, "secrets": batch], session: session, timeout: 15),
                  status == 200, let answer = try? JSONDecoder().decode(Answer.self, from: data) else { break }
            change(in: d) { $0.merge(secrets: batch, answers: answer.threads.map(\.messages)) }
            stored = true
        }
        return stored
    }

    public enum FollowupOutcome: Equatable, Sendable {
        case sent, offline, tooMany, gone, full, empty, tooLong, error

        public var message: String {
            switch self {
            case .sent: return L("发出去啦")
            case .offline: return L("没连上网，稍后再试")
            case .tooMany: return L("发得有点多啦，过一会儿再试")
            case .gone: return L("这条反馈已经过期了，重新写一条吧")
            case .full: return L("这条已经聊得够长啦，重新写一条吧")
            case .empty: return L("先写点什么吧")
            case .tooLong: return L("最多 {n} 个字", ["n": Feedback.maxText])
            case .error: return L("没发出去，稍后再试")
            }
        }
    }

    public static func followupOutcome(status: Int, body: Data) -> FollowupOutcome {
        switch status {
        case 200, 201: return .sent
        case 410: return .gone
        case 429:
            let error = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["error"] as? String
            return error == "thread full" ? .full : .tooMany
        default: return .error
        }
    }

    /// Writes again in a thread.
    @MainActor
    public static func followup(secret: String, text raw: String, defaults d: UserDefaults, base: String,
                                now: Double = Date().timeIntervalSince1970 * 1000, session: URLSession = .shared) async -> FollowupOutcome {
        let text = tidy(raw)
        if text.isEmpty { return .empty }
        if text.utf16.count > Feedback.maxText { return .tooLong }
        guard let (status, data) = try? await post("followup", base: base, body: ["v": 1, "secret": secret, "text": text],
                                                   session: session, timeout: 15) else { return .offline }
        let outcome = followupOutcome(status: status, body: data)
        if outcome == .sent { change(in: d) { $0.addOwn(secret, text: text, now: now) } }
        return outcome
    }
}
