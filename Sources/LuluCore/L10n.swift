import Foundation

/// UI language (docs/i18n.md). The Chinese source text is the key: `L("还有 {n} 条", ["n": n])`. Chinese needs no
/// dictionary, and a key without a translation shows the Chinese. Same rules as web/js/core/i18n.js (shared vectors:
/// web/tests/vectors/i18n.json). Set once at launch (`L10n.boot`), before any UI is built: copy lives in computed
/// properties, never in `static let`; changing the language asks for a relaunch.
public enum L10n {
    /// Stays false until every screen of phase 1 is translated: until then the language is always Chinese unless the
    /// developer flag is set (`defaults write … devI18n -bool YES`, or `--ui-language en`). Web: ENGLISH_RELEASED.
    public static let englishReleased = true
    public static let choiceKey = "uiLanguage"     // "system" | "zh" | "en", per device
    public static let devFlagKey = "devI18n"

    public enum Entry: Decodable, Equatable, Sendable {
        case text(String)
        case plural(one: String?, other: String, by: String?)

        private enum CodingKeys: String, CodingKey { case one, other, by }

        public init(from decoder: Decoder) throws {
            if let s = try? decoder.singleValueContainer().decode(String.self) { self = .text(s); return }
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self = .plural(one: try c.decodeIfPresent(String.self, forKey: .one), other: try c.decode(String.self, forKey: .other),
                           by: try c.decodeIfPresent(String.self, forKey: .by))
        }
    }

    /// Who {ta} is in an English text: the pair's own name, else "your partner" / "your friend".
    public struct TA: Equatable, Sendable {
        public var name: String?
        public var friend: Bool
        public init(name: String? = nil, friend: Bool = false) { self.name = name; self.friend = friend }
    }

    /// The current pair (nil = no pair), for calls that pass no `"ta"`. Asked on the main thread only.
    public nonisolated(unsafe) static var currentTA: (@MainActor () -> TA?)?

    public nonisolated(unsafe) static var language = "zh"
    /// Where `boot` read the choice from: the 设置 language picker writes there (this profile's defaults).
    public nonisolated(unsafe) static var store: UserDefaults?
    /// The picker exists once English is released, or with the developer flag (web: the same rule).
    public static var pickerShown: Bool { englishReleased || store?.bool(forKey: devFlagKey) == true }
    public nonisolated(unsafe) static var dictionary: [String: Entry] = [:]

    /// The device's language from its preference list: Chinese of any kind, else English (nothing known: Chinese).
    public static func systemLanguage(_ preferred: [String]) -> String {
        guard let first = preferred.first?.lowercased(), !first.isEmpty else { return "zh" }
        return first == "zh" || first.hasPrefix("zh-") || first.hasPrefix("zh_") ? "zh" : "en"
    }

    /// `choice` = what is stored (nil = nothing yet), `existing` = this device ran LuluPet before: it stays Chinese
    /// until switched; a new install follows the system. → the language to run in and the choice to store.
    public static func resolve(choice: String?, preferred: [String], existing: Bool) -> (language: String, choice: String) {
        let c = choice.flatMap { ["system", "zh", "en"].contains($0) ? $0 : nil } ?? (existing ? "zh" : "system")
        return (c == "system" ? systemLanguage(preferred) : c, c)
    }

    /// A null or malformed entry is left out (that one string shows the Chinese), never the whole dictionary.
    public static func decode(_ data: Data) -> [String: Entry] {
        struct Lossy: Decodable {
            let entry: Entry?
            init(from decoder: Decoder) throws { entry = try? Entry(from: decoder) }
        }
        return (try? JSONDecoder().decode([String: Lossy].self, from: data))?.compactMapValues(\.entry) ?? [:]
    }

    public static func load(dictionaryAt url: URL) -> [String: Entry] {
        (try? Data(contentsOf: url)).map(decode) ?? [:]
    }

