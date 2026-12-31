import LuluCore
import SwiftUI

struct CustomRemindersView: View {
    @ObservedObject var model: ToolsPrefsModel
    @Environment(\.dismiss) private var dismiss
    @State private var editing: CustomReminder?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let editing {
                let existing = model.customReminders.contains { $0.id == editing.id }
                CustomReminderEditor(reminder: editing, isNew: !existing,
                                     cancel: { self.editing = nil }, save: { save($0, schedule: $1, enabled: $2, id: editing.id) },
                                     delete: {
                                         model.customReminders.removeAll { $0.id == editing.id }
                                         self.editing = nil
                                     })
            } else {
                Text(L("自定义提醒")).font(.headline)
                Text(model.customRemindersSynced
                     ? L("到点桌宠会冒气泡提醒你。和你在网页版 / Windows / 手机上的自定义提醒同步。同一次提醒只在你正在用的那台设备上出现，在哪台点了「完成了」「等会儿」，别的设备也跟着收起。桌宠藏起来、全屏或 Mac 睡着时先不打扰，回来后补一次；错过超过 2 小时的就不补了。")
                     : L("到点桌宠会冒气泡提醒你。一个人模式：只在这台 Mac 上。桌宠藏起来、全屏或 Mac 睡着时先不打扰，回来后补一次；错过超过 2 小时的就不补了。"))
                    .font(.footnote).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if model.customReminders.isEmpty {
                    Text(L("还没有自定义提醒")).foregroundStyle(.secondary)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 12) {
                            ForEach(model.customReminders) { reminder in
                                HStack {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(reminder.title).fontWeight(.medium)
                                        Text(summary(reminder))
                                            .font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Button(L("编辑…")) { editing = reminder }
                                        .accessibilityLabel(L("编辑{title}", ["title": reminder.title]))
                                }
                            }
                        }
                        .padding(.trailing, 8)
                    }
                    .frame(height: 210)
                }
                HStack {
                    Button(L("添加提醒…")) {
                        editing = CustomReminder(title: "", schedule: .interval(minutes: 60), anchor: .now)
                    }
                    .disabled(model.customReminders.count >= CustomReminder.maxCount)
                    if model.customReminders.count >= CustomReminder.maxCount {
                        Text(L("最多 {max} 条", ["max": CustomReminder.maxCount])).font(.footnote).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(L("完成")) { dismiss() }.keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(20)
        .frame(width: 380)
        .onAppear { model.refreshCustomReminders() }
    }

    private func summary(_ reminder: CustomReminder) -> String {
        let schedule: String
        switch reminder.schedule {
        case .interval(let minutes): schedule = L("每隔 {n} 分钟", ["n": minutes])
        case .daily(let minutes): schedule = L("每天 {times}", ["times": minutes.map(EyeDrops.formatTime).joined(separator: L10n.language == "zh" ? "、" : ", ")])
        }
        return reminder.anchor == nil ? L("已暂停 · {schedule}", ["schedule": schedule]) : schedule
    }

    private func save(_ title: String, schedule: CustomReminder.Schedule, enabled: Bool, id: UUID) {
        var reminders = model.customReminders
        let now = Date()
        if let index = reminders.firstIndex(where: { $0.id == id }) {
            reminders[index] = reminders[index].edited(title: title, schedule: schedule, enabled: enabled, at: now)   // stamped by the controller
        } else {
            reminders.append(CustomReminder(id: id, title: title, schedule: schedule, anchor: enabled ? now : nil))
        }
        model.customReminders = reminders
        editing = nil
    }
}

private struct CustomReminderEditor: View {
    private enum Mode { case interval, daily }

    let isNew: Bool
    let cancel: () -> Void
    let save: (String, CustomReminder.Schedule, Bool) -> Void
    let delete: () -> Void
    @State private var title: String
    @State private var mode: Mode
    @State private var interval: String
    @State private var dailyTimes: String
    @State private var enabled: Bool
    @State private var confirmDelete = false

    init(reminder: CustomReminder, isNew: Bool, cancel: @escaping () -> Void,
         save: @escaping (String, CustomReminder.Schedule, Bool) -> Void, delete: @escaping () -> Void) {
        self.isNew = isNew
        self.cancel = cancel
        self.save = save
        self.delete = delete
        _title = State(initialValue: reminder.title)
        _enabled = State(initialValue: reminder.anchor != nil)
        switch reminder.schedule {
        case .interval(let minutes):
            _mode = State(initialValue: .interval)
            _interval = State(initialValue: String(minutes))
            _dailyTimes = State(initialValue: "")
        case .daily(let minutes):
            _mode = State(initialValue: .daily)
            _interval = State(initialValue: "60")
            _dailyTimes = State(initialValue: minutes.map(EyeDrops.formatTime).joined(separator: ", "))
        }
    }

    private var schedule: CustomReminder.Schedule? {
        switch mode {
        case .interval:
            guard let minutes = Int(interval.trimmingCharacters(in: .whitespaces)),
                  CustomReminder.Schedule.intervalRange.contains(minutes) else { return nil }
            return .interval(minutes: minutes)
        case .daily:
            guard let minutes = CustomReminder.Schedule.parseDailyTimes(dailyTimes) else { return nil }
            return .daily(minutes: minutes)
        }
    }

    var body: some View {
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let titleTooLong = trimmedTitle.count > CustomReminder.titleLimit
        Text(isNew ? L("添加提醒") : L("编辑提醒")).font(.headline)
        TextField(L("提醒名称"), text: $title, prompt: Text(L("例如：休息一下")))
        if titleTooLong {
            Text(L("名称最多 {max} 个字（现在 {n} 个）。", ["max": CustomReminder.titleLimit, "n": trimmedTitle.count]))
                .font(.footnote).foregroundStyle(.red)
        }
        Picker(L("提醒方式"), selection: $mode) {
            Text(L("按间隔")).tag(Mode.interval)
            Text(L("每天定时")).tag(Mode.daily)
        }
        .pickerStyle(.segmented)
        if mode == .interval {
            TextField(L("间隔分钟数"), text: $interval, prompt: Text(L("例如：45")))
            Text(L("每隔 N 分钟（从开启或修改时算起），输入 1 到 {max} 分钟。", ["max": CustomReminder.Schedule.intervalRange.upperBound]))
                .font(.footnote).foregroundStyle(.secondary)
        } else {
            TextField(L("每天的提醒时间"), text: $dailyTimes, prompt: Text("10:00, 12:00, 16:00"))
            Text(L("按这台 Mac 的时间、24 小时制填写；多个时间用逗号分隔（最多 {max} 个），例如 10:00, 12:00, 16:00。", ["max": CustomReminder.Schedule.maxDailyTimes]))
                .font(.footnote).foregroundStyle(.secondary)
        }
        Toggle(L("启用提醒"), isOn: $enabled)
        HStack {
            if !isNew {
                Button(L("删除…"), role: .destructive) { confirmDelete = true }
                    .confirmationDialog(L("删除这条提醒？"), isPresented: $confirmDelete, titleVisibility: .visible) {
                        Button(L("删除"), role: .destructive, action: delete)
                    }
            }
            Spacer()
            Button(L("取消"), action: cancel).keyboardShortcut(.cancelAction)
            Button(L("保存")) {
                guard let schedule, !trimmedTitle.isEmpty, !titleTooLong else { return }
                save(trimmedTitle, schedule, enabled)
            }
            .keyboardShortcut(.defaultAction)
            .disabled(schedule == nil || trimmedTitle.isEmpty || titleTooLong)
        }
    }
}
