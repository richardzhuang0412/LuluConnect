import AppKit
import ImageIO
import LuluCore
import SwiftUI

/// Small panel (opened by double-clicking the pet) to send a heart, text or a quick sticker, or to
/// go visit the partner ("去找TA 🏃"). v0.4: a second tab「记录」shows the message history.
final class ComposeWindow: NSPanel {
    enum Tab: Hashable { case compose, history, tools, settings }

    var onSendText: ((String) -> Void)?
    var onSendSticker: ((String) -> Void)?
    /// `replying` panel: closed by me (✕ / Esc), so the reply row takes the keyboard again.
    var onUserClose: (() -> Void)?
    var onSendHeart: (() -> Void)?
    /// Live chat bar inside the「记录」tab: sends without closing the panel, to the pair being viewed (the second
    /// argument, `viewedHistoryPair`; nil = none).
    var onSendChatText: ((String, String?) -> Void)?
    var onSendChatSticker: ((String, String?) -> Void)?
    var onSendChatHeart: ((String?) -> Void)?
    var onGoVisit: (() -> Void)?
    /// v0.10: 「💧 叫 TA 喝水」/「🧍 叫 TA 起来动动」.
    var onSendRemind: ((ReminderKind) -> Void)?
    /// v0.14.3 「👀 偷看」 under the weather card: peek at TA (the panel closes first).
    var onPeek: (() -> Void)?
    /// v0.11.3 「调时长…」 on the 小工具 tab: open Settings on the 小工具 page.
    var onOpenToolsSettings: (() -> Void)?
    /// v0.15.3 the ⚙︎ next to 「快捷栏」: Settings on the 「表情」 page.
    var onOpenStickerSettings: (() -> Void)?

    private var stickerPrefs: StickerPrefsModel?
    /// Open / close 「更多表情…」 (demo and snapshot flags).
    func setMoreStickers(expanded: Bool) {
        stickerPrefs?.moreExpanded = expanded
        DispatchQueue.main.async { [weak self] in self?.refit() }
    }

    /// 「搜表情」: what is typed in the search field under the 快捷栏 (one per panel).
    private let stickerSearch = StickerSearchModel()
    /// Type into 「搜表情」 (demo and snapshot flag `--demo-sticker-query`).
    func setStickerQuery(_ query: String) {
        stickerSearch.query = query
        DispatchQueue.main.async { [weak self] in self?.refit() }
    }

    private var outsideClickMonitor: Any?
    private var isDismissing = false
    private(set) var isPinned = false
    private(set) var currentTab: Tab = .compose
    var isShowingHistoryChat: Bool { isVisible && currentTab == .history }
    /// The header title's widths are measured for the hidden hooks only (`--pair-control`), never in a normal session.
    nonisolated static let measuresTitle = DemoHooks.pairControl != nil
    /// Hidden hooks: the header title is shown whole (at full size or shrunk at most to `ComposeLayout.titleMinScale`,
    /// not cut), and its laid-out and natural widths.
    var headerTitleWhole: Bool {
        tabState.titleIdealWidth > 0 && tabState.titleWidth >= tabState.titleIdealWidth * ComposeLayout.titleMinScale - 0.5
    }
    var headerTitleWidths: [Double] { [Double(tabState.titleWidth), Double(tabState.titleIdealWidth)] }

    // MARK: 「记录」 person switcher (multi-pair phase 3)

    /// Which pair's 记录 is shown, and the switcher's rows.
    private let historyView: HistoryViewModel
    /// The switcher's rows ([] with fewer than 2 pairs).
    var historySwitcherRows: [PairMenuRow] { historyView.rows }
    /// The pair whose 记录 is shown (nil = no 记录 tab).
    var viewedHistoryPair: String? { historyView.model == nil ? nil : historyView.viewed }
    /// The viewed pair changed (a click on the bar, `showHistory`, the viewed pair removed).
    var onHistoryViewChanged: ((String?) -> Void)?

    /// Live unread / online of every pair (`PairsController.menuRows`); a viewed pair that is gone falls back.
    func setHistoryRows(_ rows: [PairMenuRow], current: String?) {
        historyView.setRows(rows, current: current)
    }

    /// Selects 「记录」 on `pair`, as a click on the switcher would (nil or an unknown pair: the tab only).
    func showHistory(pair: String?) {
        if let pair { historyView.select(pair) }
        select(.history)
    }

    /// The 记录 chat bar's send (also the hidden `chat text` hook).
    func sendChatText(_ text: String) { onSendChatText?(text, viewedHistoryPair) }

    private func historyViewChanged(_ pair: String?) {
        if currentTab == .history { onHistorySeen?() }
        onHistoryViewChanged?(pair)
        DispatchQueue.main.async { [weak self] in self?.refit() }
    }
    /// The pet the panel was presented beside: a resize keeps the edge nearer to it.
    private var anchor: NSRect?

    private func setPinned(_ pinned: Bool) {
        isPinned = pinned
        updateMovable()
    }

    /// Pinned, or on 设置 (which behaves like pinned): dragged by its background.
    private func updateMovable() { isMovableByWindowBackground = isPinned || currentTab == .settings }

    // MARK: 「设置」 tab (multi-pair phase 3)

    /// Builds the Settings shown in the 「设置」 tab (set by AppDelegate); nil = no 设置 tab.
    var makeSettings: ((SettingsPage) -> SettingsSession)? {
        didSet { tabState.hasSettings = makeSettings != nil }
    }
    /// The Settings in the 「设置」 tab, built on first use and kept while the panel is open (leaving the tab keeps it).
    private(set) var settingsSession: SettingsSession?
    /// `dismiss()` closed the session it still held.
    var onSettingsClosed: ((SettingsSession) -> Void)?
    /// The tab shown and the 设置 content (the window drives the SwiftUI view through it).
    private let tabState = ComposeTabState()

    /// Selects 「设置」 on `page`, in place (a held session keeps its draft and only switches the page).
    func showSettings(page: SettingsPage) {
        if let s = settingsSession { s.show(page: page) } else {
            guard let make = makeSettings else { return }
            attach(make(page))
        }
        select(.settings)
    }

    /// A rebuilt panel keeps the session of the one it replaces (the draft survives).
    func adoptSettings(_ s: SettingsSession) {
        if let old = settingsSession, old !== s { old.close() }
        attach(s)
    }

    /// Takes the session out without closing it (it moves to another host).
    func detachSettings() -> SettingsSession? {
        guard let s = settingsSession else { return nil }
        s.onFit = nil
        s.onRootChanged = nil
        s.onDirtyChanged = nil
        settingsSession = nil
        tabState.settingsRoot = nil
        tabState.settingsDirty = false
        return s
    }

