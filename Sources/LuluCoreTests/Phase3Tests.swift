// MARK: Multi-pair phase 3 rules (the panel's 「设置」 tab, …)
import CoreGraphics
import Foundation
import LuluCore

func runComposeLayoutTests() {
    let vf = CGRect(x: 0, y: 0, width: 1440, height: 900)
    check(ComposeLayout.contentWidth(onSettings: false) == 296 && ComposeLayout.contentWidth(onSettings: true) == 420, "compose layout: widths")
    // left of the pet (pet at x 1000): grows leftwards, top kept, clamped to the bottom margin
    check(ComposeLayout.refit(frame: CGRect(x: 672, y: 100, width: 324, height: 400), size: CGSize(width: 448, height: 600),
          anchor: CGRect(x: 1000, y: 100, width: 120, height: 120), visible: vf) == CGRect(x: 548, y: 4, width: 448, height: 600), "compose layout: left panel keeps its right edge")
    check(ComposeLayout.refit(frame: CGRect(x: 224, y: 300, width: 324, height: 400), size: CGSize(width: 448, height: 300),
          anchor: CGRect(x: 100, y: 300, width: 120, height: 120), visible: vf) == CGRect(x: 224, y: 400, width: 448, height: 300), "compose layout: right panel keeps its left edge and top")
    check(ComposeLayout.refit(frame: CGRect(x: 1100, y: 300, width: 324, height: 400), size: CGSize(width: 448, height: 400),
          anchor: CGRect(x: 950, y: 300, width: 120, height: 120), visible: vf).maxX == 1436, "compose layout: clamped inside the screen")
    check(ComposeLayout.closesOnOutsideClick(onSettings: false, pinned: false) && !ComposeLayout.closesOnOutsideClick(onSettings: true, pinned: false)
          && !ComposeLayout.closesOnOutsideClick(onSettings: false, pinned: true), "compose layout: 设置 is sticky")
    check(ComposeLayout.closesOnEsc(onSettings: false) && !ComposeLayout.closesOnEsc(onSettings: true), "compose layout: Esc never closes 设置")
    check(ComposeLayout.settingsInPanel(force: false, petOnScreen: true) && !ComposeLayout.settingsInPanel(force: true, petOnScreen: true)
          && !ComposeLayout.settingsInPanel(force: false, petOnScreen: false), "compose layout: panel only with the pet on screen, never forced")
    // unsaved 设置 edits: the panel never closes by itself, on any tab
    check(!ComposeLayout.closesOnOutsideClick(onSettings: false, pinned: false, settingsDirty: true)
          && !ComposeLayout.closesOnOutsideClick(onSettings: true, pinned: false, settingsDirty: true), "compose layout: a dirty 设置 draft keeps the panel open on an outside click")
    check(ComposeLayout.closesOnOutsideClick(onSettings: false, pinned: false, settingsDirty: false)
          && !ComposeLayout.closesOnOutsideClick(onSettings: true, pinned: false, settingsDirty: false)
          && !ComposeLayout.closesOnOutsideClick(onSettings: false, pinned: true, settingsDirty: false), "compose layout: a clean draft changes nothing")
    check(ComposeLayout.closesAfterAction(settingsDirty: false) && !ComposeLayout.closesAfterAction(settingsDirty: true), "compose layout: a send keeps a dirty panel open")
    check(ComposeLayout.settingsPillTitle == "设置" && ComposeLayout.settingsPillHelp(dirty: false) == "设置"
          && ComposeLayout.settingsPillHelp(dirty: true).hasPrefix("设置 · 有改动还没保存"), "compose layout: the 设置 pill reads 「设置」 (help 「设置」, unsaved note when dirty)")
    check(ComposeLayout.pillFontSize == 11 && ComposeLayout.pillPadding == 6, "compose layout: pills 11 pt, 6 pt sides (four pills + the title on one line)")
    check(ComposeLayout.historyTitle(name: "噜妹") == "噜妹的记录" && ComposeLayout.historyTitle(name: "小可爱") == "小可爱的记录"
          && ComposeLayout.historyTitle(name: "小可爱呀") == "小可爱呀" && ComposeLayout.historyTitle(name: "") == "的记录",
          "compose layout: 记录's title is 「<name>的记录」 up to 3 characters, else the name alone")
    check(ComposeLayout.historyTitleHelp(name: "小可爱呀宝贝") == "小可爱呀宝贝的记录" && ComposeLayout.historyTitleHelp(name: "噜妹") == "噜妹的记录",
          "compose layout: 记录's title tooltip is always the whole 「<name>的记录」")
    check(ComposeLayout.titleFontSize == 13 && ComposeLayout.titleMinFontSize == 12 && ComposeLayout.titleMinFontSize > ComposeLayout.pillFontSize
          && abs(ComposeLayout.titleMinScale * ComposeLayout.titleFontSize - 12) < 0.001,
          "compose layout: a long title shrinks to 12 pt at most (above the 11 pt pills), then is cut")
    check(ComposeLayout.maxSettingsHeight(visibleHeight: 900) == 630 && ComposeLayout.maxSettingsHeight(visibleHeight: 500) == 320, "compose layout: settings height cap")
}

