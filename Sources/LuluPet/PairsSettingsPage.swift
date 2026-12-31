import AppKit
import LuluCore
import SwiftUI

/// Settings 「配对」 (multi-pair phase 1): every pair of this profile (name / alias, 情侣 / 朋友, server, online), with
/// 设为当前, 改备注… and 解除…, and 添加配对… (at most `PairsState.maxPairs`). The app owns the model and refreshes
/// `rows` whenever the list, the current pair or someone's presence changes.
@MainActor
final class PairsSettingsModel: ObservableObject {
    struct Row: Identifiable, Equatable {
        var id: String
        var name: String
        var alias: String?
        var modeTitle: String     // 情侣 / 朋友
        var serverTitle: String   // 噜噜中转 / 自己的数据库
        var online: Bool?
        var isCurrent: Bool
        var isPrimary: Bool
    }

    struct Actions {
        var makeCurrent: (String) -> Void
        var setAlias: (String?, String) -> Void
        var remove: (String) -> Void
        var add: () -> Void
    }

    @Published var rows: [Row] = []
    private let actions: Actions

    init(actions: Actions) { self.actions = actions }

    var canAdd: Bool { rows.count < PairsState.maxPairs }

    func makeCurrent(_ id: String) { actions.makeCurrent(id) }
    func remove(_ id: String) { actions.remove(id) }
    func add() { actions.add() }

    /// 改备注…: a small alert with the alias in a text field (empty = back to the partner's character name).
    func rename(_ id: String) {
        guard let row = rows.first(where: { $0.id == id }) else { return }
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 220, height: 24))
        field.stringValue = row.alias ?? ""
        field.placeholderString = L("最多 {aliasMaxLength} 个字，空着就用角色名", ["aliasMaxLength": PairsState.aliasMaxLength])
        let a = NSAlert()
        a.messageText = L("给{name}改备注", ["name": row.name])
        a.informativeText = L("备注只在这台电脑上显示。")
        a.accessoryView = field
        a.addButton(withTitle: L("好"))
        a.addButton(withTitle: L("取消"))
        a.window.initialFirstResponder = field
        NSApp.activate()
        guard a.runLuluModal() == .alertFirstButtonReturn else { return }
        actions.setAlias(field.stringValue, id)
    }
}

struct PairsSettingsPage: View {
    @ObservedObject var model: PairsSettingsModel
    private static let accent = Color(red: 0.91, green: 0.54, blue: 0.29)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if model.rows.isEmpty {
                Text(L("还没有配对。添加一个，就能和 TA 互相串门、传话。"))
                    .font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(spacing: 0) {
                    ForEach(model.rows) { row in
                        if row.id != model.rows.first?.id { Divider() }
                        rowView(row)
                    }
                }
                .background(RoundedRectangle(cornerRadius: 10).fill(Color(nsColor: .textBackgroundColor)))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.gray.opacity(0.25)))
                Text(L("打勾的是当前配对：传话、串门和菜单栏都跟着它；别的配对的消息照样会收到。"))
                    .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                Button(L("添加配对…")) { model.add() }
                    .disabled(!model.canAdd)
                if !model.canAdd {
                    Text(L("最多 {maxPairs} 个配对", ["maxPairs": PairsState.maxPairs]))
                        .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, 22)
        .padding(.top, 4)
        .padding(.bottom, 20)
        .frame(width: 420, alignment: .leading)
    }

    private func rowView(_ row: PairsSettingsModel.Row) -> some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "checkmark")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Self.accent)
                .opacity(row.isCurrent ? 1 : 0)
                .frame(width: 14)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(row.name).font(.system(size: 13, weight: .semibold, design: .rounded))
                    if row.online == true {
                        Circle().fill(Color.green).frame(width: 7, height: 7).help(L("在线"))
                    }
                }
                Text(([row.modeTitle, row.serverTitle] + (row.isPrimary ? [L("主配对")] : [])).joined(separator: " · "))
                    .font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: L10n.language == "zh", vertical: L10n.language != "zh")   // English: the second line may wrap, the buttons keep their titles
            Spacer(minLength: 6)
            if !row.isCurrent {
                Button(L("设为当前@@row")) { model.makeCurrent(row.id) }.controlSize(.small)
            }
            Button(L("改备注…")) { model.rename(row.id) }.controlSize(.small)
            Button(L("解除…")) { model.remove(row.id) }.controlSize(.small)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }
}
