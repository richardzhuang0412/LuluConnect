import AppIntents
import WidgetKit

/// The widget's buttons (iOS 17 interactive widgets). The widget can't run the page (the pair's keys and connection
/// live there), so a press is queued in the App Group and the app sends it the next time it runs
/// (ios-early.js `sendQueued` → the page's own 发爱心 / 叫 TA 喝水). ios/README.md「小组件」 says why it is not sent
/// from here directly.
/// Titles and descriptions: App Intents reads them at build time and the system shows them, so they follow the phone's
/// language (*.lproj/Localizable.strings, the Chinese is the key), not the language chosen in the app.
struct SendHeartIntent: AppIntent {
    static let title: LocalizedStringResource = "发爱心"   // i18n-ignore: key of Localizable.strings
    static let description = IntentDescription("给 TA 发一颗爱心（下次打开噜噜桌宠时发出）")   // i18n-ignore: key of Localizable.strings
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        _ = ActionQueue.add("heart")
        return .result()
    }
}

struct RemindWaterIntent: AppIntent {
    static let title: LocalizedStringResource = "叫 TA 喝水"   // i18n-ignore: key of Localizable.strings
    static let description = IntentDescription("提醒 TA 喝水（下次打开噜噜桌宠时发出）")   // i18n-ignore: key of Localizable.strings
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        _ = ActionQueue.add("water")
        return .result()
    }
}
