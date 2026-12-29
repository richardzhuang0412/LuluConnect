import Foundation

/// Native text (docs/i18n.md): the page's language setting decides, not only the system's (lang.js →
/// luluDesktop.setPrefs → WebHost "setLang"), and the widget reads it from the App Group. Text lives in
/// lulu-zh.strings / lulu-en.strings by id — plain files, not .lproj, so the system language never picks one by itself.
enum LuluL10n {
    /// Same as ENGLISH_RELEASED in web/js/core/i18n.js (web/tests/i18n-native.test.mjs checks).
    static let englishReleased = true

    /// "en" only when released, or while the page runs with the developer flag.
    static func effective(_ lang: String?, dev: Bool, released: Bool = englishReleased) -> String {
        lang == "en" && (released || dev) ? "en" : "zh"
    }

    private static var defaults: UserDefaults { UserDefaults(suiteName: LuluShared.appGroup) ?? .standard }
    static var dev: Bool { defaults.bool(forKey: "uiLangDev") }
    static var lang: String { effective(defaults.string(forKey: "uiLang"), dev: dev) }

    /// Stores what the page reported; true when the language in use changed.
    static func set(_ lang: String, dev: Bool) -> Bool {
        let before = self.lang
        defaults.set(effective(lang, dev: dev), forKey: "uiLang")
        defaults.set(dev, forKey: "uiLangDev")
        return before != self.lang
    }

    private static func table(_ name: String) -> [String: String] {
        guard let url = Bundle.main.url(forResource: name, withExtension: "strings") else { return [:] }
        return NSDictionary(contentsOf: url) as? [String: String] ?? [:]
    }
    private static let zh = table("lulu-zh")
    private static let en = table("lulu-en")

    static func text(_ id: String, _ args: CVarArg...) -> String {
        let format = (lang == "en" ? en[id] : nil) ?? zh[id] ?? id
        return args.isEmpty ? format : String(format: format, arguments: args)
    }
}
