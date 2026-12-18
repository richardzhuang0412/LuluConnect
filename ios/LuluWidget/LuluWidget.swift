import AppIntents
import SwiftUI
import UIKit
import WidgetKit

/// Home-screen widget (small + medium): TA's pet (and mine) in the current outfits, TA's state / mood / weather, the
/// latest message line, and two buttons — 发爱心 / 叫 TA 喝水 (LuluIntents.swift). Everything comes from what the app
/// last wrote to the App Group (WidgetFeed.swift); the widget itself never goes online.
@main
struct LuluWidgetBundle: WidgetBundle {
    var body: some Widget { LuluPetWidget() }
}

struct LuluPetWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: LuluShared.widgetKind, provider: Provider()) { entry in
            LuluWidgetView(entry: entry)
                .containerBackground(Palette.paper, for: .widget)
        }
        .configurationDisplayName("噜噜桌宠")
        .description("看看 TA 的噜噜在干嘛，顺手发颗爱心、叫 TA 喝水。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct Entry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
    var mePet: UIImage?
    var taPet: UIImage?
    var queued: [QueuedAction]

    static let sample = Entry(date: Date(), snapshot: WidgetSnapshot(
        v: 1, at: Date().timeIntervalSince1970 * 1000, solo: false, me: .init(character: "lulu", outfit: nil),
        ta: .init(character: "lumei", outfit: nil, name: "噜妹", online: true, dot: "🟢", status: "在线", place: "上海", weather: "☀️ 23°"),
        last: .init(mine: false, line: "今天也要好好吃饭哦", at: Date().timeIntervalSince1970 * 1000)), mePet: nil, taPet: nil, queued: [])

    static func current() -> Entry {
        let load = { (slot: String) in LuluShared.petImageURL(slot).flatMap { UIImage(contentsOfFile: $0.path) } }
        return Entry(date: Date(), snapshot: WidgetSnapshot.load(), mePet: load("me"), taPet: load("ta"), queued: ActionQueue.peek())
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { .sample }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        let e = Entry.current()
        completion(context.isPreview && e.snapshot == nil ? .sample : e)
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        // the app reloads us when something changes; the half-hourly refresh only ages the 「x 分钟前」 lines
        completion(Timeline(entries: [Entry.current()], policy: .after(Date().addingTimeInterval(30 * 60))))
    }
}

enum Palette {
    static let paper = Color(red: 0xfb / 255, green: 0xee / 255, blue: 0xe0 / 255)
    static let card = Color(red: 1, green: 0xfd / 255, blue: 0xfa / 255)
    static let accent = Color(red: 0xe8 / 255, green: 0x8a / 255, blue: 0x4a / 255)
    static let accentDeep = Color(red: 0xc8 / 255, green: 0x6a / 255, blue: 0x2c / 255)
    static let ink = Color(red: 0x4a / 255, green: 0x35 / 255, blue: 0x28 / 255)
    static let ink2 = Color(red: 0x8a / 255, green: 0x72 / 255, blue: 0x62 / 255)
}