    /// At launch, before any UI: picks the language (Chinese while unreleased and no developer flag) and loads
    /// `<resources>/i18n/en.json` when it is needed.
    public static func boot(defaults: UserDefaults, arguments: [String], resources: URL = resourcesRoot(),
                            preferred: [String] = Locale.preferredLanguages) {
        store = defaults
        var lang = "zh"
        if let i = arguments.firstIndex(of: "--ui-language"), i + 1 < arguments.count {
            lang = arguments[i + 1] == "en" ? "en" : "zh"   // testing: nothing stored
        } else if englishReleased || defaults.bool(forKey: devFlagKey) {
            let existing = defaults.object(forKey: "config") != nil || defaults.object(forKey: "whatsNewSeen") != nil
            let stored = defaults.string(forKey: choiceKey)
            let r = resolve(choice: stored, preferred: preferred, existing: existing)
            if stored != r.choice { defaults.set(r.choice, forKey: choiceKey) }
            lang = r.language
        }
        language = lang
        dictionary = lang == "zh" ? [:] : load(dictionaryAt: resources.appendingPathComponent("i18n/en.json"))
    }

    static func string(_ key: String, _ params: [String: Any]) -> String {
        var text: String?
        if language != "zh", let entry = dictionary[key] {
            switch entry {
            case .text(let s): text = s
            case .plural(let one, let other, let by): text = isOne(params[by ?? "n"]) ? (one ?? other) : other
            }
        }
        return fill(text ?? source(key), params, translated: text != nil)
    }

    /// "更新@@button" → "更新".
    private static func source(_ key: String) -> String {
        guard let r = key.range(of: "@@", options: .backwards), r.lowerBound != key.startIndex else { return key }
        return String(key[..<r.lowerBound])
    }

    /// `{name}` → params["name"], in one pass; unknown placeholders stay, a nil value is empty. `translated`: the TA
    /// tokens {ta} {Ta} {ta's} {Ta's} are filled from params["ta"], else from the current pair.
    static func fill(_ text: String, _ params: [String: Any], translated: Bool) -> String {
        guard text.contains("{") else { return text }
        var out = "", rest = Substring(text)
        while let open = rest.firstIndex(of: "{") {
            out += rest[..<open]
            let after = rest[rest.index(after: open)...]
            var end = after.prefix { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }.endIndex
            var name = String(after[after.startIndex..<end])
            if (name == "ta" || name == "Ta"), after[end...].hasPrefix("'s") {
                end = after.index(end, offsetBy: 2)
                name += "'s"
            }
            var value: String?
            if let first = name.first, !first.isNumber, end < after.endIndex, after[end] == "}" {
                if translated, ["ta", "Ta", "ta's", "Ta's"].contains(name) {
                    value = taText(name, params["ta"].map { unwrap($0) } ?? current())
                } else if let v = params[name] {
                    value = unwrap(v).map(describe) ?? ""
                }
            }
            if let value {
                out += value
                rest = after[after.index(after: end)...]
            } else {
                out += "{"
                rest = after
            }
        }
        return out + rest
    }

    private static func current() -> Any? {
        guard Thread.isMainThread else { return nil }
        return MainActor.assumeIsolated { currentTA?() }
    }

    private static func taText(_ token: String, _ who: Any?) -> String {
        let ta = (who as? TA) ?? TA(name: who as? String)
        var s = ta.friend ? "your friend" : "your partner"
        if let name = ta.name, !name.isEmpty { s = name }
        else if token.hasPrefix("T") { s = "Y" + s.dropFirst() }
        return token.hasSuffix("'s") ? s + "'s" : s
    }

    /// An optional inside `Any` → its value, or nil.
    private static func unwrap(_ v: Any) -> Any? {
        if v is NSNull { return nil }
        let m = Mirror(reflecting: v)
        guard m.displayStyle == .optional else { return v }
        return m.children.first.flatMap { unwrap($0.value) }
    }

    /// Any integer or floating point type (Int64, Double?, …) equal to 1.
    private static func isOne(_ v: Any?) -> Bool {
        guard let v, let x = unwrap(v) else { return false }
        if let i = x as? any BinaryInteger { return Int(truncatingIfNeeded: i) == 1 }
        if let f = x as? any BinaryFloatingPoint { return Double(f) == 1 }
        return false
    }

    /// Numbers read as in JavaScript: 2.0 → "2".
    private static func describe(_ v: Any) -> String {
        if let d = v as? Double, d == d.rounded(), abs(d) < 1e15 { return String(Int(d)) }
        return "\(v)"
    }
}

/// The text for `key` in the current language; `{name}` from `params`. A plural entry is picked by `params["n"]`.
public func L(_ key: String, _ params: [String: Any] = [:]) -> String { L10n.string(key, params) }

/// Marks a key for a constant table that is translated where it is shown: `LK("小")` … `L(x.label)`.
public func LK(_ key: String) -> String { key }