    private func attach(_ s: SettingsSession) {
        settingsSession = s
        s.onFit = { [weak self] in DispatchQueue.main.async { self?.refit() } }
        s.onRootChanged = { [weak self, weak s] in
            guard let self, let s, self.settingsSession === s else { return }
            self.tabState.settingsRoot = s.rootView
            DispatchQueue.main.async { self.refit() }
        }
        s.onDirtyChanged = { [weak self, weak s] in
            guard let self, let s, self.settingsSession === s else { return }
            self.tabState.settingsDirty = s.isDirty
        }
        tabState.settingsRoot = s.rootView
        tabState.settingsDirty = s.isDirty
    }

    /// Unsaved 设置 edits: the panel never closes by itself (only Esc / ✕ / 保存 close it then).
    private var settingsDirty: Bool { settingsSession?.isDirty == true }

    /// After a send, 去找TA or 偷看: closes the panel unless it holds unsaved 设置 edits.
    func closeAfterAction() {
        if ComposeLayout.closesAfterAction(settingsDirty: settingsDirty) { dismiss() }
    }

    /// An entry that opens Settings on `page` from inside the panel (the weather link, 调时长…, the 快捷栏 ⚙︎): the 设置 tab
    /// on that page, in place (a held draft stays). Without a 设置 tab the panel closes and `open` runs.
    private func openSettingsEntry(_ page: SettingsPage, _ open: (() -> Void)?) {
        if tabState.hasSettings || settingsSession != nil { showSettings(page: page); return }
        dismiss()
        open?()
    }

    /// 传话's send (also the hidden `panel send` hook).
    func sendFromField(_ text: String) {
        onSendText?(text)
        closeAfterAction()
    }

    /// An outside click (the global monitor), or the hidden `panel outside` hook.
    func outsideClick() {
        if closesOnOutsideClick { dismiss() }
    }

    /// The tab picker (or `showSettings`) picked `tab`.
    private func tabChanged(to tab: Tab) {
        if tab == .settings, settingsSession == nil, let make = makeSettings { attach(make(.demoInitial)) }
        // Leaving 设置 keeps its session (and draft) but ends a shortcut recording, which is no longer on screen.
        if currentTab == .settings, tab != .settings { settingsSession?.close() }
        currentTab = tab
        updateMovable()
        if tab == .history { onHistorySeen?() }
        DispatchQueue.main.async { [weak self] in self?.refit() }
    }

    /// Selects `tab` in place, as a click on its pill would (设置 builds its session on first use).
    func select(_ tab: Tab) {
        guard currentTab != tab || tabState.tab != tab else { return }
        tabState.tab = tab
        tabChanged(to: tab)
    }

    /// v0.13.3: the weather card at the top of the 传话 / 表情 tab. Updated while the panel is open.
    private let weatherModel = WeatherCardModel()
    /// 「设置我的城市」 link in the card.
    var onOpenSettings: (() -> Void)?

    /// The weather changed while the panel is open.
    func setWeatherCard(_ data: WeatherCardData) {
        guard weatherModel.data != data else { return }
        weatherModel.data = data
        DispatchQueue.main.async { [weak self] in self?.refit() }
    }

    struct StickerChoice: Identifiable {
        let id: String
        let label: String
        let thumbnail: NSImage?
        /// `StickerGroup` raw value (nil = 其他).
        var group: String? = nil
        /// What 「搜表情」 matches (name, pinyin, initials, keywords).
        var search: StickerSearch.Entry? = nil
        /// v0.26 friend mode: an intimate sticker, listed after the friend ones (「朋友动作优先」).
        var demoted = false

        /// A very wide strip (≥ 1.85 : 1, e.g. 冷战 with the pets far apart): letterboxed, not cropped to an empty middle.
        /// Ordinary 16:9 stickers (贴贴, 送你花, 晚安…) still fill their tile as before.
        var isWide: Bool { thumbnail.map { $0.size.height > 0 && $0.size.width / $0.size.height >= 1.85 } ?? false }
    }

    /// Sticker tiles for the library in panel order (`ContentPolicy.orderedStickers`): solo hides kiss / hug and the
    /// like; v0.26 friend mode shows them after the friend stickers (`demoted`).
    static func choices(_ stickers: StickerCatalog, policy: ContentPolicy) -> [StickerChoice] {
        let demoted = policy.demotedStickers(stickers.stickers)
        return policy.orderedStickers(stickers.stickers).map { s in
            StickerChoice(id: s.id, label: s.label, thumbnail: stickers.url(for: s.id).flatMap(Self.firstFrame), group: s.group,
                          search: StickerSearch.entry(for: s), demoted: demoted.contains(s.id))
        }
    }

    /// Nothing is loaded until the「记录」tab is opened.
    struct HistorySource {
        var store: HistoryStore
        var me: Role
        /// "你不在的时候" batch not looked at yet (shown at the top of the tab).
        var away: AwaySummary?
        /// v0.8: finished 勿扰 stretches (dividers in the list) and the away card's title.
        var dndSpans: [DNDSpan] = []
        var awayTitle = L("🍊 你不在的时候")
        /// The batch came in during 勿扰: list it like the 诚意清单.
        var awaySincerity = false
        /// v0.26: ids of my messages that did not go out (「没发出去 · 重发」), read again on `HistoryModel.unsentDidChange`.
        var unsent: () -> Set<String> = { [] }
        /// v0.26: the one-line helper under the first failed message of this session: (message id, helper line).
        var helper: () -> (id: String, line: UnsentHelpLine)? = { nil }
        /// v0.26: 「重发」 clicked.
        var onResend: ((String) -> Void)?
    }

    /// Called once the「记录」tab has been shown (the "你不在的时候" batch counts as seen).
    var onHistorySeen: (() -> Void)?

    /// The text the 传话 field opened with (multi-pair: a text send whose recipient picker was cancelled).
    let draft: String
    /// Only the sticker grid, to answer TA's bubble with one.
    private let replying: Bool

