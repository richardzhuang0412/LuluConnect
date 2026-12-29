import AppKit
import LuluCore
import SwiftUI

// v0.29 💬 意见反馈: 🍊 menu 「意见反馈…」 and 设置 → 通用 「💬 意见反馈…」. The rules (payload, limits, answers) are
// LuluCore `Feedback`; the draft lives in the profile's defaults until it has been sent.

@MainActor
final class FeedbackModel: ObservableObject {
    enum Status: Equatable { case idle, sending, sent, failed(String) }
    /// §51: the form, 「我的反馈」, or one thread of it.
    enum Page: Equatable { case write, list, thread(String) }

    @Published var page: Page = .write { didSet { if page != oldValue { answer = ""; answerStatus = nil; sureDelete = false; reload() } } }
    @Published private(set) var threads = FeedbackThreads()
    /// The last one sent can be answered in the app.
    @Published private(set) var replyable = false
    @Published var answer = "" { didSet { if answer.utf16.count > Feedback.maxText { answer = Self.cut(answer, Feedback.maxText) } } }
    @Published private(set) var answerStatus: String?
    @Published private(set) var answerFailed = false
    @Published private(set) var answering = false
    @Published var sureDelete = false
    /// A thread was added (the app schedules the reply checks).
    var onThreadsChanged: () -> Void = {}
    /// Only while the window is on screen does opening a thread count as reading it.
    var visible: () -> Bool = { true }

    @Published var category: FeedbackCategory { didSet { edited() } }
    @Published var text: String { didSet { if text.utf16.count > Feedback.maxText { text = Self.cut(text, Feedback.maxText) }; edited() } }
    @Published var contact: String { didSet { if contact.utf16.count > Feedback.maxContact { contact = Self.cut(contact, Feedback.maxContact) }; edited() } }

    /// At most `max` UTF-16 units (like the web's maxlength), never splitting a character.
    private static func cut(_ s: String, _ max: Int) -> String {
        var t = s
        while t.utf16.count > max { t.removeLast() }
        return t
    }
    @Published private(set) var status: Status = .idle

    let version: String?
    private let defaults: UserDefaults
    private let relay: () -> String
    private let session: URLSession
    private var loading = true

    init(defaults: UserDefaults, version: String?, relay: @escaping () -> String, session: URLSession = .shared) {
        self.defaults = defaults; self.version = version; self.relay = relay; self.session = session
        let d = FeedbackDraft.load(from: defaults)
        category = d.category; text = d.text; contact = d.contact
        loading = false
        threads = FeedbackThreads.load(from: defaults)
    }

    /// The stored threads again; the one on screen counts as read.
    func reload() {
        if case .thread(let secret) = page, visible() { FeedbackThreads.change(in: defaults) { $0.markRead(secret) } }
        let now = FeedbackThreads.load(from: defaults)
        if now != threads { threads = now }
        if case .thread(let secret) = page, !threads.list.contains(where: { $0.secret == secret }) { page = .list }
        if page == .list, threads.list.isEmpty { page = .write }
    }

    /// Window opened: ask once (no request without an open ticket).
    func refresh() {
        let base = relay(), session = session, defaults = defaults
        Task { [weak self] in
            if await FeedbackThreads.poll(defaults: defaults, base: base, force: true, session: session) { self?.reload() }
        }
    }

    func followup() {
        guard case .thread(let secret) = page, !answering else { return }
        answering = true
        answerStatus = L("正在发送…")
        answerFailed = false
        let text = answer, base = relay(), session = session, defaults = defaults
        Task { [weak self] in
            let outcome = await FeedbackThreads.followup(secret: secret, text: text, defaults: defaults, base: base, session: session)
            NSLog("[lulu] feedback: follow-up %@", String(describing: outcome))
            guard let self else { return }
            self.answering = false
            self.reload()
            guard self.page == .thread(secret) else { return }
            self.answerStatus = outcome.message
            self.answerFailed = outcome != .sent
            if outcome == .sent { self.answer = ""; self.onThreadsChanged() }
        }
    }

