import CoreGraphics

/// Multi-pair phase 3: the panel opened by double-clicking the pet (传话 | 记录 | 小工具 | 设置). Its 「设置」 tab hosts
/// the full Settings: wider, sized by the settings content, and sticky like a pinned panel.
public enum ComposeLayout {
    /// Today's card width (传话 / 记录 / 小工具).
    public static let panelWidth: CGFloat = 296
    /// `SettingsView`'s own width (it pads itself 22 pt), so the card has no horizontal padding on 设置.
    public static let settingsWidth: CGFloat = 420
    /// Room the settings panel leaves on screen around the 通用 page's scroll area (header, 保存 row, footer, margins).
    static let settingsChrome: CGFloat = 270

    public static func contentWidth(onSettings: Bool) -> CGFloat { onSettings ? settingsWidth : panelWidth }

    /// New frame after a size change: top edge kept; the edge nearer the pet kept (panel left of the pet → maxX kept,
    /// else minX kept); then clamped 4 pt inside `visible` on both axes.
    public static func refit(frame: CGRect, size: CGSize, anchor: CGRect, visible: CGRect) -> CGRect {
        let leftOfPet = frame.midX < anchor.midX
        var x = leftOfPet ? frame.maxX - size.width : frame.minX
        var y = frame.maxY - size.height
        x = min(max(x, visible.minX + 4), visible.maxX - size.width - 4)
        y = min(max(y, visible.minY + 4), visible.maxY - size.height - 4)
        return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }

    /// 设置 behaves like pinned: an outside click / losing key (an alert, a sheet) never closes it.
    public static func closesOnOutsideClick(onSettings: Bool, pinned: Bool) -> Bool { !onSettings && !pinned }

    /// Unsaved 设置 edits (a dirty draft) keep the panel open on every tab: an outside click / losing key never closes it
    /// (the Settings window never closes by itself either). A clean draft: as `closesOnOutsideClick(onSettings:pinned:)`.
    public static func closesOnOutsideClick(onSettings: Bool, pinned: Bool, settingsDirty: Bool) -> Bool {
        !settingsDirty && closesOnOutsideClick(onSettings: onSettings, pinned: pinned)
    }

    /// After a send, 去找TA or 偷看 the panel closes, unless it holds unsaved 设置 edits.
    public static func closesAfterAction(settingsDirty: Bool) -> Bool { !settingsDirty }

    /// The header is one line: the title, then the pills 「传话 | 记录 | 小工具 | 设置」 (a dot on 「设置」 while its draft has
    /// unsaved edits, why the panel stays open). The pills are 11 pt with 6 pt sides so the four of them leave the title
    /// its room on the 296-wide card.
    public static var settingsPillTitle: String { L("设置") }
    public static let pillFontSize: CGFloat = 11
    public static let pillPadding: CGFloat = 6
    /// 「记录」's title: 「噜妹的记录」 for a name of at most `historyTitleNameMax` characters, else the name alone (the
    /// switcher / chat say the rest).
    public static let historyTitleNameMax = 3
    public static func historyTitle(name: String) -> String {
        name.count <= historyTitleNameMax ? L("{name}的记录", ["name": name]) : name
    }
    /// 「记录」's title tooltip: always the whole 「<name>的记录」, whatever the header could show.
    public static func historyTitleHelp(name: String) -> String { L("{name}的记录", ["name": name]) }

    /// The header title is 13 pt bold. A title too long for its room (a long name) first shrinks, but never below
    /// `titleMinFontSize` (12 pt: still a size step above the 11 pt pills), then is cut in the middle (「小可爱…宝贝」, so
    /// both ends of a name stay readable); its tooltip has the whole title.
    public static let titleFontSize: CGFloat = 13
    public static let titleMinFontSize: CGFloat = 12
    public static var titleMinScale: CGFloat { titleMinFontSize / titleFontSize }
    /// Its tooltip and accessibility label.
    public static func settingsPillHelp(dirty: Bool) -> String { dirty ? L("设置 · 有改动还没保存（保存后才会自动收起）") : L("设置") }

    /// Esc may be ending a shortcut recording on 设置: it never closes the panel there.
    public static func closesOnEsc(onSettings: Bool) -> Bool { !onSettings }

    /// Settings opens in the panel only while the pet is on screen, and never when forced into the window.
    public static func settingsInPanel(force: Bool, petOnScreen: Bool) -> Bool { !force && petOnScreen }

    /// The 通用 page's scroll height cap inside the panel.
    public static func maxSettingsHeight(visibleHeight: CGFloat) -> CGFloat { max(320, visibleHeight - settingsChrome) }
}