    /// `statusNote` is a tiny warning under the title (e.g. when not connected yet); nil hides it.
    init(partnerName: String, stickers: StickerCatalog, partnerFocusNote: String? = nil, statusNote: String? = nil, partnerApp: String? = nil,
         historyRows: [PairMenuRow] = [], historyPair: String? = nil, historyFor: @escaping (String?) -> HistorySource? = { _ in nil },
         tab: Tab = .compose,
         policy: ContentPolicy = .couple, solo: Bool = false, tools: ToolsPanelModel? = nil, weather: WeatherCardData = WeatherCardData(),
         stickerPrefs sprefs: StickerPrefsModel, draft: String = "", replying: Bool = false) {
        self.replying = replying
        self.draft = draft
        // v0.11: kiss / hug stickers are hidden in solo; v0.26 friend mode lists them after the friend ones.
        let choices = sprefs.adopt(Self.choices(stickers, policy: policy))
        NSLog("[lulu] compose: %ld stickers (%@), policy %@%@", choices.count, choices.map(\.id).joined(separator: ","),
              policy.mode.rawValue, solo ? ", solo panel" : "")
        let thumbs = Dictionary(choices.compactMap { c in c.thumbnail.map { (c.id, $0) } }, uniquingKeysWith: { a, _ in a })
        let labels = Dictionary(choices.map { ($0.id, $0.label) }, uniquingKeysWith: { a, _ in a })
        historyView = HistoryViewModel(viewed: historyPair, rows: solo ? [] : historyRows, partnerName: partnerName) { pair in
            solo ? nil : historyFor(pair).map { HistoryModel(source: $0, thumbnails: thumbs, labels: labels, stickers: choices) }
        }
        super.init(contentRect: NSRect(x: 0, y: 0, width: 300, height: 240),
                   styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        appearance = NSAppearance(named: .aqua)   // our panels are drawn light (cream / orange); keep them light in Dark Mode
        backgroundColor = .clear
        isOpaque = false
        hasShadow = false
        setLuluLevel(.floating)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false

        let model = historyView.model
        weatherModel.data = weather
        stickerPrefs = sprefs
        // 设置 needs `makeSettings`, set after init: `showSettings(page:)` selects it.
        let resolvedTab: Tab = (tab == .history && model == nil) || (tab == .tools && tools == nil) || tab == .settings ? .compose : tab
        currentTab = resolvedTab
        tabState.tab = resolvedTab
        let view = ComposeView(
            weather: weatherModel,
            partnerName: partnerName,
            solo: solo,
            replying: replying,
            statusNote: statusNote,
            focusNote: partnerFocusNote,
            partnerApp: partnerApp,
            stickers: choices,
            prefs: sprefs,
            search: stickerSearch,
            history: historyView,
            tools: tools,
            tabState: tabState,
            onTabChanged: { [weak self] tab in self?.tabChanged(to: tab) },
            onRefit: { [weak self] in DispatchQueue.main.async { self?.refit() } },
            onPinChanged: { [weak self] pinned in self?.setPinned(pinned) },
            onSendText: { [weak self] text in self?.sendFromField(text) },
            onSendSticker: { [weak self] id in self?.onSendSticker?(id); self?.closeAfterAction() },
            onSendHeart: { [weak self] in self?.onSendHeart?(); self?.closeAfterAction() },
            onSendChatText: { [weak self] text in self?.sendChatText(text) },
            onSendChatSticker: { [weak self] id in self?.onSendChatSticker?(id, self?.viewedHistoryPair) },
            onSendChatHeart: { [weak self] in self?.onSendChatHeart?(self?.viewedHistoryPair) },
            onGoVisit: { [weak self] in self?.closeAfterAction(); self?.onGoVisit?() },
            onPeek: { [weak self] in self?.closeAfterAction(); self?.onPeek?() },
            onSendRemind: { [weak self] kind in self?.onSendRemind?(kind); self?.closeAfterAction() },
            onOpenSettings: { [weak self] in self?.openSettingsEntry(.general, self?.onOpenSettings) },
            onOpenToolsSettings: { [weak self] in self?.openSettingsEntry(.tools, self?.onOpenToolsSettings) },
            onOpenStickerSettings: { [weak self] in self?.openSettingsEntry(.stickers, self?.onOpenStickerSettings) },
            onClose: { [weak self] in self?.userClose() },
            text: draft
        )
        let host = DemoHooks.enabled ? DemoFirstClickHostingView(rootView: view) : NSHostingView(rootView: view)
        host.sizingOptions = [.intrinsicContentSize]
        contentView = host
        setContentSize(host.fittingSize)
        historyView.onViewChanged = { [weak self] pair in self?.historyViewChanged(pair) }
        if tab == .history, model != nil { DispatchQueue.main.async { [weak self] in self?.onHistorySeen?() } }
    }

    /// After a tab switch or a 设置 page / height change: new size, same top edge, the edge nearer the pet kept, still
    /// on screen.
    private func refit() {
        guard let content = contentView else { return }
        let size = content.fittingSize
        guard size != frame.size else { return }
        let vf = (screen ?? NSScreen.main)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        setFrame(ComposeLayout.refit(frame: frame, size: size, anchor: anchor ?? frame, visible: vf), display: true)
    }

    /// The 通用 page's scroll height cap for Settings shown in this panel (the panel's screen: the pet's once presented).
    var settingsMaxHeight: CGFloat {
        let s = anchor.flatMap { r in NSScreen.screens.first { $0.frame.intersects(r) } } ?? screen ?? NSScreen.main
        return ComposeLayout.maxSettingsHeight(visibleHeight: s?.visibleFrame.height ?? 800)
    }

    override var canBecomeKey: Bool { !DemoHooks.enabled }   // --demo-hooks: a recording instance never takes the keyboard
    override var canBecomeMain: Bool { false }

    /// Esc (routed through the field editor / responder chain): clears 「搜表情」 first, closes the panel when there is
    /// nothing to clear.
    /// Never on 设置 (Esc may be ending a shortcut recording there).
    override func cancelOperation(_ sender: Any?) {
        guard ComposeLayout.closesOnEsc(onSettings: currentTab == .settings) else { return }
        if stickerSearch.escape() { DispatchQueue.main.async { [weak self] in self?.refit() }; return }
        userClose()
    }

    private func userClose() {
        dismiss()
        if replying { onUserClose?() }
    }

    private var closesOnOutsideClick: Bool {
        ComposeLayout.closesOnOutsideClick(onSettings: currentTab == .settings, pinned: isPinned, settingsDirty: settingsDirty)
    }

    override func resignKey() {
        super.resignKey()
        if closesOnOutsideClick { dismiss() }
    }

    /// Shows the panel beside `petFrame` (left if there is room, otherwise right).
    func present(beside petFrame: NSRect) {
        anchor = petFrame
        setContentSize(contentView?.fittingSize ?? frame.size)
        let size = frame.size
        let screen = NSScreen.screens.first { $0.frame.intersects(petFrame) } ?? NSScreen.main
        let vf = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        var y = petFrame.minY + 10
        y = min(max(y, vf.minY + 4), vf.maxY - size.height - 4)
        // Flip to the right when the left side is off screen or would cover another pet.
        let left = NSPoint(x: petFrame.minX - size.width - 4, y: y), right = NSPoint(x: petFrame.maxX + 4, y: y)
        setFrameOrigin(PetNeighbors.bestOrigin([left, right], size: size, in: vf))

        if DemoHooks.enabled {   // recording: no activation, not key, and a click elsewhere does not close it
            orderFrontRegardless()
            return
        }
        NSApp.activate()
        makeKeyAndOrderFront(nil)
        if outsideClickMonitor == nil {
            outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.outsideClick()
                }
            }
        }
    }

    func dismiss() {
        if let m = outsideClickMonitor {
            NSEvent.removeMonitor(m)
            outsideClickMonitor = nil
        }
        guard isVisible, !isDismissing else { return }
        isDismissing = true
        orderOut(nil)
        isDismissing = false
        DemoHooks.log("compose-close")
        if let s = detachSettings() {   // a shortcut being recorded is cancelled (the hotkeys come back)
            s.close()
            onSettingsClosed?(s)
        }
        // prelaunch: a dismissed panel is never shown again (each open builds a new one), but the app keeps the old
        // window until the next open — drop its SwiftUI tree so its TimelineViews (weather minute tick, tools timers)
        // and models stop. Deferred: dismiss() is often called from inside a SwiftUI button action.
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.isVisible else { return }
            self.contentView = NSView()
        }
    }

    static func firstFrame(_ url: URL) -> NSImage? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
        return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
    }
}