struct LuluWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        if let snap = entry.snapshot {
            if snap.solo || snap.ta == nil { solo(snap) }
            else if family == .systemSmall { small(snap, snap.ta!) }
            else { medium(snap, snap.ta!) }
        } else {
            VStack(spacing: 6) {
                Text("🍊").font(.system(size: 34))
                Text("打开「噜噜桌宠」").font(.system(size: 13, weight: .bold)).foregroundStyle(Palette.ink)
                Text("配好对以后，这里能看到 TA 的噜噜").font(.system(size: 11)).foregroundStyle(Palette.ink2).multilineTextAlignment(.center)
            }
        }
    }

    // MARK: pieces

    private func pet(_ image: UIImage?, _ character: String) -> some View {
        Group {
            if let image { Image(uiImage: image).resizable().interpolation(.high).scaledToFit() }
            else { Text(character == "lumei" ? "🎀" : "🍊").font(.system(size: 40)) }
        }
    }

    private func status(_ ta: WidgetSnapshot.Partner) -> some View {
        HStack(spacing: 3) {
            Text(ta.name).font(.system(size: 13, weight: .heavy)).foregroundStyle(Palette.ink)
            Text("\(ta.dot) \(ta.status)").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.ink2).lineLimit(1)
        }
    }

    /// 「⏳ 爱心等你打开 App 发出」 while widget presses wait for the app.
    private var queuedLine: String? {
        guard !entry.queued.isEmpty else { return nil }
        let names = Set(entry.queued.map(\.kind)).sorted().map { $0 == "heart" ? "爱心" : "喝水提醒" }.joined(separator: "、")
        return "⏳ \(names)：打开 App 就发出"
    }

    private func buttons(compact: Bool) -> some View {
        HStack(spacing: 6) {
            Button(intent: SendHeartIntent()) {
                label("❤️", compact ? nil : "发爱心")
            }
            Button(intent: RemindWaterIntent()) {
                label("💧", compact ? nil : "叫 TA 喝水")
            }
        }
        .buttonStyle(.plain)
    }

    private func label(_ icon: String, _ text: String?) -> some View {
        HStack(spacing: 3) {
            Text(icon).font(.system(size: 13))
            if let text {
                Text(text).font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.accentDeep).lineLimit(1).minimumScaleFactor(0.75)
            }
        }
        .padding(.horizontal, text == nil ? 0 : 6)
        .frame(maxWidth: .infinity, minHeight: 28)
        .background(Capsule().fill(Palette.card))
        .overlay(Capsule().stroke(Palette.accent.opacity(0.45), lineWidth: 1))
    }

    private func lastLine(_ snap: WidgetSnapshot, _ ta: WidgetSnapshot.Partner) -> some View {
        Group {
            if let q = queuedLine {
                Text(q).foregroundStyle(Palette.accentDeep)
            } else if let last = snap.last {
                Text("\(last.mine ? "我" : ta.name)：\(last.line)").foregroundStyle(Palette.ink)
            } else {
                Text("还没有消息").foregroundStyle(Palette.ink2)
            }
        }
        .font(.system(size: 12, weight: .medium))
        .lineLimit(2)
    }

    // MARK: families

    private func small(_ snap: WidgetSnapshot, _ ta: WidgetSnapshot.Partner) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            status(ta)
            ZStack(alignment: .bottomTrailing) {
                pet(entry.taPet, ta.character).frame(maxWidth: .infinity)
                if let w = ta.weather { Text(w).font(.system(size: 10, weight: .semibold)).foregroundStyle(Palette.ink2) }
            }
            .frame(maxHeight: .infinity)
            if let q = queuedLine { Text(q).font(.system(size: 9, weight: .semibold)).foregroundStyle(Palette.accentDeep).lineLimit(1) }
            buttons(compact: true)
        }
    }

    private func medium(_ snap: WidgetSnapshot, _ ta: WidgetSnapshot.Partner) -> some View {
        HStack(spacing: 10) {
            HStack(alignment: .bottom, spacing: -14) {
                pet(entry.mePet, snap.me.character).frame(width: 58)
                pet(entry.taPet, ta.character).frame(width: 64)
            }
            .frame(width: 112)
            VStack(alignment: .leading, spacing: 5) {
                status(ta)
                if ta.place != nil || ta.weather != nil {
                    Text([ta.place, ta.weather].compactMap { $0 }.joined(separator: " "))
                        .font(.system(size: 11)).foregroundStyle(Palette.ink2).lineLimit(1)
                }
                lastLine(snap, ta)
                Spacer(minLength: 0)
                buttons(compact: false)
            }
        }
    }

    private func solo(_ snap: WidgetSnapshot) -> some View {
        VStack(spacing: 4) {
            pet(entry.mePet, snap.me.character).frame(maxHeight: .infinity)
            Text(snap.me.character == "lumei" ? "噜妹在家" : "噜噜在家").font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.ink)
        }
    }
}

#Preview(as: .systemMedium) {
    LuluPetWidget()
} timeline: {
    Entry.sample
}
