import AppKit
import LuluCore
import LuluSync
import SwiftUI

/// Settings 「群」: create (噜噜中转 or 自己的 Firebase), join by pasting a G1 code (as a new member, or 「我已经在群里，是 X」
/// for a second device), my profile (nickname, 噜噜 / 噜妹, colour of 8, outfit), members, rename, 换新群码, leave,
/// 删除我们群的数据. The code is masked like pair codes.
@MainActor
final class GroupSettingsModel: ObservableObject {
    struct Row: Identifiable, Equatable { var id: String; var nick: String; var color: Int; var online: Bool; var mine: Bool; var outfit: String }

    private weak var controller: GroupController?

    @Published var inGroup = false
    @Published var name = ""
    @Published var code = ""
    @Published var showCode = false
    @Published var serverLine = ""
    @Published var members: [Row] = []
    @Published var status: String?
    @Published var busy = false
    @Published var message: String?

    // My profile (create / join / edit)
    @Published var nick = ""
    @Published var character: PetCharacter = .lulu
    @Published var color = 0
    @Published var outfit = ""

    // Create
    @Published var server: ServerKind = .hosted
    @Published var databaseURL = ""
    @Published var newName = ""
    // Join
    @Published var invite = ""
    @Published var peekName: String?
    @Published var peekMembers: [GroupMember] = []
    @Published var peeked = false
    @Published var renameDraft = ""

    init(controller: GroupController) { self.controller = controller }

    func outfits(_ c: PetCharacter) -> [(id: String, label: String)] {
        guard let ctl = controller, let role = Role(rawValue: c.rawValue) else { return [] }
        let labels = ctl.env.sprites.labels(for: role), trials = ctl.env.sprites.trials(for: role)
        // v0.28 trial outfits last, marked 试玩 (like 选择造型 → 试玩造型).
        return ctl.env.sprites.regularOutfits(for: role).map { ($0, L(labels[$0] ?? $0)) }
            + ctl.env.sprites.outfits(for: role).filter(trials.contains).map { ($0, L(labels[$0] ?? $0) + L("（试玩）")) }
    }

    func refresh() {
        guard let ctl = controller else { return }
        inGroup = ctl.inGroup
        if let c = ctl.config {
            name = ctl.groupName
            code = c.code
            serverLine = c.server == .hosted ? L("噜噜中转（端到端加密）") : L("自己的 Firebase：{databaseURL}", ["databaseURL": c.databaseURL ?? ""])
            if !busy {
                nick = c.profile.nick
                character = c.profile.character
                color = c.profile.color
                outfit = c.profile.outfit ?? outfits(c.profile.character).first?.id ?? ""
            }
            let ch = ctl.channel
            let online = Set(ch?.onlineSlots() ?? [])
            members = (ch?.members.values.sorted { $0.slot < $1.slot } ?? []).map {
                Row(id: $0.slot, nick: $0.nick, color: $0.color, online: online.contains($0.slot) || $0.slot == c.slot, mine: $0.slot == c.slot,
                    outfit: $0.outfit ?? "")
            }
            switch ch?.state {
            case .closed?: status = L("这个群换了新群码，问问朋友要新码")
            case .removed(let r)?: status = r
            case .problem(let p)?: status = p
            case .offline?: status = (ch?.trouble ?? .unreachable).loungeNote   // v0.26: the real reason
            default: status = nil
            }
        } else {
            code = ""
            members = []
            status = nil
            if nick.isEmpty { nick = "我" }   // i18n-ignore: stored and sent to the group
            if outfit.isEmpty { outfit = outfits(character).first?.id ?? "" }
        }
    }

    var profile: GroupProfile {
        GroupProfile(nick: GroupProfile.cleanNick(nick), character: character, color: GroupColors.clamp(color), outfit: outfit.isEmpty ? nil : outfit)
    }

    /// 「已经有 2 只经典噜噜啦，要不要换个造型？」
    var sameLookHint: String? {
        let same = peekMembers.filter { $0.character == character && ($0.outfit ?? "") == outfit }.count
        guard same >= 1 else { return nil }
        let label = outfits(character).first { $0.id == outfit }?.label ?? outfit
        return L("已经有 {same} 只{label}{character}啦，要不要换个造型？", ["same": same, "label": label, "character": character.displayName])
    }

