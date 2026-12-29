import Foundation

/// 停用旧版本 (docs/upgrade-compat.md §47): from the day announced by the hosted relay's `GET /notice.json`, 噜噜中转 stops
/// serving clients below `minVersion` (today: ≤ 0.25 → 0.26.0). Pure rules + the words; no clock (`now` is passed in), no
/// network. Port of web/js/core/cutoff.js: same rules, same copy, tests on both sides.
///
/// The notice is data: `{"minVersion":"0.26.0","cutoff":"2026-12-29","enforced":false}`. `enforced` = the relay's switch is
/// on (it refuses old clients right now). The day is Asia/Shanghai, start of the day. Only 噜噜中转 does this: pairs on a
/// Firebase of their own never see a warning.
public struct CutoffNotice: Equatable, Sendable {
    public var minVersion: AppVersion
    /// "2026-12-29"
    public var cutoff: String
    public var cutoffAt: Date
    public var enforced: Bool
    public var month: Int
    public var day: Int

    public static let path = "/notice.json"
    /// How often the notice is read again while the app runs.
    public static let refreshInterval: TimeInterval = 6 * 3600

    /// `over` = the relay's switch is on; the day alone stops nobody (`due`: it has come, the switch is still off).
    public enum Phase: String, Equatable, Sendable { case soon, due, over }

    public struct Warning: Equatable, Sendable {
        public var phase: Phase
        /// TA's version for a partner warning; nil for my own.
        public var version: String?
        public var line: String
        public init(phase: Phase, version: String?, line: String) { self.phase = phase; self.version = version; self.line = line }
    }

    public init?(minVersion: String?, cutoff: String?, enforced: Bool) {
        guard let v = AppVersion(minVersion), v != AppVersion(0, 0, 0), let cutoff else { return nil }
        let p = cutoff.split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3, p[0].count == 4, p[1].count == 2, p[2].count == 2,
              let y = Int(p[0]), let m = Int(p[1]), let d = Int(p[2]), (1...12).contains(m), (1...31).contains(d) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Shanghai") ?? TimeZone(secondsFromGMT: 8 * 3600)!
        guard let at = cal.date(from: DateComponents(year: y, month: m, day: d)),
              cal.dateComponents([.year, .month, .day], from: at) == DateComponents(year: y, month: m, day: d) else { return nil }   // 02-31 is no day
        self.minVersion = v; self.cutoff = cutoff; self.cutoffAt = at; self.enforced = enforced; self.month = m; self.day = d
    }

    /// The relay's JSON; anything else → nil.
    public init?(json: Data) {
        guard let o = try? JSONSerialization.jsonObject(with: json) as? [String: Any] else { return nil }
        self.init(minVersion: o["minVersion"] as? String, cutoff: o["cutoff"] as? String, enforced: (o["enforced"] as? Bool) == true)
    }

    /// The JSON the app keeps between launches (the same shape the relay sends).
    public var json: Data {
        (try? JSONSerialization.data(withJSONObject: ["minVersion": minVersion.description, "cutoff": cutoff, "enforced": enforced])) ?? Data()
    }

    public func phase(now: Date) -> Phase { enforced ? .over : now >= cutoffAt ? .due : .soon }

    /// From a day before the announced day until the switch is seen on, a client with an old partner re-reads the notice.
    public func shouldFreshen(now: Date) -> Bool { !enforced && now >= cutoffAt.addingTimeInterval(-86_400) }

    private var dayText: String { L("{month} 月 {day} 日", ["month": month, "day": day]) }

    /// The China-reachable download page, without a scheme so it stays one short line in an old app's bubble.
    public static let downloadAddress = "app.richzlulupet.com/download"

    /// The words for a partner on a stopped version (web `oldPartnerText`): the 「叫 TA 升级」 message, or the sentence to copy
    /// and send another way. A ≤ 0.25 app shows it as plain text, at most 5 lines. `sure` = TA's version is known to be old.
    public func oldPartnerText(_ phase: Phase, sure: Bool = true) -> String {
        let first: String
        switch phase {
        case .soon: first = "你的噜噜太旧啦，\(month) 月 \(day) 日起连不上～"  // i18n-ignore: sent to a partner on an old (Chinese) version
        case .due: first = "你的噜噜太旧啦，随时会连不上～"  // i18n-ignore: sent to a partner on an old (Chinese) version
        case .over: first = sure ? "你的噜噜太旧啦，现在连不上了～" : "你的噜噜要是还是旧版，记得更新哦～"  // i18n-ignore: sent to a partner on an old (Chinese) version
        }
        return "\(first)\n\(Self.downloadAddress)\n浏览器打开更新，配对记录都在"  // i18n-ignore: sent to a partner on an old (Chinese) version
    }