/// The panel's tab and its 「设置」 content, shared by `ComposeWindow` and `ComposeView` (the window can select a tab).
@MainActor
final class ComposeTabState: ObservableObject {
    @Published var tab: ComposeWindow.Tab = .compose
    /// The 设置 tab's `SettingsSession.rootView` (nil = no session held).
    @Published var settingsRoot: AnyView?
    /// The 设置 tab exists (`ComposeWindow.makeSettings` is set).
    @Published var hasSettings = false
    /// Its draft has unsaved edits (the 「设置」 pill shows a dot).
    @Published var settingsDirty = false
    /// Hidden hooks (`ComposeWindow.measuresTitle`): the header title's laid-out width and the width it needs (less =
    /// cut or shrunk). Not published.
    var titleWidth: CGFloat = 0
    var titleIdealWidth: CGFloat = 0
}

/// Hidden hooks only (`ComposeWindow.measuresTitle`): reports the header title's laid-out and natural widths.
private struct TitleMeasure: ViewModifier {
    let title: String
    let font: Font
    let state: ComposeTabState

    func body(content: Content) -> some View {
        if ComposeWindow.measuresTitle {
            content
                .reportWidth { [state] in state.titleWidth = $0 }
                .background(Text(title).font(font).fixedSize().hidden().reportWidth { [state] in state.titleIdealWidth = $0 })
        } else {
            content
        }
    }
}

extension View {
    /// The name under a sticker tile. Chinese: one line. English names are longer: two lines for several words where the
    /// tile has room (`twoLines`), and a smaller size before "…".
    @ViewBuilder
    func stickerNameFit(_ label: String, minScale: CGFloat, twoLines: Bool = true) -> some View {
        if L10n.language == "zh" {
            lineLimit(1).minimumScaleFactor(minScale)
        } else {
            lineLimit(twoLines && L(label).contains(" ") ? 2 : 1).multilineTextAlignment(.center).minimumScaleFactor(min(minScale, 0.7) - 0.05)
        }
    }
}

private extension View {
    /// Reports the view's laid-out width (hidden hooks).
    func reportWidth(_ report: @escaping (CGFloat) -> Void) -> some View {
        background(GeometryReader { g in Color.clear.onChange(of: g.size.width, initial: true) { _, w in report(w) } })
    }
}

private struct ComposeView: View {
    @ObservedObject var weather: WeatherCardModel
    /// With `solo` this is the pet's own name: the panel is just a sticker grid for it to act out.
    let partnerName: String
    let solo: Bool
    /// Answering TA's bubble: just the sticker grid (no weather, no text box, no gear).
    var replying = false
    let statusNote: String?
    let focusNote: String?
    /// v0.11.2: the partner's app version when known (shown tiny next to mine).
    let partnerApp: String?
    let stickers: [ComposeWindow.StickerChoice]
    @ObservedObject var prefs: StickerPrefsModel
    @ObservedObject var search: StickerSearchModel
    /// The 「记录」 tab exists while it has a model (never in solo).
    @ObservedObject var history: HistoryViewModel
    let tools: ToolsPanelModel?
    @ObservedObject var tabState: ComposeTabState
    let onTabChanged: (ComposeWindow.Tab) -> Void
    /// Something changed the panel's size without a tab switch (Esc cleared 「搜表情」).
    let onRefit: () -> Void
    let onPinChanged: (Bool) -> Void
    let onSendText: (String) -> Void
    let onSendSticker: (String) -> Void
    let onSendHeart: () -> Void
    let onSendChatText: (String) -> Void
    let onSendChatSticker: (String) -> Void
    let onSendChatHeart: () -> Void
    let onGoVisit: () -> Void
    let onPeek: () -> Void
    let onSendRemind: (ReminderKind) -> Void
    let onOpenSettings: () -> Void
    let onOpenToolsSettings: () -> Void
    let onOpenStickerSettings: () -> Void
    let onClose: () -> Void

    /// Seeded with the panel's draft (`State(initialValue:)` through the memberwise init).
    @State var text: String
    @State private var pinned = false
    @FocusState private var focused: Bool
    @FocusState private var searchFocused: Bool
    /// 记录's chat field has the keyboard / had it when another person was picked on the switcher (the new pane's
    /// field takes it back).
    @State private var chatFocused = false
    @State private var chatFocusAfterSwitch = false