func runHistorySwitcherTests() {
    let ids = ["a", "b", "c"]
    check(!HistorySwitcher.shows(pairCount: 1) && HistorySwitcher.shows(pairCount: 2), "history: switcher only with 2+ pairs")
    check(!HistorySwitcher.shows(pairCount: 0) && HistorySwitcher.shows(pairCount: 3), "history: no switcher with no pairs")
    check(HistorySwitcher.initial(requested: "c", current: "a", ids: ids) == "c" && HistorySwitcher.initial(requested: nil, current: "a", ids: ids) == "a"
          && HistorySwitcher.initial(requested: "gone", current: "b", ids: ids) == "b" && HistorySwitcher.initial(requested: nil, current: nil, ids: ids) == "a",
          "history: opens on the requested pair, else current, else first")
    check(HistorySwitcher.initial(requested: "gone", current: "gone2", ids: ids) == "a" && HistorySwitcher.initial(requested: "c", current: "a", ids: []) == nil,
          "history: a stale current falls to the first; no pairs → nil")
    check(HistorySwitcher.after(viewed: "c", current: "a", ids: ids) == "c" && HistorySwitcher.after(viewed: "c", current: "a", ids: ["a", "b"]) == "a",
          "history: viewed pair removed → current")
    check(HistorySwitcher.after(viewed: nil, current: "b", ids: ids) == "b" && HistorySwitcher.after(viewed: "c", current: "c", ids: ["a", "b"]) == "a",
          "history: no viewed pair → current; current also gone → first")
    check(HistorySwitcher.chatTarget(viewed: "b", ids: ids) == "b" && HistorySwitcher.chatTarget(viewed: "gone", ids: ids) == nil,
          "history: chat goes to the viewed pair; a removed one drops")
    check(HistorySwitcher.chatTarget(viewed: nil, ids: ids) == nil, "history: no viewed pair → chat drops, never redirected")
    check(HistorySwitcher.liveRead(incoming: "b", viewed: "b") && !HistorySwitcher.liveRead(incoming: "a", viewed: "b") && !HistorySwitcher.liveRead(incoming: nil, viewed: "b"),
          "history: live read only for the viewed pair")
    check(!HistorySwitcher.liveRead(incoming: nil, viewed: nil), "history: nil never matches nil")
    check(HistorySwitcher.readOnView(showingHistory: true, viewed: "b", ids: ids) == "b", "history: 记录 showing a pair reads that pair")
    check(HistorySwitcher.readOnView(showingHistory: false, viewed: "b", ids: ids) == nil, "history: a closed panel / another tab reads nothing")
    check(HistorySwitcher.readOnView(showingHistory: true, viewed: "gone", ids: ids) == nil
          && HistorySwitcher.readOnView(showingHistory: true, viewed: nil, ids: ids) == nil, "history: a removed / no viewed pair reads nothing")
    check(HistorySwitcher.readOnView(showingHistory: true, viewed: "a", ids: ["a"]) == "a", "history: one pair: viewing 记录 reads it too")
    check(HistorySwitcher.cardPair(["b", "b"], current: "a") == "b" && HistorySwitcher.cardPair(["b", "c"], current: "a") == "a"
          && HistorySwitcher.cardPair([nil, "b"], current: "a") == "a" && HistorySwitcher.cardPair([], current: "a") == "a",
          "history: a card of one pair opens that pair, mixed → current")
}

