import AppKit
import LuluCore
import SwiftUI

// Multi-pair phase 2: 「发给谁？」 / 「去找谁串门？」. With two pairs or more an explicit send (compose, menu) first asks
// who gets it. One row per pair: the partner's pet in its current outfit, the pair's name, online, 情侣 / 朋友 (information
// only: every row can be picked). The current pair is preselected; ↑ / ↓ move, Return or a click sends, Esc or a click
// elsewhere cancels. The rules are LuluCore `RecipientPicker`; AppDelegate builds the rows and does the send.

@MainActor
final class RecipientPickerModel: ObservableObject {
    @Published private(set) var rows: [RecipientRow]
    @Published private(set) var selected: String?
    let title: String
    /// The first pick / confirm / cancel wins; later calls do nothing.
    private(set) var finished = false

    private let thumbs: OutfitThumbnails
    private let onPick: (String) -> Void
    private let onCancel: () -> Void

    init(title: String, rows: [RecipientRow], thumbs: OutfitThumbnails, onPick: @escaping (String) -> Void, onCancel: @escaping () -> Void) {
        self.title = title; self.rows = rows; self.thumbs = thumbs; self.onPick = onPick; self.onCancel = onCancel
        selected = RecipientPicker.initialSelection(rows)
    }

    func move(_ delta: Int) {
        guard !finished else { return }
        selected = RecipientPicker.move(selected, by: delta, in: rows)
    }

    func pick(_ id: String) {
        guard !finished, rows.contains(where: { $0.id == id }) else { return }
        selected = id
        finished = true
        onPick(id)
    }

    func confirm() {
        guard let selected else { cancel(); return }
        pick(selected)
    }

    func cancel() {
        guard !finished else { return }
        finished = true
        onCancel()
    }

    /// false = the pair set changed (the caller closes the window).
    func update(_ rows: [RecipientRow]) -> Bool {
        guard let keep = RecipientPicker.reselect(previous: selected, oldRows: self.rows, newRows: rows) else { return false }
        if rows != self.rows { self.rows = rows }
        if keep != selected { selected = keep }
        return true
    }

    /// The partner's pet in the row's outfit (classic when the outfit is unknown).
    func thumbnail(_ row: RecipientRow) -> NSImage? {
        guard let character = Role(rawValue: row.character.rawValue) else { return nil }
        return thumbs.image(character, outfit: row.outfit ?? "classic")
    }
}

final class RecipientPickerWindow: NSPanel {
    let model: RecipientPickerModel
    /// What is being sent (the rows are rebuilt for it when the pairs change).
    let item: SendItem
    /// The 传话 text being sent: Esc gives it back to compose; nil once a newly opened compose took it over.
    var draft: String?
    /// When the panel came on screen (system uptime): a Return pressed earlier was meant for the panel that asked.
    private(set) var shownAt: TimeInterval?
    private var outsideClickMonitor: Any?

