import AppKit
import LuluCore
import SwiftUI

/// v0.26 the helper under a message that did not go out (`UnsentHelp.line`): text, and whether 「怎么建」 follows.
struct UnsentHelpLine: Equatable {
    var text: String
    var link: Bool
}

/// v0.4「记录」tab data: pages of HistoryStore, newest at the bottom.
final class HistoryModel: ObservableObject {
    /// v0.26: posted (object nil) when a message failed / was sent again: open records re-read `source.unsent`.
    static let unsentDidChange = Notification.Name("LuluPet.UnsentDidChange")

    static let pageSize = 200
    /// Hidden `--demo-history-day N`: after opening, scroll so the separator of N days ago is at the top.
    nonisolated(unsafe) static var demoScrollToDaysAgo: Int?

    let source: ComposeWindow.HistorySource
    let thumbnails: [String: NSImage]
    let labels: [String: String]
    let stickers: [ComposeWindow.StickerChoice]
    @Published private(set) var messages: [Message] = []
    @Published private(set) var hasMore = false
    @Published private(set) var loaded = false
    /// Row to keep in view after loading an older page.
    @Published var anchor: String?
    /// Incremented whenever live messages arrive so the chat view scrolls to the bottom.
    @Published private(set) var scrollBottomTick = 0
    /// v0.26: my messages that did not go out, and the helper (under the first of this session).
    @Published private(set) var unsent: Set<String> = []
    @Published private(set) var helper: (id: String, line: UnsentHelpLine)?
    private var changeObserver: NSObjectProtocol?
    private var unsentObserver: NSObjectProtocol?

    init(source: ComposeWindow.HistorySource, thumbnails: [String: NSImage], labels: [String: String], stickers: [ComposeWindow.StickerChoice] = []) {
        self.source = source
        self.thumbnails = thumbnails
        self.labels = labels
        self.stickers = stickers
        // The store posts itself as the object (one long-lived instance per profile), so matching by identity works.
        changeObserver = NotificationCenter.default.addObserver(forName: HistoryStore.didChangeNotification, object: source.store, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reloadLatest() }
        }
        unsentObserver = NotificationCenter.default.addObserver(forName: Self.unsentDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reloadUnsent() }
        }
        reloadUnsent()
    }

    deinit {
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
        if let unsentObserver { NotificationCenter.default.removeObserver(unsentObserver) }
    }

    func reloadUnsent() {
        let u = source.unsent()
        if u != unsent { unsent = u }
        let h = source.helper()
        if h?.id != helper?.id || h?.line != helper?.line { helper = h }
    }

    func loadIfNeeded() {
        guard !loaded else { return }
        let page = source.store.page(limit: Self.pageSize)
        messages = page.messages
        hasMore = page.hasMore
        loaded = true
        NSLog("[lulu] history tab: %ld of %ld messages loaded (more: %@)", page.messages.count, source.store.count, page.hasMore ? "yes" : "no")
    }

    /// Refreshes the visible list when new messages are written to `HistoryStore` while the chat tab is open.
    func reloadLatest() {
        guard loaded else { return }
        let limit = max(Self.pageSize, messages.count + 20)
        let page = source.store.page(limit: limit)
        let prevLastId = messages.last?.id
        messages = page.messages
        hasMore = page.hasMore
        if page.messages.last?.id != prevLastId {
            scrollBottomTick += 1
            NSLog("[lulu] history tab: live refresh, %ld shown, newest %@", page.messages.count, page.messages.last?.id ?? "-")
        }
    }

    func loadOlder() {
        guard hasMore, let first = messages.first else { return }
        let page = source.store.page(limit: Self.pageSize, before: first)
        anchor = first.id
        messages = page.messages + messages
        hasMore = page.hasMore
    }

    var rows: [HistoryTimeline.Row] { HistoryTimeline.rows(messages, dndSpans: source.dndSpans, complete: !hasMore) }
}

/// Multi-pair phase 3: which pair's 记录 the tab shows (reading another pair's never changes the current pair), and
/// the person switcher's rows.
@MainActor
final class HistoryViewModel: ObservableObject {
    /// The viewed pair's records (nil = none: solo, or no pair left).
    @Published private(set) var model: HistoryModel?
    /// The switcher's rows; [] when fewer than 2 pairs (no switcher).
    @Published private(set) var rows: [PairMenuRow]
    @Published private(set) var viewed: String?
    /// The viewed pair changed (a click on the bar, `showHistory`, or the viewed pair was removed).
    var onViewChanged: ((String?) -> Void)?
    private let partnerName: String
    private let make: (String?) -> HistoryModel?