    private var currentTab: ComposeWindow.Tab { tabState.tab }
    private var onSettings: Bool { currentTab == .settings }

    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)
    private static let titleFont = Font.system(size: ComposeLayout.titleFontSize, weight: .bold, design: .rounded)
    private static let cream = Color(red: 1.0, green: 0.97, blue: 0.93)

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var title: String {
        switch currentTab {
        case .settings: L("⚙️ 设置")
        case .tools: L("🧰 小工具")
        case _ where replying: L("回{partnerName}一个表情", ["partnerName": partnerName])
        case _ where solo: L("让{partnerName}演一个", ["partnerName": partnerName])
        case .compose: L("给{partnerName}传话", ["partnerName": partnerName])
        case .history: ComposeLayout.historyTitle(name: history.viewedName)
        }
    }

    /// The title's tooltip: the whole title (a long name may be cut in the header).
    private var titleHelp: String {
        currentTab == .history && !solo ? ComposeLayout.historyTitleHelp(name: history.viewedName) : title
    }

    @ViewBuilder
    private var headerTitle: some View {
        if L10n.language == "zh" || onSettings {
            Text(title)
                .font(Self.titleFont)
                .foregroundStyle(Self.accent)
                .lineLimit(1)
                .minimumScaleFactor(ComposeLayout.titleMinScale)   // never below 12 pt
                .truncationMode(.middle)                           // then cut in the middle, the tooltip has it all
                .help(titleHelp)
                .modifier(TitleMeasure(title: title, font: Self.titleFont, state: tabState))
        } else {
            // The English pills leave about 40 pt: the whole title or none (the selected pill names the tab), never "…".
            ViewThatFits(in: .horizontal) {
                Text(title).font(Self.titleFont).foregroundStyle(Self.accent).fixedSize().help(titleHelp)
                Color.clear.frame(width: 0, height: 1)
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                headerTitle
                    .layoutPriority(-1)
                Spacer(minLength: 0)   // the HStack spacing keeps 12 pt between the title and the pills
                if tabs.count > 1 { tabPicker }
                if currentTab == .history {
                    Button {
                        pinned.toggle()
                        onPinChanged(pinned)
                    } label: {
                        Image(systemName: pinned ? "pin.fill" : "pin")
                            .font(.system(size: 11))
                            .foregroundStyle(pinned ? Self.accent : .secondary)
                    }
                    .buttonStyle(.plain)
                    .help(pinned ? L("取消固定（点击窗口外会自动收起）") : L("固定聊天窗口（点击窗口外不关闭，可拖动）"))
                }
                Button(action: onClose) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help(L("关闭（Esc）"))
            }
            .padding(.bottom, statusNote == nil || currentTab == .history || onSettings ? 0 : -6)
            .padding(.horizontal, 14)

            Group {
                if onSettings {
                    tabState.settingsRoot ?? AnyView(EmptyView())
                } else if currentTab == .history, let model = history.model {
                    VStack(alignment: .leading, spacing: 8) {
                        if !history.rows.isEmpty {
                            HistorySwitcherBar(rows: history.rows, selected: history.viewed) { id in
                                chatFocusAfterSwitch = chatFocused   // typing to one person, then picking another: keep typing
                                history.select(id)
                            }
                        }
                        HistoryPane(
                            model: model,
                            partnerName: history.viewedName,
                            caption: history.rows.isEmpty ? nil : L("发给{viewedName}", ["viewedName": history.viewedName]),
                            onSendText: onSendChatText,
                            onSendSticker: onSendChatSticker,
                            onSendHeart: onSendChatHeart,
                            focusChat: chatFocusAfterSwitch,
                            onChatFocus: { f in
                                chatFocused = f
                                if f { chatFocusAfterSwitch = false }   // taken back: a later 记录 opens as before
                            }
                        )
                        .id(history.viewed)   // another pair: a fresh pane (its own load, scroll and draft)
                    }
                } else if currentTab == .tools, let tools {
                    ToolsTabView(model: tools, onOpenSettings: onOpenToolsSettings)
                } else {
                    composeBody
                }
            }
            .padding(.horizontal, onSettings ? 0 : 14)   // SettingsView pads itself (22 pt): the card is exactly 420 wide

            HStack {
                Spacer()
                Text(Self.versionLabel + (partnerApp.map { L10n.language == "zh" ? " · TA v\($0)" : " · " + L("TA 的版本 {v}", ["v": $0]) } ?? ""))
                    .font(.system(size: 9, design: .rounded))
                    .foregroundStyle(.tertiary)
                    .help(L("当前版本"))
            }
            .padding(.top, -6)
            .padding(.horizontal, 14)
        }
        .padding(.vertical, 14)
        .frame(width: ComposeLayout.contentWidth(onSettings: onSettings))
        .background(
            RoundedRectangle(cornerRadius: 18)
                .fill(Self.cream)
                .shadow(color: .black.opacity(0.18), radius: 10, y: 3)
        )
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Self.accent.opacity(0.2), lineWidth: 1))
        .padding(14)
        .environment(\.colorScheme, .light)
        .onAppear {
            if replying { searchFocused = true } else if currentTab == .compose { focused = true }
        }
        .onExitCommand {   // Esc: clear 「搜表情」 first, then close; never on 设置 (it may be ending a shortcut recording)
            guard ComposeLayout.closesOnEsc(onSettings: onSettings) else { return }
            if search.escape() { onRefit() } else { onClose() }
        }
    }

    /// "v0.11.0 (123)" from the app bundle; "开发版" when run outside a bundle (swift run).
    static var versionLabel: String {
        let info = Bundle.main.infoDictionary
        if let fake = AppVersionSource.override { return "v\(fake)" }   // --fake-app-version (testing)
        guard let v = info?["CFBundleShortVersionString"] as? String else { return L("开发版") }
        let build = (info?["CFBundleVersion"] as? String).map { " (\($0))" } ?? ""
        return "v\(v)\(build)"
    }

    /// 「传话 | 记录 | 小工具 | 设置」 (solo: 「表情 | 小工具 | 设置」); a tab only exists when its content does. The pills are
    /// sized (`ComposeLayout.pillFontSize` / `pillPadding`) so the title keeps its room on the same line.
    private var tabs: [(ComposeWindow.Tab, String)] {
        [(ComposeWindow.Tab.compose, solo ? L("表情") : L("传话"))]
            + (history.model != nil ? [(ComposeWindow.Tab.history, L("记录"))] : [])
            + (tools != nil ? [(ComposeWindow.Tab.tools, L("小工具"))] : [])
            + (tabState.hasSettings ? [(ComposeWindow.Tab.settings, ComposeLayout.settingsPillTitle)] : [])
    }

    private func help(_ t: ComposeWindow.Tab) -> String {
        switch t {
        case .compose: solo ? L("表情") : L("传话")
        case .history: L("聊天记录")
        case .tools: L("番茄钟、喝水和站立提醒")
        case .settings: ComposeLayout.settingsPillHelp(dirty: tabState.settingsDirty)
        }
    }

    /// Small tab pill switch.
    private var tabPicker: some View {
        HStack(spacing: 0) {
            ForEach(tabs, id: \.0) { t, title in
                Button {
                    guard currentTab != t else { return }
                    tabState.tab = t
                    onTabChanged(t)
                    if t == .compose { focused = true }
                } label: {
                    Text(title)
                        .font(.system(size: ComposeLayout.pillFontSize, weight: .semibold, design: .rounded))
                        .lineLimit(1)
                        .fixedSize()   // never wrap 「记录」/「小工具」 into a vertical column when the title is long
                        .foregroundStyle(currentTab == t ? Color.white : Self.accent)
                        .overlay(alignment: .topTrailing) {   // unsaved 设置 edits (why the panel stays open)
                            if t == .settings, tabState.settingsDirty {
                                Circle().fill(currentTab == t ? Color.white : Color.red)
                                    .frame(width: 5, height: 5)
                                    .offset(x: 4, y: -1)   // in the pill's side padding: no extra width
                            }
                        }
                        .padding(.horizontal, ComposeLayout.pillPadding)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(currentTab == t ? Self.accent : Color.clear))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .help(help(t))
                .accessibilityLabel(t == .settings ? ComposeLayout.settingsPillHelp(dirty: tabState.settingsDirty) : title)
            }
        }
        .padding(2)
        .background(Capsule().fill(Color.white).padding(1).background(Capsule().fill(Self.accent.opacity(0.3))))
    }

    @ViewBuilder
    private var composeBody: some View {
        if !replying { weatherLine }
        if solo || replying {
            if !stickers.isEmpty { stickerGrid }
        } else {
            fullComposeBody
        }
    }

    /// v0.13.3 weather rows (TA first, then me), re-evaluated every minute while the panel is open.
    private var weatherLine: some View {
        VStack(alignment: .trailing, spacing: 4) {
            WeatherCardView(model: weather, onOpenSettings: onOpenSettings)
            if !solo { peekButton }
        }
    }

    /// v0.14.3: 「👀 偷看」: see what TA is up to right now (nothing is sent to TA).
    private var peekButton: some View {
        Button(action: onPeek) {
            Text(L("👀 偷看"))
                .font(.system(size: 11, weight: .semibold, design: .rounded))
                .foregroundStyle(Self.accent)
                .padding(.horizontal, 10).padding(.vertical, 3)
                .background(Capsule().fill(Self.accent.opacity(0.12)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .help(L("马上看看 TA 这会儿在干嘛（TA 不会知道哦）"))
    }

    @ViewBuilder
    private var fullComposeBody: some View {

            if let statusNote {
                Text(statusNote)
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundStyle(Self.accent.opacity(0.85))
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let focusNote {
                Text(focusNote)
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                    .foregroundStyle(Self.accent)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack(spacing: 8) {
                quickButton(L("❤️ 发送爱心"), filled: true, help: L("给TA发一颗爱心"), action: onSendHeart).demoAnchor("heart")
                quickButton(L("去找TA 🏃@@button"), filled: false, help: L("跑去TA的桌面串门（TA不在线时会跑回来）"), action: onGoVisit)
            }

            HStack(spacing: 8) {
                quickButton(L("💧 叫 TA 喝水"), filled: false, size: Self.remindFontSize, help: L("让 TA 的宠物跑过去叫 TA 喝水")) { onSendRemind(.water) }.demoAnchor("water")
                quickButton(L("🧍 叫 TA 起来动动"), filled: false, size: Self.remindFontSize, help: L("让 TA 的宠物跑过去叫 TA 起来动动")) { onSendRemind(.stand) }
            }

            HStack(spacing: 6) {
                TextField(L("想对TA说点什么…"), text: $text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13, design: .rounded))
                    .focused($focused)
                    .onSubmit(send)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Self.accent.opacity(0.35), lineWidth: 1))
                    .onChange(of: text) { _, new in
                        // prelaunch-A: the limit is in UTF-16 units (like the Firebase rules), not Characters
                        if new.utf16.count > Message.maxTextLength { text = Message.clampText(new) }
                    }
                    .demoAnchor("field")
                    .onReceive(NotificationCenter.default.publisher(for: DemoHooks.typeNote)) { note in
                        // --demo-type: one chunk of text, as if an IME candidate was committed
                        guard DemoHooks.enabled, let chunk = note.object as? String else { return }
                        text += chunk
                        DemoHooks.log("type", "chunk=\(chunk) chars=\(text.count) \(DemoHooks.anchorFields())")
                    }
                    .onReceive(NotificationCenter.default.publisher(for: DemoHooks.pressNote)) { note in
                        // --demo-press fallback (the synthetic click did not reach the button): the button's own action
                        guard DemoHooks.enabled, let name = note.object as? String else { return }
                        switch name {
                        case "send": send()
                        case "heart": onSendHeart()
                        case "water": onSendRemind(.water)
                        case _ where name.hasPrefix("sticker:"):   // --demo-press sticker:<id>
                            let id = String(name.dropFirst("sticker:".count))
                            prefs.use(id)
                            onSendSticker(id)
                        default: break
                        }
                    }
                Button(action: send) {
                    Text(L("发送"))
                        .font(.system(size: 13, weight: .semibold, design: .rounded))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Capsule().fill(trimmed.isEmpty ? Self.accent.opacity(0.4) : Self.accent))
                }
                .buttonStyle(.plain)
                .disabled(trimmed.isEmpty)
                .demoAnchor("send")
            }

            if !stickers.isEmpty {
                stickerGrid
            }
    }

    /// v0.3: compact 4-column grid; more than `visibleRows` rows scroll inside a fixed-height area.
    private static let columns = 4
    private static let visibleRows = 3
    private static let cellHeight: CGFloat = 66
    private static let gridSpacing: CGFloat = 6

    /// v0.15.1: 快捷栏 (8 slots the user picked), then the automatic 「常用」 grid (by how often I sent them), then a
    /// 「更多表情…」 row that opens the whole library by emotion (remembered while the app runs).
    private var stickerGrid: some View {
        let visibleIDs = stickers.map(\.id)
        // prelaunch-C: slots held by hidden (solo: intimate) stickers are filled from the next ranked ones, display only
        let barIDs = StickerPanel.shownBar(stored: prefs.quickBar, visible: visibleIDs, counts: prefs.counts, recent: prefs.recent, demoted: prefs.demoted)
        let byID = Dictionary(stickers.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let freqIDs = StickerPanel.frequent(quickBar: prefs.quickBar + barIDs, counts: prefs.counts, recent: prefs.recent, visible: visibleIDs,
                                            demoted: prefs.demoted)
        let freq = freqIDs.compactMap { byID[$0] }
        let hasMore = stickers.count > barIDs.count + freq.count
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(L("快捷栏"))
                    .font(.system(size: 10, weight: .semibold, design: .rounded))
                    .foregroundStyle(Self.accent.opacity(0.85))
                    .help(L("在 设置 →「表情」里挑 8 个最爱，也可以右键表情放进来"))
                if !replying {
                    Button(action: onOpenStickerSettings) {
                        Image(systemName: "gearshape")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Self.accent.opacity(0.85))
                    }
                    .buttonStyle(.plain)
                    .help(L("调快捷栏：设置 →「表情」"))
                }
                Spacer(minLength: 0)
                if let toast = prefs.toast {
                    Text(toast)
                        .font(.system(size: 10, weight: .medium, design: .rounded))
                        .foregroundStyle(Self.accent)
                        .transition(.opacity)
                }
            }
            quickBarRow(barIDs.compactMap { byID[$0] })
            searchField(byID: byID, visibleIDs: visibleIDs)
            if !searchQueryIsEmpty {
                searchResults(byID: byID, visibleIDs: visibleIDs, barIDs: Set(barIDs))
            } else if !freq.isEmpty {
                Text(L("常用"))
                    .font(.system(size: 10, weight: .semibold, design: .rounded))
                    .foregroundStyle(Self.accent.opacity(0.85))
                    .help(L("按你发过的次数自动排序"))
                    .padding(.top, 2)
                gridBlock(freq, visibleRows: prefs.moreExpanded && hasMore ? 2 : Self.visibleRows, barIDs: Set(barIDs))
            }
            if hasMore && searchQueryIsEmpty {
                moreToggle
                if prefs.moreExpanded { moreSection(barIDs: Set(barIDs)) }
            }
        }
        .animation(.easeOut(duration: 0.15), value: prefs.toast)
    }

    // MARK: 搜表情

    /// Only spaces / punctuation typed counts as empty (no filtering, the normal grids).
    private var searchQueryIsEmpty: Bool { StickerSearch.normalize(search.query).isEmpty }

    /// Visible stickers matching the query: best match first, ties by how often I sent them (`StickerPanel.ranked`).
    private func searchHits(byID: [String: ComposeWindow.StickerChoice], visibleIDs: [String]) -> [ComposeWindow.StickerChoice] {
        let pool = StickerPanel.ranked(counts: prefs.counts, recent: prefs.recent, visible: visibleIDs, demoted: prefs.demoted).compactMap { byID[$0]?.search }
        return StickerSearch.filter(query: search.query, stickers: pool).compactMap { byID[$0] }
    }

    /// 🔍 搜表情: filters live (name, pinyin, initials: 「bb」 = 抱抱); ↩ sends the first result; Esc / ✕ clears.
    private func searchField(byID: [String: ComposeWindow.StickerChoice], visibleIDs: [String]) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Self.accent.opacity(0.8))
            TextField(L("搜表情：名字或拼音，如 bb"), text: $search.query)
                .focused($searchFocused)
                .textFieldStyle(.plain)
                .font(.system(size: 11, design: .rounded))
                .onSubmit {
                    guard let first = searchHits(byID: byID, visibleIDs: visibleIDs).first, !searchQueryIsEmpty else { return }
                    prefs.use(first.id)
                    onSendSticker(first.id)
                }
                .onChange(of: search.query) { _, _ in onRefit() }   // refit
            if !search.query.isEmpty {
                Button { search.query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 10)).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help(L("清空（Esc）"))
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.white))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Self.accent.opacity(0.3), lineWidth: 1))
        .help(L("输入名字或拼音找表情（「bb」=抱抱，「xn」=想你了）；回车发送第一个，Esc 清空"))
    }

    /// The flat ranked result grid (no group headers); a ★ marks what is on the 快捷栏.
    @ViewBuilder
    private func searchResults(byID: [String: ComposeWindow.StickerChoice], visibleIDs: [String], barIDs: Set<String>) -> some View {
        let hits = searchHits(byID: byID, visibleIDs: visibleIDs)
        if hits.isEmpty {
            Text(L("没找到，换个词试试"))
                .font(.system(size: 11, weight: .medium, design: .rounded))
                .foregroundStyle(Color(white: 0.5))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
        } else {
            Text(L("找到 {hitsCount} 个 · ", ["hitsCount": hits.count]) + (solo ? L("回车让它演第一个") : L("回车发送第一个")))
                .font(.system(size: 10, weight: .semibold, design: .rounded))
                .foregroundStyle(Self.accent.opacity(0.85))
                .padding(.top, 2)
            gridBlock(hits, visibleRows: Self.visibleRows, barIDs: barIDs, markQuickBar: true)
        }
    }

    /// One row of `StickerPanel.maxQuickBar` slots; empty ones are dashed outlines.
    private func quickBarRow(_ items: [ComposeWindow.StickerChoice]) -> some View {
        HStack(spacing: 3) {
            ForEach(0..<StickerPanel.maxQuickBar, id: \.self) { i in
                if i < items.count {
                    quickCell(items[i])
                } else {
                    RoundedRectangle(cornerRadius: 7)
                        .strokeBorder(Self.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        .frame(maxWidth: .infinity, minHeight: Self.quickHeight, maxHeight: Self.quickHeight)
                }
            }
        }
    }

    private static let quickHeight: CGFloat = 44

    /// A compact quick-bar tile: tap = send (solo: act it out); right-click or long-press = 从快捷栏拿下.
    private func quickCell(_ s: ComposeWindow.StickerChoice) -> some View {
        VStack(spacing: 1) {
            Group {
                if let img = s.thumbnail {
                    Image(nsImage: img).resizable().aspectRatio(contentMode: s.isWide ? .fit : .fill)
                } else {
                    Color.gray.opacity(0.15)
                }
            }
            .frame(width: 27, height: 22)
            .clipShape(RoundedRectangle(cornerRadius: 5))
            Text(L(s.label))
                .font(.system(size: 8, weight: .medium, design: .rounded))
                .foregroundStyle(Color(white: 0.3))
                .stickerNameFit(s.label, minScale: 0.6)
                .frame(height: L10n.language == "zh" ? nil : 19)   // one or two lines: the pictures stay level
        }
        .padding(.horizontal, 1)
        .frame(maxWidth: .infinity, minHeight: Self.quickHeight, maxHeight: Self.quickHeight)
        .background(RoundedRectangle(cornerRadius: 7).fill(Color.white.opacity(0.9)))
        .overlay(RoundedRectangle(cornerRadius: 7).stroke(Self.accent.opacity(0.3), lineWidth: 1))
        .contentShape(Rectangle())
        .demoAnchor("sticker:\(s.id)")
        .onTapGesture { prefs.use(s.id); onSendSticker(s.id) }
        .onLongPressGesture(minimumDuration: 0.6) { toggleQuickBar(s.id) }
        .contextMenu { Button(L("从快捷栏拿下")) { toggleQuickBar(s.id) } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L(s.label))
        .accessibilityAddTraits(.isButton)
        .help((solo ? L("让它演「{s}」", ["s": L(s.label)]) : L("发送「{s}」", ["s": L(s.label)])) + L("（右键：从快捷栏拿下）"))
    }


    /// 「更多表情」 sections (StickerGroup order; anything without a known group last, as 「其他」).
    private var sections: [(title: String, items: [ComposeWindow.StickerChoice])] {
        var out: [(title: String, items: [ComposeWindow.StickerChoice])] = []
        for g in StickerGroup.allCases {
            let items = stickers.filter { $0.group == g.rawValue }
            if !items.isEmpty { out.append((g.title, items)) }
        }
        let rest = stickers.filter { $0.group.flatMap(StickerGroup.init(rawValue:)) == nil }
        if !rest.isEmpty { out.append((L("其他"), rest)) }
        return out
    }

    private func toggleQuickBar(_ id: String) {
        prefs.toggleQuickBar(id)
        onRefit()   // the grids below may have changed: refit the panel
    }

    private var moreToggle: some View {
        Button {
            prefs.moreExpanded.toggle()
            onRefit()   // refit the panel to the new height
        } label: {
            HStack(spacing: 4) {
                Text(prefs.moreExpanded ? L("收起更多表情") : L("更多表情…"))
                Image(systemName: prefs.moreExpanded ? "chevron.up" : "chevron.down").font(.system(size: 8, weight: .bold))
            }
            .font(.system(size: 11, weight: .semibold, design: .rounded))
            .foregroundStyle(Self.accent)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 10).fill(Self.accent.opacity(0.12)))
            .contentShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .help(L("全部表情，按心情分组"))
    }

    /// The whole library by emotion inside one scroll area (a ★ marks what is already in 常用).
    private func moreSection(barIDs: Set<String>) -> some View {
        let height = 2.4 * Self.cellHeight + 2 * Self.gridSpacing + 24   // two rows + a sliver of the next + a group title
        return ScrollView(.vertical, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(section.title)
                            .font(.system(size: 10, weight: .semibold, design: .rounded))
                            .foregroundStyle(Color(white: 0.45))
                        gridBlock(section.items, visibleRows: nil, barIDs: barIDs, markQuickBar: true)
                    }
                }
            }
            .padding(.trailing, 8)   // room for the scroller
        }
        .frame(height: height)
    }

    /// A 4-column grid of cells; `visibleRows` (nil = all) more rows scroll inside a fixed-height area.
    @ViewBuilder
    private func gridBlock(_ items: [ComposeWindow.StickerChoice], visibleRows: Int?, barIDs: Set<String>, markQuickBar: Bool = false) -> some View {
        let rows = (items.count + Self.columns - 1) / Self.columns
        let grid = LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Self.gridSpacing), count: Self.columns),
                             spacing: Self.gridSpacing) {
            ForEach(items) { s in cell(s, onBar: barIDs.contains(s.id), mark: markQuickBar) }
        }
        if let visibleRows, rows > visibleRows {
            // When scrolling, a sliver of the next row peeks out so it's obvious there are more.
            let shown = CGFloat(visibleRows) + 0.4
            ScrollView(.vertical, showsIndicators: true) {
                grid.padding(.trailing, 8)   // room for the scroller
            }
            .frame(height: shown * Self.cellHeight + CGFloat(visibleRows) * Self.gridSpacing)
        } else {
            grid
        }
    }

    /// One sticker. Tap = send (solo: act it out); right-click or long-press = 放进 / 拿下快捷栏.
    private func cell(_ s: ComposeWindow.StickerChoice, onBar: Bool, mark: Bool) -> some View {
        VStack(spacing: 2) {
            Group {
                if let img = s.thumbnail {
                    // Wide strips (e.g. 冷战, two pets far apart) are letterboxed instead of cropped to an empty middle.
                    Image(nsImage: img).resizable().aspectRatio(contentMode: s.isWide ? .fit : .fill)
                } else {
                    Color.gray.opacity(0.15)
                }
            }
            .frame(width: 50, height: 40)
            .clipShape(RoundedRectangle(cornerRadius: 7))
            .overlay(alignment: .topTrailing) {
                if mark && onBar {
                    Text("★").font(.system(size: 9)).foregroundStyle(Self.accent).padding(1)
                }
            }
            Text(L(s.label))
                .font(.system(size: 10, weight: .medium, design: .rounded))
                .foregroundStyle(Color(white: 0.3))
                .stickerNameFit(s.label, minScale: 0.8, twoLines: false)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, L10n.language == "zh" ? 4 : 1)
        .frame(maxWidth: .infinity, minHeight: Self.cellHeight, maxHeight: Self.cellHeight)
        .background(RoundedRectangle(cornerRadius: 9).fill(Color.white.opacity(0.85)))
        .contentShape(Rectangle())
        .demoAnchor("sticker:\(s.id)")
        .onTapGesture { prefs.use(s.id); onSendSticker(s.id) }
        .onLongPressGesture(minimumDuration: 0.6) { toggleQuickBar(s.id) }
        .contextMenu {
            if onBar {
                Button(L("从快捷栏拿下")) { toggleQuickBar(s.id) }
            } else if !prefs.barIsFull {
                Button(L("放进快捷栏")) { toggleQuickBar(s.id) }
            } else {
                Button(L("快捷栏满了，先拿下一个")) {}.disabled(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L(s.label))
        .accessibilityAddTraits(.isButton)
        .help((solo ? L("让它演「{s}」", ["s": L(s.label)]) : L("发送「{s}」", ["s": L(s.label)])) + L("（右键：放进 / 拿下快捷栏）"))
    }

    /// "🧍 Remind to stretch" needs 132 pt at 13 pt, the button has 130.
    private static var remindFontSize: CGFloat { L10n.language == "zh" ? 13 : 12 }

    private func quickButton(_ title: String, filled: Bool, size: CGFloat = 13, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: size, weight: .semibold, design: .rounded))
                .foregroundStyle(filled ? Color.white : Self.accent)
                .lineLimit(1)
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity)
                .background(
                    RoundedRectangle(cornerRadius: 12).fill(filled ? Self.accent : Color.white)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Self.accent.opacity(filled ? 0 : 0.6), lineWidth: 1))
                )
                .contentShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .help(help)
    }

    private func send() {
        guard !trimmed.isEmpty else { return }
        onSendText(trimmed)
        text = ""
    }
}

/// The 「搜表情」 text of one compose panel (the panel's Esc clears it before closing).
final class StickerSearchModel: ObservableObject {
    @Published var query = ""
    private var clearedAt = Date.distantPast

    /// Esc: true when it was used to clear the query (the panel then stays open). One key press can reach both the
    /// SwiftUI exit command and the panel's cancelOperation; the second call right after a clear is swallowed too.
    func escape() -> Bool {
        if !query.isEmpty {
            query = ""
            clearedAt = Date()
            return true
        }
        return Date().timeIntervalSince(clearedAt) < 0.3
    }
}
