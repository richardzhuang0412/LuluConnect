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

    // Launch: Chinese until released, whatever the system says; the developer flag turns the rules on.
    let suite = "lulupet.test-l10n-\(UUID().uuidString)"
    let d = UserDefaults(suiteName: suite)!
    defer { d.removePersistentDomain(forName: suite) }
    let resources = root.appendingPathComponent("Resources")
    L10n.boot(defaults: d, arguments: [], resources: resources, preferred: ["en-US"])
    check(L10n.language == "zh" && d.string(forKey: L10n.choiceKey) == nil, "i18n: hidden → Chinese, nothing stored")
    d.set(true, forKey: L10n.devFlagKey)
    d.set("0.37.0", forKey: "whatsNewSeen")
    L10n.boot(defaults: d, arguments: [], resources: resources, preferred: ["en-US"])
    check(L10n.language == "zh" && d.string(forKey: L10n.choiceKey) == "zh", "i18n: an existing install stays Chinese")
    d.removeObject(forKey: "whatsNewSeen")
    d.removeObject(forKey: L10n.choiceKey)
    L10n.boot(defaults: d, arguments: [], resources: resources, preferred: ["en-US"])
    check(L10n.language == "en", "i18n: a new install follows the system")

    // The shipped dictionary and the converted feedback form
    L10n.boot(defaults: d, arguments: ["--ui-language", "en"], resources: resources)
    check(FeedbackCategory.idea.label == "💡 Idea", "i18n: feedback category in English")
    check(Feedback.message(.contactTooLong) == "Contact: 100 characters max", "i18n: plural from the shipped dictionary")
    check(FeedbackThreads.replyNotice == "The author replied to your feedback 💬", "i18n: reply notice in English")
    check(Feedback.sentAlongLine(version: "0.29.0").hasPrefix("Also sent: platform and version (Mac 0.29.0),"), "i18n: privacy line in English")
    check(Feedback.payload(FeedbackDraft(text: "x"), version: "1.0.0")?.lang == "en", "i18n: feedback carries the language")
    L10n.boot(defaults: d, arguments: ["--ui-language", "zh"], resources: resources)
    check(FeedbackCategory.idea.label == "💡 想要的功能" && Feedback.payload(FeedbackDraft(text: "x"), version: "1.0.0")?.lang == "zh", "i18n: Chinese again")
}