func runVisitorQueueTests() {
    var q = VisitorQueue<String>(maxWait: 120, cap: 3)
    check(q.offer("b1", pair: "b", now: 0) == .queued && q.offer("b2", pair: "b", now: 10) == .joined && q.offer("c1", pair: "c", now: 20) == .queued
          && q.offer("d1", pair: "d", now: 30) == .queued && q.offer("e1", pair: "e", now: 40) == .overflow && q.pairs == ["b", "c", "d"],
          "queue: FIFO by pair, a pair's later message joins its group, cap 3 → overflow")
    var n = q.next(now: 50)
    check(n.admit?.pair == "b" && n.admit?.items == ["b1", "b2"] && n.late.isEmpty && q.pairs == ["c", "d"], "queue: next admits the oldest group whole")
    n = q.next(now: 145)
    check(n.admit?.pair == "d" && n.late == ["c1"], "queue: stale group goes late (waited > 120 s), the next fresh one is admitted")
    var edge = VisitorQueue<String>()
    _ = edge.offer("x", pair: "x", now: 0)
    check(edge.next(now: 120).admit?.pair == "x", "queue: exactly 120 s is still fresh (stale is strictly more)")
    _ = edge.offer("y", pair: "y", now: 0)
    let e2 = edge.next(now: 120.5)
    check(e2.admit == nil && e2.late == ["y"] && edge.isEmpty, "queue: 120.5 s is stale; nothing fresh → no admit")
    var r = VisitorQueue<String>(); _ = r.offer("x", pair: "x", now: 0); _ = r.offer("y", pair: "y", now: 0)
    check(r.drop(pair: "x") == ["x"] && r.pairs == ["y"] && r.removeAll() == ["y"] && r.isEmpty, "queue: drop(pair:) and removeAll hand back items")
    check(Visits.visitorMaxWait == 120 && Visits.visitorQueueCap == 3, "queue: constants")
    check(Visits.queuesBehindVisitor(local: false, visitorPresent: true, incoming: "c", visitor: "b")
          && !Visits.queuesBehindVisitor(local: false, visitorPresent: true, incoming: "b", visitor: "b")
          && !Visits.queuesBehindVisitor(local: true, visitorPresent: true, incoming: "c", visitor: "b")
          && !Visits.queuesBehindVisitor(local: false, visitorPresent: false, incoming: "c", visitor: nil)
          && !Visits.queuesBehindVisitor(local: false, visitorPresent: true, incoming: nil, visitor: "b"), "queue: only another pair's message behind a visitor queues")
    // withdraw by message id: answered / read / deleted elsewhere must not walk in later
    var w = VisitorQueue<String>(maxWait: 120, cap: 2)
    _ = w.offer("b1", pair: "b", now: 0); _ = w.offer("b2", pair: "b", now: 5); _ = w.offer("c1", pair: "c", now: 10)
    check(w.withdraw(id: "nope", idOf: { $0 }) == nil && w.pairs == ["b", "c"], "queue: withdrawing an unknown id changes nothing")
    check(w.withdraw(id: "b2", idOf: { $0 }) == "b2" && w.pairs == ["b", "c"] && w.next(now: 20).admit?.items == ["b1"], "queue: withdraw one of a group keeps the group")
    var w2 = VisitorQueue<String>(maxWait: 120, cap: 2)
    _ = w2.offer("b1", pair: "b", now: 0); _ = w2.offer("c1", pair: "c", now: 10)
    check(w2.offer("d1", pair: "d", now: 11) == .overflow, "queue: full before the withdraw")
    check(w2.withdraw(id: "b1", idOf: { $0 }) == "b1" && w2.pairs == ["c"] && w2.offer("d1", pair: "d", now: 12) == .queued,
          "queue: withdrawing a group's last message removes the group and frees its slot")
    check(w2.next(now: 13).admit?.pair == "c", "queue: the withdrawn message never walks in")
    // the 120 s limit fires on time even while the visitor on screen stays: next deadline + takeStale
    var t = VisitorQueue<String>(maxWait: 120, cap: 3)
    check(t.nextDeadline == nil && t.takeStale(now: 1000).isEmpty, "queue: empty → no deadline, nothing stale")
    _ = t.offer("b1", pair: "b", now: 10); _ = t.offer("c1", pair: "c", now: 50); _ = t.offer("b2", pair: "b", now: 60)
    check(t.nextDeadline == 130, "queue: next deadline = oldest group's first arrival + maxWait (a later message doesn't move it)")
    check(t.takeStale(now: 130).isEmpty && t.pairs == ["b", "c"], "queue: exactly at the deadline nothing is stale yet")
    check(t.takeStale(now: 130.5) == ["b1", "b2"] && t.pairs == ["c"] && t.nextDeadline == 170, "queue: takeStale takes the stale group whole; the deadline moves to the next group")
    t.maxWait = 30
    check(t.nextDeadline == 80 && t.takeStale(now: 81) == ["c1"] && t.isEmpty && t.nextDeadline == nil, "queue: a shorter maxWait (test hook) moves the deadline")
}