    /// The red line about a partner (`who` = "TA" or the pair's name; web `partnerLine`). A message to a stopped partner is kept and arrives
    /// once they update, so it never says that nothing reaches them.
    private func partnerLine(_ who: String, _ p: Phase, sure: Bool) -> String {
        let ta = who == "TA", params = ["name": who, "date": dayText]
        // `sure` false = only the relay's marker: TA may have updated to a version that reports none
        switch (p, sure) {
        case (.soon, true): return ta ? L("TA 的噜噜版本太旧，{date}起将无法连接，叫 TA 更新吧", params) : L("{name}的噜噜版本太旧，{date}起将无法连接，叫 TA 更新吧", params)
        case (.soon, false): return ta ? L("TA 的噜噜版本可能太旧，{date}起将无法连接，叫 TA 更新吧", params) : L("{name}的噜噜版本可能太旧，{date}起将无法连接，叫 TA 更新吧", params)
        case (.due, true): return ta ? L("TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧") : L("{name}的噜噜版本太旧，随时会连不上，叫 TA 更新吧", params)
        case (.due, false): return ta ? L("TA 的噜噜版本可能太旧，随时会连不上，叫 TA 更新吧") : L("{name}的噜噜版本可能太旧，随时会连不上，叫 TA 更新吧", params)
        case (.over, true): return ta ? L("TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息") : L("{name}的噜噜版本太旧，已被停用，TA 更新后才能收到消息", params)
        case (.over, false): return ta ? L("TA 可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息") : L("{name}可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息", params)
        }
    }

    /// My own version is below the announced minimum → the line for the red strip; else nil (unknown / dev builds never warn).
    public func selfWarning(mine: String?, now: Date) -> Warning? {
        guard let v = AppVersion(mine), v != AppVersion(0, 0, 0), v < minVersion else { return nil }
        let p = phase(now: now)
        let when = p == .due ? L("随时会无法连接") : L("{dayText}起将无法连接", ["dayText": dayText])
        return Warning(phase: p, version: nil, line: p == .over ? L("此版本已停用，请更新") : L("当前版本即将停用：{when}，请尽快更新", ["when": when]))
    }

    /// TA's presence `app` is below the announced minimum → the warning; else nil. Only a version that parses counts: no `app`
    /// (a web / Windows / Linux / Android client before v0.33 never wrote one), "mac b412", junk, "0.0.0" → nil, never a guess.
    /// `who` = "TA" (one pair) or the pair's name.
    public func partnerWarning(app: String?, now: Date, who: String = "TA") -> Warning? {
        guard let v = AppVersion(app), v != AppVersion(0, 0, 0), v < minVersion else { return nil }
        let p = phase(now: now)
        return Warning(phase: p, version: v.description, line: partnerLine(who, p, sure: true))
    }

    /// A ≤ 0.25 client seen on TA's seat within this long counts as "TA's version is too old" (the relay's marker).
    public static let oldSeenWindow: TimeInterval = 3 * 86_400
    /// The marker is worth polling until this long after the day (marker window + a margin), every `oldPollInterval`.
    public static let oldPollUntil: TimeInterval = 7 * 86_400
    public static let oldPollInterval: TimeInterval = 30 * 60

    /// The relay's marker for TA's seat (`oldClientSeenAt[partnerSeat]`, ms): a ≤ 0.25 client WROTE on that seat within the last
    /// 3 days. The relay marks a seat only from a write to it (a ≤ 0.25 client writes only its own seat), so a second old device of
    /// mine marks MY seat, never TA's. It covers what `app` cannot (Windows / Linux / Android / web ≤ 0.25 never wrote one).
    /// Never used when TA's `app` is known: `partnerCutoffWarning` lets a parsable `app` decide alone.
    public func oldSeenWarning(seenAt: Int64?, now: Date, who: String = "TA") -> Warning? {
        guard let seenAt else { return nil }
        let seen = Date(timeIntervalSince1970: TimeInterval(seenAt) / 1000)
        guard now.timeIntervalSince(seen) <= Self.oldSeenWindow, seen.timeIntervalSince(now) <= 3600 else { return nil }
        let p = phase(now: now)
        return Warning(phase: p, version: nil, line: partnerLine(who, p, sure: false))
    }

    /// TA's `app` is a real version (not "0.0.0", not unparsable).
    static func known(_ app: String?) -> AppVersion? { AppVersion(app).flatMap { $0 == AppVersion(0, 0, 0) ? nil : $0 } }

    /// TA's warning: a parsable `app` decides alone (at or above the minimum = no warning, whatever the marker says: TA updated);
    /// only an unknown version falls back to the marker for TA's seat.
    public func partnerCutoffWarning(app: String?, oldSeenAt: Int64?, now: Date, who: String = "TA") -> Warning? {
        if Self.known(app) != nil { return partnerWarning(app: app, now: now, who: who) }
        return oldSeenWarning(seenAt: oldSeenAt, now: now, who: who)
    }

    /// Whether the marker is worth reading now: not long after the day, and TA's version not already known to be fine.
    public func shouldPollOld(partnerApp: String?, now: Date) -> Bool {
        guard now <= cutoffAt.addingTimeInterval(Self.oldPollUntil) else { return false }
        guard let v = Self.known(partnerApp) else { return true }
        return v < minVersion
    }
}
