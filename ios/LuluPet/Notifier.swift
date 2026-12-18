import Foundation
import UserNotifications

/// The page's system notifications (web/js/ui/notify.js → luluDesktop.notify, same fields as Windows' preload.js) as
/// iOS local notifications. Buttons (马上 / 等会儿, 喝了 / 等会儿, 滴了 …) are notification actions; a tap, a button or a
/// swipe-away goes back to the page as {action, route} (notify.js `onAction`). The page only notifies while it is
/// hidden, i.e. in the seconds after the app went to the background (WebHost.phaseChanged) — see ios/README.md.
final class Notifier: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let shared = Notifier()

    private let center = UNUserNotificationCenter.current()
    private let queue = DispatchQueue(label: "lulu.notifier")
    private var categories: Set<String> = []

    /// "granted" / "denied" / "default" (the page's Notification.permission words), on the main queue.
    func permission(_ done: @escaping @MainActor (String) -> Void) {
        center.getNotificationSettings { settings in
            let p: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: p = "granted"
            case .denied: p = "denied"
            default: p = "default"
            }
            DispatchQueue.main.async { MainActor.assumeIsolated { done(p) } }
        }
    }

    func request(_ done: @escaping @MainActor (String) -> Void) {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in self.permission(done) }
    }

    func post(_ note: [String: Any]) {
        let title = (note["title"] as? String) ?? ""
        let body = (note["body"] as? String) ?? ""
        guard !(title.isEmpty && body.isEmpty) else { return }
        let actions = ((note["actions"] as? [[String: Any]]) ?? []).prefix(2).compactMap { a -> (String, String)? in
            guard let id = a["id"] as? String, let t = a["title"] as? String, !id.isEmpty, !t.isEmpty else { return nil }
            return (id, t)
        }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = (note["silent"] as? Bool) == true ? nil : .default
        content.threadIdentifier = "lulu"
        content.userInfo = ["route": (note["route"] as? String) ?? ""]
        let tag = (note["tag"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString
        queue.async {
            let category = self.category(for: actions)
            content.categoryIdentifier = category
            self.center.add(UNNotificationRequest(identifier: tag, content: content, trigger: nil)) { error in
                WebHost.debugLog("notification \(tag) [\(category)]: \(error.map { "\($0)" } ?? "ok")")
            }
        }
    }

    func close(tag: String) {
        guard !tag.isEmpty else { return }
        center.removeDeliveredNotifications(withIdentifiers: [tag])
        center.removePendingNotificationRequests(withIdentifiers: [tag])
    }

    /// One category per set of buttons (the titles differ: 喝了 / 好的 / 滴了), registered the first time it is needed.
    private func category(for actions: [(String, String)]) -> String {
        let id = "lulu." + (actions.isEmpty ? "plain" : actions.map { "\($0.0)=\($0.1)" }.joined(separator: "|"))
        guard !categories.contains(id) else { return id }
        categories.insert(id)
        let buttons = actions.map { UNNotificationAction(identifier: $0.0, title: $0.1, options: []) }
        let new = UNNotificationCategory(identifier: id, actions: buttons, intentIdentifiers: [], options: [.customDismissAction])
        let sem = DispatchSemaphore(value: 0)
        center.getNotificationCategories { existing in
            self.center.setNotificationCategories(existing.filter { $0.identifier != id }.union([new]))
            sem.signal()
        }
        sem.wait()
        return id
    }

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let route = response.notification.request.content.userInfo["route"] as? String ?? ""
        let action: String
        switch response.actionIdentifier {
        case UNNotificationDefaultActionIdentifier: action = "open"
        case UNNotificationDismissActionIdentifier: action = "close"
        default: action = response.actionIdentifier
        }
        let event = ["action": action, "route": route]
        await MainActor.run { WebHost.shared.deliverNotificationEvent(event) }   // kept until the page is ready
    }
}