    private func run(_ work: @escaping () async throws -> String?) {
        busy = true
        message = nil
        Task { @MainActor in
            do { message = try await work() }
            catch let e as GroupSetup.Failure {
                switch e {
                case .full: message = L("这个群满了（最多 8 人）")
                case .closed: message = L("这个群换了新群码，问问朋友要新码")
                case .bad(let s): message = s
                }
            } catch {
                message = GroupClient.problem(error, server: server) ?? L("没成功，等会儿再试")
            }
            busy = false
            refresh()
        }
    }

    func create() {
        guard let ctl = controller else { return }
        let p = profile, s = server, url = databaseURL.trimmingCharacters(in: .whitespaces), n = newName.trimmingCharacters(in: .whitespaces)
        if s == .firebase, !(url.hasPrefix("https://") || url.hasPrefix("http://")) { message = L("填一下你们 Firebase 数据库的地址"); return }
        run {
            let cfg = try await GroupSetup.create(server: s, databaseURL: s == .firebase ? url : nil, profile: p, name: n.isEmpty ? nil : n,
                                                  app: ctl.env.appVersion(), defaults: ctl.env.store.defaults)
            ctl.adopt(cfg)
            return L("建好了！点「复制邀请」发到微信群")
        }
    }

    /// The pasted invite's code and server (a database URL in the text = 自己的 Firebase).
    private var parsedInvite: (code: String, server: ServerKind, url: String?)? {
        guard let p = GroupInvite.parse(invite) else { return nil }
        return (p.code, p.databaseURL == nil ? .hosted : .firebase, p.databaseURL)
    }

    func peek() {
        guard let ctl = controller else { return }
        guard let p = parsedInvite else { message = L("没找到群码（G1- 开头的 30 个字符）"); return }
        server = p.server
        run { [weak self] in
            let r = try await GroupSetup.peek(code: p.code, server: p.server, databaseURL: p.url, defaults: ctl.env.store.defaults)
            self?.peekName = r.name
            self?.peekMembers = r.members
            self?.peeked = true
            self?.color = GroupColors.firstFree(used: r.members.map(\.color))
            return r.members.count >= GroupSlot.maxMembers ? L("这个群满了（最多 8 人）") : nil
        }
    }

    func joinNew() {
        guard let ctl = controller, let p = parsedInvite else { return }
        let prof = profile
        run {
            let cfg = try await GroupSetup.join(code: p.code, server: p.server, databaseURL: p.url, profile: prof, app: ctl.env.appVersion(),
                                                defaults: ctl.env.store.defaults)
            ctl.adopt(cfg)
            return L("加入了！")
        }
    }

    /// 「我已经在群里，是 X」: this Mac becomes another device of that member (same slot, same claim key).
    func joinAs(_ m: GroupMember) {
        guard let ctl = controller, let p = parsedInvite,
              let cfg = GroupSetup.rejoin(code: p.code, server: p.server, databaseURL: p.url, as: m, name: peekName) else { return }
        ctl.adopt(cfg)
        message = L("这台 Mac 现在也是「{nick}」", ["nick": m.nick])
        refresh()
    }

    func saveProfile() {
        guard let ctl = controller else { return }
        let p = profile
        run { try await ctl.updateProfile(p); return L("改好了") }
    }

    func renameNow() {
        guard let ctl = controller else { return }
        let n = renameDraft.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        run { try await ctl.rename(n); return L("群名改好了") }
    }

    func copyInvite() {
        guard let c = controller?.config else { return }
        let pb = PairingDraft.pasteboard
        pb.clearContents()
        pb.setString(GroupInvite.text(code: c.code, server: c.server, databaseURL: c.databaseURL), forType: .string)
        message = L("邀请已复制，发到微信群就行")
    }

    private func confirm(_ title: String, _ text: String, ok: String) -> Bool {
        if DemoHooks.enabled { return true }
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.addButton(withTitle: ok)
        a.addButton(withTitle: L("取消"))
        return a.runLuluModal() == .alertFirstButtonReturn
    }

