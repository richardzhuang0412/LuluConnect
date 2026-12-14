import AppKit
import Combine
import LuluCore
import SwiftUI

/// The Settings page shown, shared by a session's `SettingsView` and its host (kept across `reload`).
@MainActor
final class SettingsNav: ObservableObject {
    @Published var page: SettingsPage
    init(page: SettingsPage) { self.page = page }
}

/// Multi-pair phase 3: one open Settings — the 通用 draft, the shortcut / sound prefs model and the page — owning one
/// `SettingsView`. A host (the standalone `SettingsWindow`, later the panel's 「设置」 tab) shows `rootView`, refits on
/// `onFit` and swaps in the new view on `onRootChanged`.
@MainActor
final class SettingsSession {
    /// 「保存」 on the 通用 page (whoever sets this also closes the host afterwards).
    var onSave: ((AppConfig) -> Bool)?
    /// The page or its height changed: the host refits.
    var onFit: (() -> Void)?
    /// `reload` built a new view: the host shows the new `rootView`.
    var onRootChanged: (() -> Void)?
    /// `isDirty` flipped (the 通用 draft was edited, put back, saved or reloaded).
    var onDirtyChanged: (() -> Void)?

    /// The 通用 draft differs from what it started from or was last saved as (shortcuts, sound and the other pages
    /// apply at once and are never dirty). A 模式 / 我的角色 change the app applied at once is saved, so it is not dirty.
    var isDirty: Bool {
        guard let draft, let baseline else { return false }
        return draft.config != baseline
    }

    private(set) var rootView = AnyView(EmptyView())
    var page: SettingsPage { nav.page }

    private let nav: SettingsNav
    private let defaultRole: Role
    private let maxGeneralHeight: CGFloat?
    private var prefsModel: ShortcutPrefsModel?
    private var draft: PairingDraft?
    /// `draft.config` when the draft was built or last saved.
    private var baseline: AppConfig?
    private var lastDirty = false
    private var draftWatch: AnyCancellable?
    /// Bumped per build, so a host that keeps its SwiftUI tree still gets a fresh draft after `reload`.
    private var generation = 0

    /// `warning` (e.g. why the connection failed) is shown as a soft banner at the top. `maxGeneralHeight`: the 通用
    /// page's scroll height cap (nil = the screen's height minus room for the window chrome).
    init(initial: AppConfig?, defaultRole: Role, warning: String?, prefs: SettingsWindow.Prefs,
         page: SettingsPage, maxGeneralHeight: CGFloat? = nil) {
        self.nav = SettingsNav(page: page)
        self.defaultRole = defaultRole
        self.maxGeneralHeight = maxGeneralHeight
        build(initial: initial, warning: warning, prefs: prefs)
    }

    /// Switches the page in place: the draft is kept.
    func show(page: SettingsPage) { nav.page = page }

    /// Multi-pair: the current pair (or the number of pairs) changed while Settings is open. The 通用 page edits the
    /// current pair, so it starts again from that pair's config (an edit of the old one is dropped, never saved onto
    /// another pair); the page shown stays.
    func reload(initial: AppConfig?, warning: String?, prefs: SettingsWindow.Prefs) {
        prefsModel?.cancelRecording()
        build(initial: initial, warning: warning, prefs: prefs)
        onRootChanged?()
    }

    /// The 声音 menu changed a setting while Settings is open.
    func refreshSound(enabled: Bool, volume: Float, bgm: Bool) {
        prefsModel?.refreshSound(enabled: enabled, volume: volume, bgm: bgm)
    }

    /// Settings goes away: a shortcut being recorded is cancelled (the global hotkeys come back). Safe to call twice.
    func close() { prefsModel?.cancelRecording() }

    private func noteDirty() {
        let d = isDirty
        guard d != lastDirty else { return }
        lastDirty = d
        onDirtyChanged?()
    }

    /// Hidden test hook (`settings record`): 通用's 传话 shortcut box clicked (recording; the hotkeys are released).
    func demoStartRecording() { prefsModel?.startRecording(.compose) }