    init(model: RecipientPickerModel, item: SendItem) {
        self.model = model
        self.item = item
        super.init(contentRect: NSRect(x: 0, y: 0, width: 288, height: 160),
                   styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        appearance = NSAppearance(named: .aqua)   // drawn light (cream / orange), also in Dark Mode
        backgroundColor = .clear
        isOpaque = false
        hasShadow = false
        setLuluLevel(.floating)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        let view = RecipientPickerView(model: model)
        let host = DemoHooks.enabled ? DemoFirstClickHostingView(rootView: view) : NSHostingView(rootView: view)
        host.sizingOptions = [.intrinsicContentSize]
        contentView = host
        setContentSize(host.fittingSize)
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    /// ↑ / ↓ / Return / Esc, before the hosting view sees them.
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown {
            switch event.keyCode {
            case 126: model.move(-1); return
            case 125: model.move(1); return
            case 36, 76:   // a held (repeating) Return or one pressed before the panel was up does not send
                if RecipientPicker.returnConfirms(isRepeat: event.isARepeat, keyDownAt: event.timestamp, shownAt: shownAt) { model.confirm() }
                return
            case 53: model.cancel(); return
            default: break
            }
        }
        super.sendEvent(event)
    }

    override func cancelOperation(_ sender: Any?) { model.cancel() }

    override func resignKey() {
        super.resignKey()
        if !DemoHooks.enabled { model.cancel() }
    }

    /// Beside `anchor` (the pet): left if there is room, otherwise right; key, and a click elsewhere cancels.
    func present(beside anchor: NSRect) {
        setContentSize(contentView?.fittingSize ?? frame.size)
        let size = frame.size
        let screen = NSScreen.screens.first { $0.frame.intersects(anchor) } ?? NSScreen.main
        let vf = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let y = min(max(anchor.minY + 10, vf.minY + 4), vf.maxY - size.height - 4)
        let left = NSPoint(x: anchor.minX - size.width - 4, y: y), right = NSPoint(x: anchor.maxX + 4, y: y)
        setFrameOrigin(PetNeighbors.bestOrigin([left, right], size: size, in: vf))
        shownAt = ProcessInfo.processInfo.systemUptime

        if DemoHooks.enabled {   // recording: no activation, and a click elsewhere does not cancel
            orderFrontRegardless()
            return
        }
        NSApp.activate()
        makeKeyAndOrderFront(nil)
        if outsideClickMonitor == nil, !model.finished {   // finished = closed while becoming key: no monitor to leak
            outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                MainActor.assumeIsolated { self?.model.cancel() }
            }
        }
    }

    override func close() {
        if let m = outsideClickMonitor {
            NSEvent.removeMonitor(m)
            outsideClickMonitor = nil
        }
        super.close()
    }
}

private struct RecipientPickerView: View {
    @ObservedObject var model: RecipientPickerModel

    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)
    private static let cream = Color(red: 1.0, green: 0.97, blue: 0.93)

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(model.title)
                .font(.system(size: 13, weight: .semibold, design: .rounded))
                .padding(.horizontal, 4)
            VStack(spacing: 2) {
                ForEach(model.rows, id: \.id) { row in
                    rowView(row, selected: row.id == model.selected)
                        .contentShape(Rectangle())
                        .onTapGesture { model.pick(row.id) }
                }
            }
            Text(L("↩ 发送 · esc 取消"))
                .font(.system(size: 10, design: .rounded))
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .center)
        }
        .padding(12)
        .frame(width: 260)
        .background(
            RoundedRectangle(cornerRadius: 16)
                .fill(Self.cream)
                .shadow(color: .black.opacity(0.18), radius: 10, y: 3)
        )
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Self.accent.opacity(0.2), lineWidth: 1))
        .padding(14)
        .environment(\.colorScheme, .light)
    }

    private func rowView(_ row: RecipientRow, selected: Bool) -> some View {
        HStack(spacing: 8) {
            Group {
                if let img = model.thumbnail(row) {
                    Image(nsImage: img).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
                } else {
                    Color.clear
                }
            }
            .frame(width: 40, height: 40)
            Text(row.name)
                .font(.system(size: 13, weight: .medium, design: .rounded))
                .foregroundStyle(selected ? Color.white : Color.primary)
                .lineLimit(1)
            Text(row.online == true ? "●" : "○")
                .font(.system(size: 9))
                .foregroundStyle(row.online == true ? Color.green : Color.gray)
            Spacer(minLength: 4)
            Text(row.tag)
                .font(.system(size: 10, weight: .medium, design: .rounded))
                .foregroundStyle(row.tag == L("情侣") ? Color(red: 0.85, green: 0.3, blue: 0.5) : Color(red: 0.2, green: 0.45, blue: 0.8))
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Capsule().fill(row.tag == L("情侣") ? Color(red: 1.0, green: 0.88, blue: 0.92) : Color(red: 0.87, green: 0.92, blue: 1.0)))
        }
        .padding(.horizontal, 6)
        .frame(height: 52)
        .background(RoundedRectangle(cornerRadius: 10).fill(selected ? Self.accent : Color.clear))
    }
}