    func recode() {
        guard let ctl = controller, confirm(L("换新群码？"), L("会建一个新群（新码、新钥匙），旧码以后不能用。新码只发给还要留下的人。群记录里会写一行「你 换了群码」。"), ok: L("换新群码")) else { return }
        run {
            let code = try await ctl.recode()
            return L("新群码：{code}，点「复制邀请」私下发给要留下的人", ["code": GroupCode.masked(code)])
        }
    }

    func leave() {
        guard let ctl = controller, confirm(L("退出这个群？"), L("你的宠物会离开客厅；你发过的消息留在群里（显示成灰色名字）。"), ok: L("退出@@group")) else { return }
        run { try await ctl.leave(deleteLocal: false); return L("已经退出了") }
    }

    func deleteData() {
        guard let ctl = controller, confirm(L("删除我们群的数据？"), L("服务器上这个群的一切（消息、成员、在线状态）都会删掉，所有人都看不到了。不能恢复。"), ok: L("删除")) else { return }
        run { try await ctl.deleteGroupData(); return L("群的数据删掉了") }
    }
}

struct GroupSettingsPage: View {
    @ObservedObject var model: GroupSettingsModel
    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 14) {
                if model.inGroup { inGroup } else { noGroup }
                if let m = model.message { Text(m).font(.system(size: 12, design: .rounded)).foregroundStyle(Self.accent) }
            }
            .padding(.horizontal, 22).padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(width: 420, height: 520)
        .disabled(model.busy)
        .onAppear { model.refresh() }
    }

    private func section(_ title: String) -> some View {
        Text(title).font(.system(size: 13, weight: .bold, design: .rounded))
    }

    private var profileEditor: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(L("昵称")).frame(width: L10n.language == "zh" ? 44 : 68, alignment: .leading)
                TextField(L("≤ 8 个字"), text: $model.nick).textFieldStyle(.roundedBorder).frame(width: 150)
            }
            HStack {
                Text(L("角色")).frame(width: L10n.language == "zh" ? 44 : 68, alignment: .leading)
                Picker("", selection: $model.character) {
                    Text(L("噜噜")).tag(PetCharacter.lulu)
                    Text(L("噜妹")).tag(PetCharacter.lumei)
                }
                .pickerStyle(.segmented).labelsHidden().frame(width: 150)
                .onChange(of: model.character) { _, c in model.outfit = model.outfits(c).first?.id ?? "" }
            }
            HStack {
                Text(L("颜色")).frame(width: L10n.language == "zh" ? 44 : 68, alignment: .leading)
                ForEach(0..<GroupColors.hex.count, id: \.self) { i in
                    Circle().fill(Color(nsColor: LoungeStyle.member(i))).frame(width: 18, height: 18)
                        .overlay(Circle().stroke(Color.primary, lineWidth: model.color == i ? 2 : 0))
                        .onTapGesture { model.color = i }
                        .help(GroupColors.names[i])
                }
            }
            HStack {
                Text(L("造型@@one")).frame(width: L10n.language == "zh" ? 44 : 68, alignment: .leading)
                Picker("", selection: $model.outfit) {
                    ForEach(model.outfits(model.character), id: \.id) { o in Text(o.label).tag(o.id) }
                }
                .labelsHidden().frame(width: L10n.language == "zh" ? 150 : 190)
            }
            if let hint = model.sameLookHint { Text(hint).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary) }
        }
        .font(.system(size: 12, design: .rounded))
    }

    private var noGroup: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(L("群 = 2–8 个朋友，大家的宠物都在一个「客厅」小窗里，位置实时同步。你和 TA 的配对照旧，桌面上的宠物还是你们俩的。"))
                .font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            section(L("我在群里的样子"))
            profileEditor
            Divider()
            section(L("建一个群"))
            Picker("", selection: $model.server) {
                Text(L("噜噜中转")).tag(ServerKind.hosted)
                Text(L("自己的 Firebase")).tag(ServerKind.firebase)
            }
            .pickerStyle(.segmented).labelsHidden().frame(width: 260)
            Text(model.server == .hosted ? L("作者的服务器，消息端到端加密，服务器看不到内容。") : L("用你们自己的 Firebase（要先在规则里加 groups 段，见 docs/firebase-setup.md）。"))
                .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if model.server == .firebase {
                TextField("https://xxx-default-rtdb.firebaseio.com", text: $model.databaseURL).textFieldStyle(.roundedBorder)
            }
            HStack {
                TextField(L("群名（可以不填，≤ 12 字）"), text: $model.newName).textFieldStyle(.roundedBorder).frame(width: 200)
                Button(L("建群")) { model.create() }.demoAnchor("group-create")
            }
            Divider()
            section(L("加入朋友的群"))
            HStack {
                TextField(L("粘贴邀请（G1-…）"), text: $model.invite).textFieldStyle(.roundedBorder)
                Button(L("看看这个群")) { model.peek() }
            }
            if model.peeked {
                Text(model.peekName.map { L("「{name}」现在有 {peekMembersCount} 人", ["name": $0, "peekMembersCount": model.peekMembers.count]) }
                     ?? L("这个群现在有 {peekMembersCount} 人", ["peekMembersCount": model.peekMembers.count]))
                    .font(.system(size: 12, design: .rounded))
                Button(L("我是新成员，加入")) { model.joinNew() }.disabled(model.peekMembers.count >= GroupSlot.maxMembers)
                if !model.peekMembers.isEmpty {
                    Text(L("我已经在群里了（这是我的另一台设备），我是：")).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                    HStack {
                        ForEach(model.peekMembers, id: \.slot) { m in
                            Button(m.nick) { model.joinAs(m) }
                        }
                    }
                }
            }
        }
    }

    private var inGroup: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("🏠 \(model.name)").font(.system(size: 15, weight: .bold, design: .rounded))
                Spacer()
            }
            if let s = model.status { Text(s).font(.system(size: 12, design: .rounded)).foregroundStyle(.red) }
            HStack(spacing: 8) {
                Text(L("群码")).font(.system(size: 12, design: .rounded))
                Text(model.showCode ? model.code : GroupCode.masked(model.code)).font(.system(size: 12, design: .monospaced))
                Button(model.showCode ? L("隐藏") : L("显示")) { model.showCode.toggle() }
                Button(L("复制邀请")) { model.copyInvite() }
            }
            Text(model.serverLine).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
            Divider()
            section(L("成员（{membersCount}/8）", ["membersCount": model.members.count]))
            ForEach(model.members) { r in
                HStack(spacing: 6) {
                    Circle().fill(Color(nsColor: LoungeStyle.member(r.color))).frame(width: 9, height: 9)
                    Text(r.nick + (r.mine ? L("（我）") : "")).font(.system(size: 12, weight: r.mine ? .bold : .regular, design: .rounded))
                    Text(r.online ? L("在线") : L("不在")).font(.system(size: 11, design: .rounded)).foregroundStyle(r.online ? .green : .secondary)
                }
            }
            Divider()
            section(L("我在群里的样子"))
            profileEditor
            Button(L("保存我的资料")) { model.saveProfile() }
            Divider()
            HStack {
                TextField(L("新群名"), text: $model.renameDraft).textFieldStyle(.roundedBorder).frame(width: 160)
                Button(L("改群名")) { model.renameNow() }
            }
            Text(L("没有群主：谁都能改群名、换码，群记录里会写一行。")).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
            HStack {
                Button(L("换新群码…")) { model.recode() }
                Button(L("退出这个群…")) { model.leave() }
                Button(L("删除我们群的数据…")) { model.deleteData() }
            }
            Text(L("想让某个人离开群 = 换新群码，只把新码私下发给要留下的人。")).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// The 「群」 page on its own (🍊 → 群… when Settings is not open, and the test hooks).
@MainActor
enum GroupSettingsWindow {
    private static var window: NSWindow?

    @discardableResult
    static func show(model: GroupSettingsModel) -> NSWindow {
        if let w = window { w.orderFrontRegardless(); return w }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 520), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        w.title = L("噜噜桌宠 · 群")
        w.appearance = NSAppearance(named: .aqua)
        w.isReleasedWhenClosed = false
        w.setLuluLevel(.normal)
        w.contentView = NSHostingView(rootView: GroupSettingsPage(model: model).tint(Color(red: 0.91, green: 0.54, blue: 0.29)))
        w.center()
        if !Offscreen.enabled { NSApp.activate(ignoringOtherApps: true); w.makeKeyAndOrderFront(nil) } else { w.orderFrontRegardless() }
        window = w
        return w
    }
}
