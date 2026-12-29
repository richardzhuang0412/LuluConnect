import Foundation
import LuluCore

/// UI translations (docs/i18n.md): `L()` against the vectors the web and Electron use (web/tests/vectors/i18n.json),
/// the launch rules, and the converted feedback form in English. Leaves the language Chinese.
func runL10nTests() {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    struct Vectors: Decodable {
        struct Param: Decodable {
            let value: Any
            init(from decoder: Decoder) throws {
                let c = try decoder.singleValueContainer()
                if let i = try? c.decode(Int.self) { value = i }
                else if let d = try? c.decode(Double.self) { value = d }
                else { value = try c.decode(String.self) }
            }
        }
        struct Who: Decodable { var name: String?; var friend: Bool? ; var ta: L10n.TA { L10n.TA(name: name, friend: friend ?? false) } }
        enum Value: Decodable {
            case who(Who), plain(Param)
            init(from decoder: Decoder) throws {
                if let p = try? Param(from: decoder) { self = .plain(p) } else { self = .who(try Who(from: decoder)) }
            }
            var any: Any { switch self { case .who(let w): return w.ta; case .plain(let p): return p.value } }
        }
        struct Text: Decodable { var lang: String; var key: String; var params: [String: Value?]?; var current: Who?; var out: String }
        struct System: Decodable { var preferred: [String]; var lang: String }
        struct Resolve: Decodable { var choice: String?; var existing: Bool; var preferred: [String]; var lang: String; var store: String }
        var text: [Text]
        var system: [System]
        var resolve: [Resolve]
    }
    guard let data = try? Data(contentsOf: root.appendingPathComponent("web/tests/vectors/i18n.json")),
          let v = try? JSONDecoder().decode(Vectors.self, from: data),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let dictionary = object["dictionary"].flatMap({ try? JSONSerialization.data(withJSONObject: $0) }) else {
        check(false, "i18n vectors: web/tests/vectors/i18n.json readable")
        return
    }
    defer { L10n.language = "zh"; L10n.dictionary = [:]; L10n.currentTA = nil }
    L10n.dictionary = L10n.decode(dictionary)
    check(L10n.dictionary["空"] == nil && L10n.dictionary["发送"] != nil, "i18n: a null entry is left out, the rest stays")
    for c in v.text {
        L10n.language = c.lang
        let who = c.current?.ta
        L10n.currentTA = { who }
        let got = L(c.key, (c.params ?? [:]).mapValues { $0?.any ?? Optional<Int>.none as Any })
        check(got == c.out, "i18n vectors: \(c.lang) \(c.key) → \(got)")
    }
    L10n.language = "en"
    L10n.currentTA = nil
    let more = "还有 {n} 条"
    check(L(more, ["n": Int64(1)]) == "1 more message" && L(more, ["n": UInt8(1)]) == "1 more message", "i18n: other integer types are counted")
    check(L(more, ["n": Int?.some(1) as Any]) == "1 more message" && L(more, ["n": Int64(2)]) == "2 more messages", "i18n: an optional is unwrapped")
    check(L(more, ["n": Int?.none as Any]) == " more messages", "i18n: nil is empty")
    check(L("去看 TA", ["ta": String?.some("Mei") as Any]) == "Go see Mei", "i18n: an optional name")
    for c in v.system { check(L10n.systemLanguage(c.preferred) == c.lang, "i18n vectors: system \(c.preferred)") }
    for c in v.resolve {
        let r = L10n.resolve(choice: c.choice, preferred: c.preferred, existing: c.existing)
        check(r.language == c.lang && r.choice == c.store, "i18n vectors: resolve \(c.choice ?? "nil") \(c.existing) \(c.preferred)")
    }

    // Launch: a new install follows the system, one that ran before stays Chinese, and a stored choice wins.
    let suite = "lulupet.test-l10n-\(UUID().uuidString)"
    let d = UserDefaults(suiteName: suite)!
    defer { d.removePersistentDomain(forName: suite) }
    let resources = root.appendingPathComponent("Resources")
    func boot(_ preferred: String) -> String {
        L10n.boot(defaults: d, arguments: [], resources: resources, preferred: [preferred])
        return L10n.language
    }
    check(L10n.englishReleased, "i18n: English is released")
    check(boot("en-US") == "en" && d.string(forKey: L10n.choiceKey) == "system", "i18n: a new install follows the system")
    check(boot("zh-Hans-CN") == "zh", "i18n: and keeps following it")
    for key in ["config", "whatsNewSeen"] {
        d.removeObject(forKey: L10n.choiceKey)
        d.set("0.37.0", forKey: key)
        check(boot("en-US") == "zh" && d.string(forKey: L10n.choiceKey) == "zh", "i18n: an existing install stays Chinese (\(key))")
        d.removeObject(forKey: key)
    }
    d.set("en", forKey: L10n.choiceKey)
    check(boot("zh-Hans-CN") == "en", "i18n: a stored choice wins")

    // The shipped dictionary and the converted feedback form
    L10n.boot(defaults: d, arguments: ["--ui-language", "en"], resources: resources)
    check(FeedbackCategory.idea.label == "💡 Idea", "i18n: feedback category in English")
    check(Feedback.message(.contactTooLong) == "Contact: 100 characters max", "i18n: plural from the shipped dictionary")
    check(FeedbackThreads.replyNotice == "The author replied to your feedback 💬", "i18n: reply notice in English")
    check(Feedback.sentAlongLine(version: "0.29.0").hasPrefix("Also sent: platform and version (Mac 0.29.0),"), "i18n: privacy line in English")
    check(Feedback.payload(FeedbackDraft(text: "x"), version: "1.0.0")?.lang == "en", "i18n: feedback carries the language")
    // 「搜表情」 finds the English names and search words (the Mac twin of englishTier in web/js/core/stickers.js)
    let hug = StickerSearch.Entry(id: "hug", label: "抱抱", group: "love", pinyin: "bao bao")
    let flowers = StickerSearch.Entry(id: "flower", label: "送你花", group: "love", pinyin: "song ni hua")
    check(StickerSearch.filter(query: "Hug", stickers: [flowers, hug]) == ["hug"], "i18n: sticker search by English name")
    check(StickerSearch.filter(query: "rose", stickers: [flowers, hug]) == ["flower"], "i18n: sticker search by English search word")
    check(StickerSearch.filter(query: "bb", stickers: [flowers, hug]) == ["hug"], "i18n: pinyin still works in English")
    checkEnglishDisplayOnly(resources: resources)
    L10n.boot(defaults: d, arguments: ["--ui-language", "zh"], resources: resources)
    check(UpgradePing.shown(UpgradePing.message(from: .lulu, version: "0.38.0")!) == UpgradePing.text(version: "0.38.0"), "i18n: a ping in Chinese is shown as sent")
    check(StickerSearch.filter(query: "hug", stickers: [flowers, hug]).isEmpty, "i18n: no English search in Chinese")
    check(FeedbackCategory.idea.label == "💡 想要的功能" && Feedback.payload(FeedbackDraft(text: "x"), version: "1.0.0")?.lang == "zh", "i18n: Chinese again")
}