    func deleteThread(_ secret: String) {
        FeedbackThreads.change(in: defaults) { $0.delete(secret) }
        page = .list
        reload()
        onThreadsChanged()
    }

    private var draft: FeedbackDraft { FeedbackDraft(category: category, text: text, contact: contact) }

    private func edited() {
        guard !loading else { return }
        draft.save(to: defaults)
        if case .failed = status { status = .idle }
    }

    var count: Int { Feedback.length(text) }
    var problem: Feedback.Problem? { Feedback.validate(text: text, contact: contact) }
    var canSend: Bool { status != .sending && problem == nil }
    var sentAlong: String { Feedback.sentAlongLine(version: version) }

    func send() {
        guard status != .sending else { return }
        if let p = problem { status = .failed(Feedback.message(p)); return }
        // The ticket is saved before the request (a lost answer keeps it), and everything that must survive the window
        // being closed mid-send is done without `self`.
        let sent = draft, defaults = defaults, changed = onThreadsChanged
        let text = sent.text.trimmingCharacters(in: .whitespacesAndNewlines)
        var ticket = (secret: "", reply: "", fresh: false)
        FeedbackThreads.change(in: defaults) { ticket = $0.begin(category: sent.category, text: text, now: Date().timeIntervalSince1970 * 1000) }
        guard let payload = Feedback.payload(sent, version: version, reply: ticket.reply) else { return }
        status = .sending
        reload()
        changed()
        let base = relay(), session = session
        NSLog("[lulu] feedback: sending (%@, %ld chars, contact %@)", payload.category.rawValue, payload.text.utf16.count, payload.contact == nil ? "no" : "yes")
        Task { [weak self] in
            let (outcome, unknown) = await Feedback.deliver(payload, base: base, session: session)
            NSLog("[lulu] feedback: %@", String(describing: outcome))
            let ok = outcome == .sent || outcome == .sentReply
            FeedbackThreads.change(in: defaults) {
                $0.end(ticket.secret, fresh: ticket.fresh, outcome == .sentReply ? .kept : unknown ? .unknown : outcome == .sent ? .unsupported : .refused)
            }
            if ok, FeedbackDraft.load(from: defaults) == sent { FeedbackDraft.clear(in: defaults) }
            changed()
            guard let self else { return }
            self.reload()
            if ok {
                self.replyable = outcome == .sentReply
                self.loading = true
                self.text = ""; self.contact = ""
                self.loading = false
                self.status = .sent
            } else {
                self.status = .failed(Feedback.message(outcome))   // the text stays, and so does the draft
            }
        }
    }

    func again() { status = .idle; page = .write }
}

final class FeedbackWindow: NSWindow {
    let model: FeedbackModel

    init(model: FeedbackModel) {
        self.model = model
        super.init(contentRect: NSRect(x: 0, y: 0, width: 420, height: FeedbackView.height),
                   styleMask: [.titled, .closable], backing: .buffered, defer: false)
        appearance = NSAppearance(named: .aqua)   // drawn light like Settings, also in Dark Mode
        title = L("噜噜桌宠 · 意见反馈")
        isReleasedWhenClosed = false
        setLuluLevel(.normal)
        // a reply counts as read only once the window can actually be seen (not covered, not on another space)
        NotificationCenter.default.addObserver(self, selector: #selector(occlusionChanged),
                                               name: NSWindow.didChangeOcclusionStateNotification, object: self)
        contentView = NSHostingView(rootView: FeedbackView(model: model))
        setContentSize(NSSize(width: 420, height: FeedbackView.height))
        center()
    }

    @objc private func occlusionChanged() { model.reload() }

    func show() {
        defer { model.reload(); model.refresh() }
        if Offscreen.enabled { orderFront(nil); return }
        DockPresence.shared.acquire("feedback")
        NSApp.activate()
        makeKeyAndOrderFront(nil)
    }

    override func close() {
        super.close()
        DockPresence.shared.release("feedback")
    }
}