    init(viewed: String?, rows: [PairMenuRow], partnerName: String, make: @escaping (String?) -> HistoryModel?) {
        self.viewed = viewed
        self.rows = HistorySwitcher.shows(pairCount: rows.count) ? rows : []
        self.partnerName = partnerName
        self.make = make
        model = make(viewed)
    }

    /// The viewed pair's row title, else the partner name the panel was built with (one pair: exactly today's).
    var viewedName: String { rows.first { $0.id == viewed }?.title ?? partnerName }

    /// A click on the bar.
    func select(_ id: String) {
        guard id != viewed, rows.contains(where: { $0.id == id }) else { return }
        show(id)
    }

    /// Live unread / online; a viewed pair that is gone falls back to the current one (`HistorySwitcher.after`).
    func setRows(_ all: [PairMenuRow], current: String?) {
        let shown = HistorySwitcher.shows(pairCount: all.count) ? all : []
        if shown != rows { rows = shown }
        let next = HistorySwitcher.after(viewed: viewed, current: current, ids: all.map(\.id))
        if next != viewed { show(next) }
    }

    private func show(_ id: String?) {
        viewed = id
        model = make(id)
        onViewChanged?(id)
    }
}

/// The 记录 person switcher (2+ pairs): one capsule per pair, 「name」 with an orange unread count; the viewed one filled.
struct HistorySwitcherBar: View {
    let rows: [PairMenuRow]
    let selected: String?
    let onSelect: (String) -> Void

    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)
    private static let badge = Color(red: 0.98, green: 0.45, blue: 0.12)

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(rows, id: \.id) { r in
                    let on = r.id == selected
                    Button { onSelect(r.id) } label: {
                        HStack(spacing: 4) {
                            Text(r.title)
                                .font(.system(size: 11, weight: .semibold, design: .rounded))
                                .lineLimit(1)
                                .fixedSize()
                                .foregroundStyle(on ? Color.white : Self.accent)
                            if r.unread > 0 {
                                Text("\(r.unread)")
                                    .font(.system(size: 9, weight: .bold, design: .rounded))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(Capsule().fill(Self.badge))
                                    .background(Capsule().fill(Color.white.opacity(on ? 0.9 : 0)).padding(-1))   // a white ring on the selected pill
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 3)
                        // The border is a filled capsule 1 pt larger behind the pill (as the tab pills' frame), not a stroke:
                        // a stroked Capsule was drawn with flat ends at its sides.
                        .background(Capsule().fill(on ? Self.accent : Color.white))
                        .background(Capsule().fill(Self.accent.opacity(on ? 0 : 0.35)).padding(-1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help(r.unread > 0 ? L("看和{name}的记录（{n} 条未读）", ["name": r.title, "n": r.unread]) : L("看和{name}的记录", ["name": r.title]))
                    .id(r.id)
                }
            }
            .padding(.horizontal, 1)
            .padding(.vertical, 1)
        }
        .onAppear { if let selected { proxy.scrollTo(selected) } }   // 4–5 pairs scroll: the pair shown is in view
        .onChange(of: selected) { _, id in if let id { proxy.scrollTo(id) } }
        }
    }
}

struct HistoryPane: View {
    @ObservedObject var model: HistoryModel
    let partnerName: String
    /// 2+ pairs: 「发给…」 above the chat field (who the chat bar sends to); nil = none (one pair, as today).
    var caption: String? = nil
    var onSendText: ((String) -> Void)? = nil
    var onSendSticker: ((String) -> Void)? = nil
    var onSendHeart: (() -> Void)? = nil
    /// The chat field takes the keyboard when the pane appears (another pair picked while typing in the old one).
    var focusChat = false
    /// The chat field gained / lost the keyboard.
    var onChatFocus: ((Bool) -> Void)? = nil

