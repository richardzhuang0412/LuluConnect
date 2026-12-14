// MARK: Recipient picker rules (multi-pair phase 2: who an explicit send goes to)
import Foundation
import LuluCore

func runRecipientsTests() {
    let b = RecipientCandidate(id: "b", name: "噜妹", character: .lumei, outfit: "classic", online: true, couple: true)
    let c = RecipientCandidate(id: "c", name: "小C", character: .lulu, outfit: "sailor", online: false, couple: false)
    check(!RecipientPicker.needsPicker(pairCount: 0) && !RecipientPicker.needsPicker(pairCount: 1) && RecipientPicker.needsPicker(pairCount: 2), "recipients: picker only with 2+ pairs")
    check(RecipientPicker.title(for: .visit) == "去找谁串门？" && RecipientPicker.title(for: .text) == "发给谁？" && RecipientPicker.title(for: .sticker("hug")) == "发给谁？", "recipients: titles")
    check(SendItem.text.logName == "text" && SendItem.heart.logName == "heart" && SendItem.visit.logName == "visit" && SendItem.remind(.water).logName == "remind" && SendItem.sticker("hug").logName == "sticker", "recipients: log names")
    let r = RecipientPicker.rows([b, c], current: "c", item: .text)
    check(r.map(\.id) == ["b", "c"] && r.map(\.tag) == ["情侣", "朋友"] && r.map(\.isCurrent) == [false, true], "recipients: rows keep list order, tags, current")
    check(r[1].outfit == "sailor" && r[1].character == .lulu && r[1].online == false, "recipients: rows carry look and online")
    check(RecipientPicker.rows([b, c], current: "c", item: .sticker("hug")) == r, "recipients: an intimate sticker changes no row (a friend row stays selectable)")
    let never = RecipientCandidate(id: "n", name: "噜噜", character: .lulu, outfit: nil, online: nil, couple: false)
    let rn = RecipientPicker.rows([b, never], current: "b", item: .text)
    check(rn.count == 2 && rn[1].online == nil && RecipientPicker.move("b", by: 1, in: rn) == "n", "recipients: a never-seen pair still gets a row")
    check(RecipientPicker.initialSelection(r) == "c" && RecipientPicker.initialSelection(RecipientPicker.rows([b, c], current: nil, item: .text)) == "b", "recipients: current preselected, else the first row")
    check(RecipientPicker.move("b", by: 1, in: r) == "c" && RecipientPicker.move("c", by: 1, in: r) == "c" && RecipientPicker.move("c", by: -1, in: r) == "b", "recipients: move clamps (no wrap)")
    check(RecipientPicker.reselect(previous: "c", oldRows: r, newRows: RecipientPicker.rows([b, c], current: "b", item: .text)) == .some("c"), "recipients: reselect keeps the selection when only state changed")
    let dropped = RecipientPicker.reselect(previous: "c", oldRows: r, newRows: RecipientPicker.rows([b], current: "b", item: .text))
    check(dropped == nil, "recipients: reselect drops (outer nil) when the pair set changed")
    check(!RecipientPicker.sendsDirect(target: "b", current: "b", visitorHere: false, visitorPair: nil)
          && !RecipientPicker.sendsDirect(target: "b", current: "b", visitorHere: true, visitorPair: nil)
          && !RecipientPicker.sendsDirect(target: "c", current: "b", visitorHere: true, visitorPair: "c")
          && RecipientPicker.sendsDirect(target: "c", current: "b", visitorHere: true, visitorPair: "b")
          && RecipientPicker.sendsDirect(target: "c", current: "b", visitorHere: true, visitorPair: nil), "recipients: sendsDirect when a visitor from another pair is here (nil visitorPair = current)")
    // Return in the picker: never a key-repeat (Return held down from compose), never a key-down from before the picker was on screen.
    check(RecipientPicker.returnConfirms(isRepeat: false, keyDownAt: 10.5, shownAt: 10.0), "recipients: a fresh Return after the picker appeared confirms")
    check(RecipientPicker.returnConfirms(isRepeat: false, keyDownAt: 10.0, shownAt: 10.0), "recipients: a Return at the instant the picker appeared confirms")
    check(!RecipientPicker.returnConfirms(isRepeat: true, keyDownAt: 10.5, shownAt: 10.0), "recipients: a repeated (held) Return never confirms")
    check(!RecipientPicker.returnConfirms(isRepeat: false, keyDownAt: 9.9, shownAt: 10.0), "recipients: a Return pressed before the picker appeared never confirms")
    check(!RecipientPicker.returnConfirms(isRepeat: false, keyDownAt: 10.5, shownAt: nil), "recipients: no Return confirms before the picker is shown")
    // The compose that opens while a 传话 picker is open takes the picker's text over.
    check(RecipientPicker.composeDraft(requested: "", pickerDraft: "草稿") == "草稿", "recipients: compose takes over an open text picker's draft")
    check(RecipientPicker.composeDraft(requested: "", pickerDraft: nil) == "", "recipients: no picker draft, empty compose")
    check(RecipientPicker.composeDraft(requested: "新的", pickerDraft: "草稿") == "新的", "recipients: an explicit draft wins")
}
