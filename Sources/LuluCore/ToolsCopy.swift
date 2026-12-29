import Foundation

/// v0.11.3: one wording for the 小工具 explanations, shared by the compose panel's 小工具 tab, the 🍊 menu
/// (titles, tooltips, description lines) and the Settings 小工具 page, so they cannot drift apart.
public enum ToolsCopy {
    /// Whole minutes of a seconds value ("60").
    public static func minutes(_ seconds: TimeInterval) -> Int { Int((seconds / 60).rounded()) }

    public static func name(_ kind: ReminderKind) -> String { kind == .water ? L("喝水提醒") : L("站立提醒") }
    public static func emoji(_ kind: ReminderKind) -> String { kind == .water ? "💧" : "🧍" }

    /// 「喝水提醒 💧（每用电脑 60 分钟）」
    public static func menuTitle(_ kind: ReminderKind, interval: TimeInterval) -> String {
        let n = minutes(interval)
        return kind == .water ? L("喝水提醒 💧（每用电脑 {n} 分钟）", ["n": n]) : L("站立提醒 🧍（每用电脑 {n} 分钟）", ["n": n])
    }

    /// The full explanation (panel, tooltip, Settings).
    public static func explanation(_ kind: ReminderKind, interval: TimeInterval) -> String {
        let n = minutes(interval)
        return kind == .water
            ? L("开着的话，你用电脑累计满 {n} 分钟，宠物会跑出来提醒你喝水。点「喝了」记一杯；「等会儿」10 分钟后再提醒。离开电脑 5 分钟以上会重新计时；全屏或隐藏时先等等；勿扰、专注时照常提醒。", ["n": n])
            : L("开着的话，你用电脑累计满 {n} 分钟，宠物会跑出来提醒你起来动一动。点「好的」收到；「等会儿」10 分钟后再提醒。离开电脑 5 分钟以上会重新计时；全屏或隐藏时先等等；勿扰、专注时照常提醒。", ["n": n])
    }

    /// Short description line for the menu.
    public static func menuHint(_ kind: ReminderKind) -> String {
        kind == .water ? L("累计用电脑满间隔，宠物来提醒你喝水") : L("累计用电脑满间隔，宠物来提醒你起来动动")
    }

    public static var pomodoroHint: String { L("专注一段时间，到点宠物提醒你休息；专注中宠物安静（喝水、站立、眼药水提醒照常）") }

    /// 「25 分钟专注 / 5 分钟休息」
    public static func pomodoroDurations(_ c: PomodoroConfig) -> String {
        L("{focus} 分钟专注 / {rest} 分钟休息", ["focus": minutes(c.focus), "rest": minutes(c.shortBreak)])
    }

    /// Panel state line: 没在专注 / 专注中 还剩 N 分钟 / 已暂停 / 休息中 还剩 N 分钟.
    public static func pomodoroState(_ s: PomodoroState, now: TimeInterval) -> String {
        let left = s.remaining(now: now).map { max(1, Int(($0 / 60).rounded(.up))) } ?? 0
        switch s.phase {
        case .idle: return L("没在专注")
        case .focus: return s.isPaused ? L("已暂停（专注还剩 {n} 分钟）", ["n": left]) : L("专注中 还剩 {n} 分钟", ["n": left])
        case .shortBreak, .longBreak: return s.isPaused ? L("已暂停（休息还剩 {n} 分钟）", ["n": left]) : L("休息中 还剩 {n} 分钟", ["n": left])
        }
    }

    /// v0.13.1 the 小工具 tab's live line under a reminder: how much of this cycle is left.
    public static func cycleLine(_ kind: ReminderKind, _ status: ActiveTimeReminder.Status) -> String {
        let water = kind == .water
        func mins(_ t: TimeInterval) -> Int { max(1, Int((t / 60).rounded(.up))) }
        switch status {
        case .showing: return water ? L("正在提醒你喝水 ⏰") : L("正在提醒你起来动动 ⏰")
        case .snoozed(let left): return L("「等会儿」：{n} 分钟后再提醒", ["n": mins(left)])
        case .away: return L("你离开电脑了，回来后重新计时")
        case .waiting: return L("到点啦，等宠物出来就提醒")
        case .counting(let left):
            if left <= 0 { return water ? L("马上提醒你喝水") : L("马上提醒你起来动动") }
            return water ? L("还差约 {n} 分钟提醒你喝水（只算用电脑的时间）", ["n": mins(left)]) : L("还差约 {n} 分钟提醒你起来动动（只算用电脑的时间）", ["n": mins(left)])
        }
    }
}