/// English mode translates what is shown; what is sent, stored or matched stays Chinese.
private func checkEnglishDisplayOnly(resources: URL) {
    // stickers: the catalog label goes on the wire and picks the couple clip
    let catalog = StickerCatalog(root: resources.appendingPathComponent("Stickers"))
    check(catalog.label(for: "hug") == "抱抱" && L("抱抱") == "Hug", "i18n: the sticker label stays Chinese, its display is English")
    check(Message.sticker("hug", from: .lulu, label: catalog.label(for: "hug")).stickerFallbackLabel == "抱抱", "i18n: the wire label is Chinese in English mode")
    check(Visits.coupleMove(for: .sticker, label: catalog.label(for: "hug")) == .hug, "i18n: the couple clip is the same in English mode")
    let away = AwaySummary.build([Message.sticker("hug", from: .lulu)], me: nil, stickerLabel: catalog.label(for:))
    check(away?.lines.first?.hasSuffix(" Hug") == true && away?.sincerityLines.first?.hasSuffix(" Hug ×1") == true, "i18n: away lines name the sticker in English")
    // outfit menu
    let rows = OutfitChoice.list(outfits: ["a"], labels: ["a": "圣诞树"], seasons: ["a": "12-01..12-31"], current: nil, pinned: nil, on: Date())
    check(rows.first?.title == L("圣诞树") + " (seasonal)" && OutfitChoice.trialMenuTitle == "Trial outfits", "i18n: outfit menu in English")
    // reply quote and group nickname
    check(QuickReply.remindQuote(.water) == "💧 喝水提醒" && QuickReply.remindQuote(.stand) == "🧍 站立提醒", "i18n: a reminder's quote is sent in Chinese")
    check(QuickReply.shownQuote("💧 喝水提醒") == "💧 Water reminder" && QuickReply.shownQuote("在吗") == "在吗", "i18n: only a reminder's quote is translated")
    check(GroupProfile.cleanNick(" ") == "我", "i18n: the default group nickname is the same in English mode")
    // 叫 TA 升级
    let ping = UpgradePing.message(from: .lulu, version: "0.38.0")!
    check(ping.text == "我升级到 v0.38.0 啦，你也更新一下吧～", "i18n: the ping is sent in Chinese")
    check(UpgradePing.shown(ping) == "I updated to v0.38.0. You should update too~", "i18n: the ping is shown in English")
    let other = UpgradePing.message(from: .lulu, version: "0.38.0", words: "快更新")!
    check(UpgradePing.shown(other) == "快更新" && UpgradePing.shown(.text("hi", from: .lulu)) == "hi", "i18n: other words are shown as sent")
    // weather card and your own reminders
    check(WeatherCondition.partlyCloudy.label == "Partly cloudy" && WeatherText.unavailable == "No weather", "i18n: weather names in English")
    check(LocalTime.format(timezone: "Asia/Shanghai", now: Date(timeIntervalSince1970: 1_798_442_400)).hasSuffix(" PM"), "i18n: the card's time says AM / PM")
    check(WeatherRefresh.ageLabel(fetchedAt: 0, now: 3600) == "60 min ago" || WeatherRefresh.ageLabel(fetchedAt: 0, now: 3600) == "1 hr ago", "i18n: weather age in English")
    check(ToolsCopy.menuTitle(.water, interval: 3600) == "Water reminder 💧 (every 60 min of use)", "i18n: the 🍊 menu's reminder line")
    check(EyeDrops.bubbleCopy(slot: "2026-12-28/1000", index: 2, total: 4).line == "Time for eye drops (10:00 · #2 today)", "i18n: eye drop bubble in English")
    // 停用旧版本
    let day = Date(timeIntervalSince1970: 1_798_473_600)
    var notice = CutoffNotice(minVersion: "0.26.0", cutoff: "2026-12-29", enforced: false)!
    check(notice.partnerWarning(app: "0.25.0", now: day - 1)?.line == "Your partner's LuluPet is out of date. It stops connecting on 12/29. Ask them to update", "i18n: cutoff line, one pair")
    check(notice.oldSeenWarning(seenAt: 1_798_473_600_000, now: day, who: "Mei")?.line == "Mei's LuluPet may be out of date. It could stop connecting any time. Ask them to update", "i18n: cutoff line, a named pair")
    check(notice.oldPartnerText(.soon).hasPrefix("你的噜噜太旧啦，12 月 29 日起连不上～"), "i18n: the words for an old partner stay Chinese")
    notice.enforced = true
    check(notice.partnerWarning(app: "0.25.0", now: day)?.line == "Your partner's LuluPet is too old and no longer works. Messages arrive after they update", "i18n: cutoff line, stopped")
}