    /// Hidden test hook (`panel edit`): an edit of the 通用 draft (its database URL), as typing into the field would.
    func demoEditDraft() { draft?.databaseURL += "https://e2e.invalid" }
    /// Hidden test hook (`panel edit taken <i>`): the 通用 draft's pair code set to another pair's (保存 is refused).
    func demoUsePairCode(of other: AppConfig) {
        guard let draft else { return }
        if draft.isHosted { draft.hostedCode = other.pairCode } else { draft.pairCode = other.pairCode; draft.databaseURL = other.databaseURL }
    }
    /// Hidden test hook (`panel save`): 「保存」 on the 通用 page.
    func demoSave() { draft.map { save($0.config) } }

    /// 「保存」: the draft is clean again, then the host saves it (and closes on success). A save the host refused (a
    /// removal in flight, a code already in use) leaves the edits unsaved: the 「设置」 dot stays, the panel stays open.
    private func save(_ config: AppConfig) {
        let before = baseline
        baseline = config   // clean while the host closes after a save
        guard onSave?(config) ?? true else { baseline = before; return }
        noteDirty()
    }

    /// 模式 / 我的角色 picked and applied at once (the whole 通用 config is saved): the draft is clean again. Only when
    /// the app applied it: a refused change stays unsaved (dirty).
    private func applied(_ config: AppConfig) {
        baseline = config
        noteDirty()
    }

    /// 我的角色 applied to every pair at once: the character (and a couple's seat) is saved, the rest of the draft is not.
    private func characterApplied() {
        guard let now = draft?.config else { return }
        baseline?.character = now.character
        baseline?.role = now.role
        noteDirty()
    }

    /// Hidden test hook: what 复制 next to the pair code does.
    func demoCopyCode() { draft?.copyCode() }
    /// `--demo-settings-edit-code S`: 「改配对码…」 (the full code field with 生成 / 粘贴 / 复制).
    func demoEditCode() { draft?.editingCode = true }
    /// Hidden `--demo-settings-character`: pick 我的角色 as a click on the segmented control would.
    func demoPickCharacter(_ c: PetCharacter) { draft?.character = c }

    private func build(initial: AppConfig?, warning: String?, prefs: SettingsWindow.Prefs) {
        let model = ShortcutPrefsModel(prefs)
        prefsModel = model
        let draft = PairingDraft(initial: initial, defaultRole: defaultRole)
        self.draft = draft
        baseline = draft.config
        draftWatch = draft.objectWillChange.sink { [weak self] _ in
            DispatchQueue.main.async { self?.noteDirty() }   // objectWillChange: the new value lands after this call
        }
        noteDirty()
        generation += 1
        let view = SettingsView(
            draft: draft,
            warning: warning,
            firstLaunch: initial?.isComplete != true,
            nav: nav,
            maxGeneralHeight: maxGeneralHeight,
            prefs: model,
            tools: prefs.tools.map { ToolsPrefsModel($0) },
            stickers: prefs.stickers,
            storage: prefs.storage,
            group: prefs.group,
            pairs: prefs.pairs,
            soloAllowed: prefs.soloAllowed,
            setCharacter: prefs.setCharacter.map { set in
                { [weak self] c in
                    let applied = set(c)
                    if applied { self?.characterApplied() }
                    return applied
                }
            },
            applyMode: { [weak self] cfg in
                if prefs.applyMode(cfg) { self?.applied(cfg) }
            },
            confirmSeatMove: prefs.confirmSeatMove,
            city: prefs.city,
            deleteHostedData: prefs.deleteHostedData,
            openFeedback: prefs.openFeedback,
            openWardrobe: prefs.openWardrobe,
            onPageChange: { [weak self] in self?.onFit?() },
            onSave: { [weak self] config in self?.save(config) }
        )
        rootView = AnyView(view.id(generation))
    }
}

extension SettingsPage {
    /// The page Settings opens on by default: the hidden `--demo-settings-*` page flags (snapshots), else 通用.
    static var demoInitial: SettingsPage {
        SettingsWindow.demoStickersPage ? .stickers : SettingsWindow.demoToolsPage ? .tools
            : SettingsWindow.demoStoragePage ? .storage : SettingsWindow.demoPairsPage ? .pairs : .general
    }
}