private struct FeedbackView: View {
    @ObservedObject var model: FeedbackModel
    static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)
    /// The English texts wrap to more lines; at 440 the send button would be cut off.
    static var height: CGFloat { L10n.language == "zh" ? 440 : 480 }
    private static let ok = Color(red: 0.36, green: 0.62, blue: 0.38)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text("💬").font(.system(size: 26))
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("意见反馈")).font(.system(size: 17, weight: .bold, design: .rounded))
                    Text(L("遇到问题、想要的功能、想夸夸，都可以告诉作者")).font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                switcher
            }
            switch model.page {
            case .write: if model.status == .sent { thanks } else { form }
            case .list: list
            case .thread(let secret): thread(secret)
            }
        }
        .padding(22)
        .frame(width: 420, height: Self.height, alignment: .top)
        .tint(Self.accent)
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("", selection: $model.category) {
                ForEach(FeedbackCategory.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            ZStack(alignment: .topLeading) {
                TextEditor(text: $model.text)
                    .font(.system(size: 13, design: .rounded))
                    .scrollContentBackground(.hidden)
                    .padding(6)
                if model.text.isEmpty {
                    Text(model.category.placeholder)
                        .font(.system(size: 13, design: .rounded))
                        .foregroundStyle(Color(white: 0.6))
                        .padding(.horizontal, 11).padding(.vertical, 6)
                        .allowsHitTesting(false)
                }
            }
            .frame(height: 150)
            .background(RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: .textBackgroundColor)))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.gray.opacity(0.35), lineWidth: 1))
            .disabled(model.status == .sending)
            HStack {
                Spacer()
                Text(verbatim: "\(model.count) / \(Feedback.maxText)")
                    .font(.system(size: 11, design: .rounded).monospacedDigit())
                    .foregroundStyle(model.count > Feedback.maxText ? Color.red : Color.secondary)
            }
            .padding(.top, -6)
            VStack(alignment: .leading, spacing: 4) {
                Text(L("联系方式（选填，比如小红书昵称 / 邮箱）")).font(.system(size: 12, weight: .semibold, design: .rounded))
                Text(L("作者的回复会出现在这里；想让作者在别的地方找你时再填。"))
                    .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                TextField(L("比如小红书昵称 / 邮箱"), text: $model.contact)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12, design: .rounded))
                    .disabled(model.status == .sending)
            }
            Text(model.sentAlong)
                .font(.system(size: 11, design: .rounded))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack(spacing: 10) {
                statusLine
                Spacer(minLength: 0)
                Button(model.status == .sending ? L("发送中…") : L("发送")) { model.send() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!model.canSend)
            }
        }
    }

    @ViewBuilder private var statusLine: some View {
        switch model.status {
        case .sending:
            Text(L("正在发送…")).font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary)
        case .failed(let msg):
            Text(msg).font(.system(size: 12, weight: .semibold, design: .rounded)).foregroundStyle(Color(red: 0.8, green: 0.25, blue: 0.2))
        default:
            EmptyView()
        }
    }

    private var thanks: some View {
        VStack(spacing: 10) {
            Spacer()
            Text("🥰").font(.system(size: 40))
            Text(Feedback.message(model.replyable ? .sentReply : .sent))
                .font(.system(size: 17, weight: .bold, design: .rounded)).foregroundStyle(Self.ok).multilineTextAlignment(.center)
            if !model.replyable { Text(L("作者会看到的～")).font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary) }
            Button(L("再写一条")) { model.again() }.controlSize(.small).padding(.top, 4)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: §51 「我的反馈」

extension FeedbackView {
    private var red: Color { Color(red: 0.8, green: 0.25, blue: 0.2) }

    /// Top right: to 「我的反馈」 and back. Nothing until something repliable was sent.
    @ViewBuilder var switcher: some View {
        if model.page != .write {
            Button(L("写一条")) { model.page = .write }.controlSize(.small)
        }
        if !model.threads.list.isEmpty, model.page != .list {
            Button { model.page = .list } label: {
                HStack(spacing: 4) {
                    Text(model.page == .write ? L("我的反馈") : L("‹ 我的反馈"))
                    if model.threads.list.contains(where: \.isUnread) { Circle().fill(red).frame(width: 7, height: 7) }
                }
            }
            .controlSize(.small)
        }
    }

    private static func day(_ ms: Double) -> String {
        let c = Calendar.current.dateComponents([.month, .day], from: Date(timeIntervalSince1970: ms / 1000))
        return L("{m} 月 {d} 日", ["m": c.month ?? 0, "d": c.day ?? 0])
    }

    var list: some View {
        ScrollView {
            VStack(spacing: 8) {
                ForEach(model.threads.list) { t in
                    Button { model.page = .thread(t.secret) } label: {
                        HStack(spacing: 8) {
                            Text(String(t.category.label.prefix(1)))
                            Text(verbatim: t.text.replacingOccurrences(of: "\n", with: " ")).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(Self.day(t.ts)).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                            if t.isUnread { Circle().fill(red).frame(width: 8, height: 8).accessibilityLabel(L("有新回复")) }
                        }
                        .font(.system(size: 12.5, design: .rounded))
                        .padding(10)
                        .background(RoundedRectangle(cornerRadius: 8).stroke(Color.gray.opacity(0.35), lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(1)
        }
    }

    /// Plain text; only the author's https://app.richzlulupet.com/ addresses are links.
    private static func rich(_ text: String) -> AttributedString {
        var out = AttributedString()
        for part in FeedbackThreads.linkParts(text) {
            var piece = AttributedString(part.text)
            if let link = part.link { piece.link = link; piece.underlineStyle = .single }
            out += piece
        }
        return out
    }

    private func message(_ from: String, _ ts: Double, _ text: String) -> some View {
        let author = from == "author"
        return HStack {
            if !author { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: "\(author ? L("作者") : L("你")) · \(Self.day(ts))").font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                Text(author ? Self.rich(text) : AttributedString(text))
                    .font(.system(size: 13, design: .rounded))
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(9)
            .background(RoundedRectangle(cornerRadius: 8).fill(author ? Self.accent.opacity(0.14) : Color.gray.opacity(0.1)))
            if author { Spacer(minLength: 40) }
        }
    }

    @ViewBuilder func thread(_ secret: String) -> some View {
        if let t = model.threads.list.first(where: { $0.secret == secret }) {
            VStack(alignment: .leading, spacing: 8) {
                ScrollView {
                    VStack(spacing: 8) {
                        message("user", t.ts, t.text)
                        ForEach(Array(t.messages.enumerated()), id: \.offset) { _, m in message(m.from, m.ts, m.text) }
                        if t.messages.isEmpty {
                            Text(t.isUnconfirmed ? L("还没确认发出去。同样的内容再发一次，不会重复。") : L("还没有回复。作者回复后会显示在这里。")).font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary)
                        }
                    }
                }
                .defaultScrollAnchor(.bottom)
                TextField(L("想再说点什么？"), text: $model.answer, axis: .vertical)
                    .lineLimit(2...4)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12, design: .rounded))
                    .disabled(model.answering || t.isUnconfirmed)
                if model.sureDelete {
                    Text(L("只删这台设备上的（中转上的 180 天后自动删除），之后收不到回复了"))
                        .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                }
                HStack(spacing: 10) {
                    Button(model.sureDelete ? L("再点一次删除") : L("删除这台设备上的记录")) {
                        if model.sureDelete { model.deleteThread(secret) } else { model.sureDelete = true }
                    }
                    .buttonStyle(.link)
                    .font(.system(size: 11, design: .rounded))
                    Spacer(minLength: 0)
                    if let s = model.answerStatus {
                        Text(s).font(.system(size: 12, design: .rounded)).foregroundStyle(model.answerFailed ? red : Color.secondary)
                    }
                    Button(L("发送")) { model.followup() }
                        .buttonStyle(.borderedProminent)
                        .disabled(model.answering || t.isUnconfirmed || model.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
