// 停用旧版本 (ClientCutoff.swift): the notice, the day (Asia/Shanghai, injected `now`), my version / TA's below the minimum, the words.
// The same cases as web/tests/cutoff.test.mjs.
import Foundation
import LuluCore

func runCutoffTests() {
    let json = #"{"minVersion":"0.26.0","cutoff":"2026-12-29","enforced":false}"#.data(using: .utf8)!
    let n = CutoffNotice(json: json)!
    var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    let day = cal.date(from: DateComponents(year: 2026, month: 12, day: 29))!
    check(n.minVersion == AppVersion(0, 26, 0) && n.cutoff == "2026-12-29" && !n.enforced && n.month == 12 && n.day == 29, "cutoff: notice parsed")
    check(n.cutoffAt == day && n.cutoffAt.timeIntervalSince1970 == 1_798_473_600, "cutoff: the day starts at midnight Shanghai")
    check(CutoffNotice(json: #"{"minVersion":"0.26.0","cutoff":"2026-12-29","enforced":true}"#.data(using: .utf8)!)?.enforced == true, "cutoff: enforced")
    check(CutoffNotice(json: #"{"minVersion":"0.26.0","cutoff":"2026-12-29","enforced":"yes"}"#.data(using: .utf8)!)?.enforced == false, "cutoff: only a real true")
    for bad in ["", "{", "[]", "{}", #"{"minVersion":"0.26.0"}"#, #"{"cutoff":"2026-12-29"}"#, #"{"minVersion":"x","cutoff":"2026-12-29"}"#,
                #"{"minVersion":"0.0.0","cutoff":"2026-12-29"}"#, #"{"minVersion":"0.26.0","cutoff":"2026-13-01"}"#, #"{"minVersion":"0.26.0","cutoff":"12/29"}"#,
                #"{"minVersion":"0.26.0","cutoff":"2026-02-31"}"#] {
        check(CutoffNotice(json: bad.data(using: .utf8)!) == nil, "cutoff: junk is no notice (\(bad))")
    }
    check(CutoffNotice(json: n.json) == n, "cutoff: the stored form reads back")
    // phase
    check(n.phase(now: day - 1) == .soon && n.phase(now: day) == .due && n.phase(now: day + 86_400) == .due, "cutoff: soon before the day, due from midnight Shanghai; the day alone stops nobody")
    var forced = n; forced.enforced = true
    check(forced.phase(now: day - 10 * 86_400) == .over, "cutoff: the relay's switch makes it over at once")
    // my own version
    let before = day - 5 * 86_400
    check(n.selfWarning(mine: "0.25.2", now: before) == .init(phase: .soon, version: nil, line: "当前版本即将停用：12 月 29 日起将无法连接，请尽快更新"), "cutoff: my line before the day")
    check(n.selfWarning(mine: "0.25.2", now: day) == .init(phase: .due, version: nil, line: "当前版本即将停用：随时会无法连接，请尽快更新"), "cutoff: my line after the day, switch off")
    check(n.selfWarning(mine: "0.26.0", now: before) == nil && n.selfWarning(mine: "0.33.1", now: day) == nil, "cutoff: at or above the minimum is fine")
    for unknown in [nil, "", "0.0.0", "mac b412", "junk"] as [String?] { check(n.selfWarning(mine: unknown, now: day) == nil, "cutoff: unknown own version never warns (\(unknown ?? "nil"))") }
    let later = CutoffNotice(minVersion: "0.40.0", cutoff: "2027-03-05", enforced: false)!
    check(later.selfWarning(mine: "0.33.1", now: day)?.line == "当前版本即将停用：3 月 5 日起将无法连接，请尽快更新", "cutoff: a later cutoff is data only")
    // TA's version
    check(n.partnerWarning(app: "0.25.0", now: day - 86_400) == .init(phase: .soon, version: "0.25.0", line: "TA 的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧"), "cutoff: TA's line before the day")
    check(n.partnerWarning(app: "0.24", now: day) == .init(phase: .due, version: "0.24.0", line: "TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧"), "cutoff: TA's line after the day, switch off")
    check(n.partnerWarning(app: "0.25.0", now: day - 1, who: "小美")?.line == "小美的噜噜版本太旧，12 月 29 日起将无法连接，叫 TA 更新吧", "cutoff: several pairs name the pair")
    check(n.partnerWarning(app: "0.26.0", now: day) == nil && n.partnerWarning(app: "0.33.1", now: day) == nil, "cutoff: TA at or above the minimum")
    for unknown in [nil, "", "0.0.0", "mac b412", "0.25.0.1", "abc"] as [String?] { check(n.partnerWarning(app: unknown, now: day) == nil, "cutoff: no / unparsable app is never a warning (\(unknown ?? "nil"))") }
    // the words for a stopped partner (the same as the web's oldPartnerText), and the ping that carries them
    let soonText = "你的噜噜太旧啦，12 月 29 日起连不上～\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在"
    check(n.oldPartnerText(.soon) == soonText, "cutoff: the ping's words for a stopped partner")
    check(n.oldPartnerText(.due).hasPrefix("你的噜噜太旧啦，随时会连不上～") && n.oldPartnerText(.over).hasPrefix("你的噜噜太旧啦，现在连不上了～")
        && n.oldPartnerText(.over, sure: false).hasPrefix("你的噜噜要是还是旧版，记得更新哦～") && n.oldPartnerText(.over).hasSuffix("\napp.richzlulupet.com/download\n浏览器打开更新，配对记录都在"), "cutoff: words per phase")
    check(forced.partnerWarning(app: "0.25.0", now: day)?.line == "TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息", "cutoff: switch on, known old")
    check(forced.oldSeenWarning(seenAt: Int64(day.timeIntervalSince1970 * 1000), now: day)?.line == "TA 可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息", "cutoff: switch on, marker only")
    check(!n.shouldFreshen(now: day - 86_401) && n.shouldFreshen(now: day - 86_400) && n.shouldFreshen(now: day + 30 * 86_400) && !forced.shouldFreshen(now: day), "cutoff: re-read around the day until the switch is seen")
    check(later.oldPartnerText(.soon).hasPrefix("你的噜噜太旧啦，3 月 5 日起连不上～"), "cutoff: the date comes from the notice")
    let stopped = UpgradePing.message(from: .lulu, version: "0.33.1", words: soonText, ts: 1)!
    check(stopped.text == soonText && stopped.upgradeTo == "0.33.1" && UpgradePing.shouldShowUpdateButton(message: stopped, mine: "0.25.0"), "cutoff: same wire form, a ≤ 0.25 Mac still gets 一键更新")
    check(UpgradePing.message(from: .lulu, version: "0.33.1", ts: 1)!.text == "我升级到 v0.33.1 啦，你也更新一下吧～", "cutoff: other partners keep the usual words")

    let stop = SetupTodos.compute(hasCity: true, waterOn: true, standOn: true, paired: true, partnerOlder: true,
                                  partnerCutoff: forced.partnerWarning(app: "0.25.0", now: day), dismissed: [])
    check(stop.map(\.title) == ["TA 的版本比你旧"] && stop[0].detail == "TA 还在用 v0.25.0，已被停用，TA 更新后才能收到消息。复制提醒，用微信等发给 TA", "cutoff: 待设置 explains the stop")
    let maybe = SetupTodos.compute(hasCity: true, waterOn: true, standOn: true, paired: true, partnerOlder: true,
                                   partnerCutoff: forced.oldSeenWarning(seenAt: Int64(day.timeIntervalSince1970 * 1000), now: day), dismissed: [])
    check(maybe.map(\.title) == ["TA 的版本可能比你旧"] && maybe[0].detail.hasPrefix("TA 可能还在用"), "cutoff: 待设置 says 可能 with only the marker")
    for (t, words) in [(day - 1, "起将无法连接"), (day + 1, "随时会连不上")] {
        let row = SetupTodos.compute(hasCity: true, waterOn: true, standOn: true, paired: true, partnerOlder: true,
                                     partnerCutoff: n.partnerWarning(app: "0.25.0", now: t), dismissed: [])
        check(row.count == 1 && row[0].detail.contains(words), "cutoff: 待设置 says TA will lose the connection (\(words))")
    }
    // the relay's per-room marker
    func ms(_ d: Date) -> Int64 { Int64(d.timeIntervalSince1970 * 1000) }
    let nowSoon = day - 86_400
    check(n.oldSeenWarning(seenAt: ms(nowSoon - 3600), now: nowSoon) == .init(phase: .soon, version: nil, line: "TA 的噜噜版本可能太旧，12 月 29 日起将无法连接，叫 TA 更新吧"), "cutoff: marker within 3 days warns")
    check(n.oldSeenWarning(seenAt: ms(day - 1), now: day + 1)?.line == "TA 的噜噜版本可能太旧，随时会连不上，叫 TA 更新吧", "cutoff: marker, after the day")
    check(n.oldSeenWarning(seenAt: ms(nowSoon - 3 * 86_400), now: nowSoon) != nil && n.oldSeenWarning(seenAt: ms(nowSoon - 3 * 86_400 - 1), now: nowSoon) == nil, "cutoff: marker window is 3 days")
    check(n.oldSeenWarning(seenAt: nil, now: nowSoon) == nil && n.oldSeenWarning(seenAt: ms(nowSoon + 7200), now: nowSoon) == nil, "cutoff: no marker / future marker = nothing")
    check(n.oldSeenWarning(seenAt: ms(nowSoon), now: nowSoon, who: "小美")?.line == "小美的噜噜版本可能太旧，12 月 29 日起将无法连接，叫 TA 更新吧", "cutoff: marker names the pair")
    // the marker never overrides a known version; polling rules
    let fresh = ms(nowSoon - 60)
    check(n.partnerCutoffWarning(app: "0.33.1", oldSeenAt: fresh, now: nowSoon) == nil && n.partnerCutoffWarning(app: "0.26.0", oldSeenAt: fresh, now: nowSoon) == nil, "cutoff: TA updated (app ≥ minimum) → no warning although the marker is fresh")
    check(n.partnerCutoffWarning(app: "0.25.0", oldSeenAt: nil, now: nowSoon)?.version == "0.25.0", "cutoff: a low app warns by itself")
    check(n.partnerCutoffWarning(app: nil, oldSeenAt: fresh, now: nowSoon)?.version == nil && n.partnerCutoffWarning(app: nil, oldSeenAt: fresh, now: nowSoon) != nil, "cutoff: no app → the marker speaks")
    check(n.partnerCutoffWarning(app: "0.0.0", oldSeenAt: fresh, now: nowSoon) != nil, "cutoff: a dev build is unknown, not new")
    check(n.shouldPollOld(partnerApp: nil, now: nowSoon) && n.shouldPollOld(partnerApp: "0.25.0", now: nowSoon) && !n.shouldPollOld(partnerApp: "0.33.1", now: nowSoon), "cutoff: poll only while TA's version is unknown / low")
    check(n.shouldPollOld(partnerApp: nil, now: day + 7 * 86_400) && !n.shouldPollOld(partnerApp: nil, now: day + 7 * 86_400 + 1), "cutoff: polling stops a week after the day")
}
