import Foundation

/// What the app and its widget extension share through the App Group container (ios/README.md「小组件」):
///   · `widget.json`  — the page's snapshot (web/js/ui/native-snapshot.js, version 1), written by the app while it runs
///   · `pet-me.png` / `pet-ta.png` — one still frame of each pet in its current outfit (the app cuts it from the bundled sprites)
///   · `actions.json` — 发爱心 / 叫 TA 喝水 pressed on the widget, waiting for the app (it sends them the next time it runs)
enum LuluShared {
    static let appGroup = "group.com.lulupet.ios"
    static let widgetKind = "LuluPetWidget"

    static var container: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
    }
    static var snapshotURL: URL? { container?.appendingPathComponent("widget.json") }
    static var actionsURL: URL? { container?.appendingPathComponent("actions.json") }
    static func petImageURL(_ slot: String) -> URL? { container?.appendingPathComponent("pet-\(slot).png") }
}

/// web/js/ui/native-snapshot.js `widgetSnapshot` (v 1). Unknown / missing fields decode as nil.
struct WidgetSnapshot: Codable, Equatable {
    struct Look: Codable, Equatable {
        var character: String
        var outfit: String?
    }
    struct Partner: Codable, Equatable {
        var character: String
        var outfit: String?
        var name: String
        var online: Bool
        var dot: String
        var status: String
        var place: String?
        var weather: String?
    }
    struct Line: Codable, Equatable {
        var mine: Bool
        var line: String
        var at: Double
    }
    var v: Int
    var at: Double
    var solo: Bool
    var me: Look
    var ta: Partner?
    var last: Line?

    static func load() -> WidgetSnapshot? {
        guard let url = LuluShared.snapshotURL, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }
}

/// A widget button press the app has not sent yet. `kind`: "heart" (发爱心) or "water" (叫 TA 喝水) — the page's
/// `window.__luluAct(kind)` names (web/js/app.js `act`).
struct QueuedAction: Codable, Equatable {
    var id: String
    var kind: String
    var at: Double

    static let kinds: Set<String> = ["heart", "water"]
    /// Older than this when the app finally runs: dropped (a 「喝水」 from yesterday is no news).
    static let maxAge: TimeInterval = 6 * 3600
}

/// actions.json, read and written under a file coordinator (the app and the widget's intent may touch it at once).
enum ActionQueue {
    static let maxQueued = 10

    static func add(_ kind: String, now: Date = Date()) -> Bool {
        guard QueuedAction.kinds.contains(kind) else { return false }
        var ok = false
        update { list in
            list.append(QueuedAction(id: UUID().uuidString, kind: kind, at: now.timeIntervalSince1970 * 1000))
            if list.count > maxQueued { list.removeFirst(list.count - maxQueued) }
            ok = true
        }
        return ok
    }

    /// Everything still fresh, oldest first; the file is emptied.
    static func takeAll(now: Date = Date()) -> [QueuedAction] {
        var taken: [QueuedAction] = []
        update { list in
            taken = list.filter { now.timeIntervalSince1970 * 1000 - $0.at <= QueuedAction.maxAge * 1000 && QueuedAction.kinds.contains($0.kind) }
            list = []
        }
        return taken
    }

    static func peek() -> [QueuedAction] {
        guard let url = LuluShared.actionsURL, let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([QueuedAction].self, from: data)) ?? []
    }

    private static func update(_ body: (inout [QueuedAction]) -> Void) {
        guard let url = LuluShared.actionsURL else { return }
        var error: NSError?
        NSFileCoordinator().coordinate(writingItemAt: url, options: [], error: &error) { url in
            var list = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode([QueuedAction].self, from: $0) } ?? []
            body(&list)
            if let data = try? JSONEncoder().encode(list) { try? data.write(to: url, options: .atomic) }
        }
    }
}