    @State private var draft = ""
    @State private var showStickers = false
    @FocusState private var inputFocused: Bool

    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)
    private static let listHeight: CGFloat = 310

    private var trimmedDraft: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let away = model.source.away { awayCard(away) }
            list
            if onSendText != nil { chatBar }
        }
        .onAppear {
            model.loadIfNeeded()
            if focusChat, onSendText != nil { inputFocused = true }
        }
        .onChange(of: inputFocused) { _, f in onChatFocus?(f) }
    }

    private var chatBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            if showStickers && !model.stickers.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(model.stickers.prefix(24)) { s in
                            Button {
                                onSendSticker?(s.id)
                                showStickers = false
                            } label: {
                                VStack(spacing: 2) {
                                    if let img = s.thumbnail {
                                        Image(nsImage: img).resizable().aspectRatio(contentMode: .fit)
                                            .frame(width: 42, height: 34)
                                            .clipShape(RoundedRectangle(cornerRadius: 6))
                                    } else {
                                        Text("🧸").font(.system(size: 18))
                                    }
                                    Text(s.label)
                                        .font(.system(size: 9, design: .rounded))
                                        .foregroundStyle(Color(white: 0.4))
                                        .lineLimit(1)
                                }
                                .frame(width: 48)
                                .padding(4)
                                .background(RoundedRectangle(cornerRadius: 8).fill(Color.white))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 4)
                    .padding(.vertical, 3)
                }
                .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.65)))
            }
            if let caption {
                Text(caption)
                    .font(.system(size: 10, design: .rounded))
                    .foregroundStyle(Self.accent)
                    .padding(.horizontal, 4)
            }
            HStack(spacing: 6) {
                if let onSendHeart {
                    Button(action: onSendHeart) {
                        Text("❤️")
                            .font(.system(size: 13))
                            .padding(6)
                            .background(Circle().fill(Self.accent.opacity(0.14)))
                    }
                    .buttonStyle(.plain)
                    .help(L("发送爱心"))
                }
                if !model.stickers.isEmpty {
                    Button { showStickers.toggle() } label: {
                        Image(systemName: showStickers ? "face.smiling.fill" : "face.smiling")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Self.accent)
                            .padding(6)
                            .background(Circle().fill(Self.accent.opacity(showStickers ? 0.22 : 0.12)))
                    }
                    .buttonStyle(.plain)
                    .help(L("发个表情"))
                }
                TextField(L("和{name}聊点什么…", ["name": partnerName]), text: $draft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5, design: .rounded))
                    .focused($inputFocused)
                    .onSubmit(submitChat)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Self.accent.opacity(0.35), lineWidth: 1))
                    .onChange(of: draft) { _, new in
                        if new.utf16.count > Message.maxTextLength { draft = Message.clampText(new) }
                    }
                Button(action: submitChat) {
                    Text(L("发送"))
                        .font(.system(size: 12, weight: .semibold, design: .rounded))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Capsule().fill(trimmedDraft.isEmpty ? Self.accent.opacity(0.4) : Self.accent))
                }
                .buttonStyle(.plain)
                .disabled(trimmedDraft.isEmpty)
            }
        }
    }

    private func submitChat() {
        let t = trimmedDraft
        guard !t.isEmpty else { return }
        draft = ""
        onSendText?(t)
    }

    private func awayCard(_ s: AwaySummary) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(model.source.awayTitle)
                .font(.system(size: 12, weight: .bold, design: .rounded))
                .foregroundStyle(Self.accent)
            FlowLayout(spacing: 10, lineSpacing: 3) {
                ForEach(model.source.awaySincerity ? s.sincerityLines : s.lines, id: \.self) { line in
                    Text(line)
                        .font(.system(size: 12, design: .rounded))
                        .foregroundStyle(Color(white: 0.3))
                        .fixedSize()
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).fill(Self.accent.opacity(0.1)))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Self.accent.opacity(0.3), lineWidth: 1))
    }

    private var list: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: true) {
                LazyVStack(spacing: 6) {
                    if model.hasMore {
                        Button { model.loadOlder() } label: {
                            Text(L("更早的 ↑"))
                                .font(.system(size: 11, weight: .semibold, design: .rounded))
                                .foregroundStyle(Self.accent)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 4)
                                .background(Capsule().fill(Color.white).padding(1).background(Capsule().fill(Self.accent.opacity(0.4))))
                        }
                        .buttonStyle(.plain)
                        .padding(.vertical, 4)
                    }
                    if model.loaded && model.messages.isEmpty {
                        Text(L("还没有记录，给{name}发第一条吧～", ["name": partnerName]))
                            .font(.system(size: 12, design: .rounded))
                            .foregroundStyle(.secondary)
                            .padding(.top, 120)
                    }
                    ForEach(model.rows) { row in
                        switch row {
                        case .day(let label, _): daySeparator(label).id(row.id)
                        case .message(let m): messageRow(m).id(row.id)
                        case .dnd(let label, _): dndDivider(label).id(row.id)
                        }
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.trailing, 6)
                .padding(.vertical, 4)
            }
            .frame(height: Self.listHeight)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color.white.opacity(0.55)))
            .onAppear {
                model.loadIfNeeded()
                DispatchQueue.main.async { proxy.scrollTo("bottom", anchor: .bottom) }
                if let n = HistoryModel.demoScrollToDaysAgo, let d = Calendar.current.date(byAdding: .day, value: -n, to: Date()) {
                    let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                        proxy.scrollTo("day-\(c.year ?? 0)-\(c.month ?? 0)-\(c.day ?? 0)", anchor: .top)
                    }
                }
            }
            .onChange(of: model.anchor) { _, id in
                guard let id else { return }
                DispatchQueue.main.async { proxy.scrollTo(id, anchor: .top) }
            }
            .onChange(of: model.scrollBottomTick) { _, _ in
                DispatchQueue.main.async {
                    withAnimation(.easeOut(duration: 0.18)) {
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                }
            }
        }
    }

    private func daySeparator(_ label: String) -> some View {
        Text(label)
            .font(.system(size: 10, weight: .semibold, design: .rounded))
            .foregroundStyle(Color(white: 0.5))
            .padding(.horizontal, 10)
            .padding(.vertical, 2)
            .background(Capsule().fill(Color(white: 0.9)))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 4)
    }

    /// v0.8: where a 勿扰 stretch began: "😤 勿扰中 14:05–15:10" between two thin lines.
    private func dndDivider(_ label: String) -> some View {
        HStack(spacing: 6) {
            Rectangle().fill(Color(red: 0.55, green: 0.55, blue: 0.75).opacity(0.35)).frame(height: 1)
            Text(label)
                .font(.system(size: 10, weight: .semibold, design: .rounded))
                .foregroundStyle(Color(red: 0.38, green: 0.38, blue: 0.6))
                .fixedSize()
            Rectangle().fill(Color(red: 0.55, green: 0.55, blue: 0.75).opacity(0.35)).frame(height: 1)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func messageRow(_ m: Message) -> some View {
        let mine = m.from == model.source.me
        if mine && model.unsent.contains(m.id) {
            VStack(alignment: .trailing, spacing: 3) {
                bubbleRow(m, mine: true).opacity(0.75)
                Button { model.source.onResend?(m.id) } label: {
                    Text(UnsentHelp.retry)
                        .font(.system(size: 11, weight: .medium, design: .rounded))
                        .underline()
                        .foregroundStyle(Self.failRed)
                }
                .buttonStyle(.plain)
                .help(L("再发一次"))
                .padding(.horizontal, 8)
                if let h = model.helper, h.id == m.id { helperLine(h.line) }
            }
        } else {
            bubbleRow(m, mine: mine)
        }
    }

    private static let failRed = Color(red: 0.82, green: 0.27, blue: 0.22)

    /// v0.26: 「噜噜中转现在太挤了，这条没发出去。…→ 怎么建」 (or the plain wording).
    private func helperLine(_ line: UnsentHelpLine) -> some View {
        (Text(line.text) + (line.link ? Text(UnsentHelp.busyLink).underline().foregroundColor(Self.accent) : Text("")))
            .font(.system(size: 11, design: .rounded))
            .foregroundStyle(Color(white: 0.35))
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 10).fill(Color(red: 1.0, green: 0.95, blue: 0.9)))
            .contentShape(Rectangle())
            .onTapGesture { if line.link { NSWorkspace.shared.open(UnsentHelp.helpURL) } }
            .help(line.link ? L("打开帮助：怎么建自己的数据库") : "")
            .padding(.horizontal, 6)
    }

    @ViewBuilder
    private func bubbleRow(_ m: Message, mine: Bool) -> some View {
        HStack(alignment: .bottom, spacing: 4) {
            if mine {
                Spacer(minLength: 40)
                time(m)
                content(m, mine: mine)
            } else {
                content(m, mine: mine)
                time(m)
                Spacer(minLength: 40)
            }
        }
        .padding(.horizontal, 6)
    }

    private func time(_ m: Message) -> some View {
        Text(HistoryTimeline.timeLabel(m.ts))
            .font(.system(size: 9, design: .rounded))
            .foregroundStyle(Color(white: 0.6))
            .padding(.bottom, 2)
    }

    @ViewBuilder
    private func content(_ m: Message, mine: Bool) -> some View {
        switch m.kind {
        case .sticker:
            let id = m.stickerId ?? ""
            VStack(spacing: 2) {
                quoteLine(m, mine: mine)
                if let img = model.thumbnails[id] {
                    Image(nsImage: img).resizable().aspectRatio(contentMode: .fit)
                        .frame(maxWidth: 76, maxHeight: 60)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                } else {
                    Text("🧸").font(.system(size: 30))
                }
                Text(model.labels[id].map { L($0) } ?? L("表情"))
                    .font(.system(size: 10, weight: .medium, design: .rounded))
                    .foregroundStyle(Color(white: 0.45))
            }
            .padding(5)
            .background(RoundedRectangle(cornerRadius: 12).fill(mine ? Self.accent.opacity(0.14) : Color.white))
        case .poke:
            chip("❤️", mine ? L("送出一颗爱心") : L("{name}送来一颗爱心", ["name": partnerName]), mine: mine)
        case .visit:
            chip("🏃", mine ? L("去找{name}玩", ["name": partnerName]) : L("{name}来找你玩", ["name": partnerName]), mine: mine)
        case .text:
            VStack(alignment: mine ? .trailing : .leading, spacing: 3) {
                quoteLine(m, mine: mine)
                bubble(m.text ?? "", mine: mine)
            }
        case .remind:
            if let line = Visits.remindHistoryLine(m, fromMe: mine) {
                chip(String(line.prefix(1)), String(line.dropFirst(2)), mine: mine)
            } else {
                bubble(L("［新版本消息］"), mine: mine, faint: true)
            }
        case .unknown:
            bubble(L("［新版本消息］"), mine: mine, faint: true)
        }
    }

    /// The quoted line above a reply (words or sticker).
    @ViewBuilder
    private func quoteLine(_ m: Message, mine: Bool) -> some View {
        if let q = m.replyPreview, !q.isEmpty {
            // A sticker's own background is pale, so its quote is drawn like TA's.
            let white = mine && m.kind == .text
            Text("↩ \(q)")
                .font(.system(size: 10, design: .rounded))
                .foregroundStyle(white ? Color.white.opacity(0.85) : Self.accent.opacity(0.9))
                .lineLimit(1)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(RoundedRectangle(cornerRadius: 8).fill(white ? Color.white.opacity(0.18) : Self.accent.opacity(0.1)))
        }
    }

    private func bubble(_ text: String, mine: Bool, faint: Bool = false) -> some View {
        Text(text)
            .font(.system(size: 13, design: .rounded))
            .foregroundStyle(mine ? Color.white : Color(white: faint ? 0.5 : 0.2))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 12).fill(mine ? Self.accent : Color.white))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Self.accent.opacity(mine ? 0 : 0.18), lineWidth: 1))
    }

    private func chip(_ icon: String, _ text: String, mine: Bool) -> some View {
        HStack(spacing: 4) {
            Text(icon).font(.system(size: 13))
            Text(text)
                .font(.system(size: 11, weight: .medium, design: .rounded))
                .foregroundStyle(Self.accent)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(mine ? Color(red: 1.0, green: 0.9, blue: 0.82) : Color(red: 1.0, green: 0.95, blue: 0.9)).padding(1).background(Capsule().fill(Self.accent.opacity(0.3))))
    }
}

/// Left-aligned wrapping row: items never break inside, lines wrap between them.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for (i, sub) in subviews.enumerated() {
            let size = sub.sizeThatFits(.unspecified)
            let extra = rows[rows.count - 1].items.isEmpty ? size.width : size.width + spacing
            if rows[rows.count - 1].width + extra > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            let r = rows.count - 1
            rows[r].width += rows[r].items.isEmpty ? size.width : size.width + spacing
            rows[r].height = max(rows[r].height, size.height)
            rows[r].items.append(i)
        }
        return rows.filter { !$0.items.isEmpty }
    }
}
