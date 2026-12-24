import Foundation
import LuluCore
import LuluSync

/// The reply bubble (「回复」 with words and / or a sticker): what goes out, how it survives being offline, and that it
/// stays with the pair it answers.
@MainActor func runQuickReplyTests() async {
    // MARK: what goes out
    let long = "今天\n晚上想吃火锅还是烤肉还是随便来点什么都行都可以听你的"
    check(QuickReply.preview(long) == "今天 晚上想吃火锅还是烤肉还是随便来点什么都行都…" && QuickReply.preview(nil) == nil, "reply: quote is one line, 24 characters")
    let words = QuickReply.messages(text: "  好呀 ", stickerId: nil, stickerLabel: nil, to: "-A", preview: "晚上吃啥", from: .lulu, ts: 10)
    check(words.count == 1 && words[0].kind == .text && words[0].text == "好呀" && words[0].replyTo == "-A" && words[0].replyPreview == "晚上吃啥",
          "reply: words alone are today's text reply")
    let only = QuickReply.messages(text: " ", stickerId: "hug", stickerLabel: "抱抱", to: "-A", preview: "晚上吃啥", from: .lulu, ts: 10)
    check(only.count == 1 && only[0].kind == .sticker && only[0].stickerId == "hug" && only[0].replyTo == "-A" && only[0].replyPreview == "晚上吃啥"
          && only[0].text == Message.sticker("hug", from: .lulu, label: "抱抱").text, "reply: a sticker alone carries the quote and keeps its old-version text")
    let both = QuickReply.messages(text: "好呀", stickerId: "hug", stickerLabel: "抱抱", to: "-A", preview: "晚上吃啥", from: .lulu, ts: 10)
    check(both.map(\.kind) == [.text, .sticker] && both[0].replyTo == "-A" && both[1].replyTo == nil && both[1].replyPreview == nil,
          "reply: words + sticker = two messages, words first, one quote")
    check(QuickReply.messages(text: "", stickerId: nil, stickerLabel: nil, to: "-A", preview: nil, from: .lulu).isEmpty, "reply: nothing = nothing")
    let wire = try? JSONEncoder().encode(only[0])
    let back = wire.flatMap { try? JSONDecoder().decode(Message.self, from: $0) }
    check(back?.kind == .sticker && back?.stickerId == "hug" && back?.replyTo == "-A" && back?.replyPreview == "晚上吃啥", "reply: sticker + quote round-trips")

    // MARK: offline, on the second pair
    StubProtocol.replies = ["PUT /pairs/PAIR2/messages/*": .init(status: 503, body: "{}")]
    StubProtocol.requests = []
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("lulu-reply-\(UUID().uuidString)")
    let history = HistoryStore(directory: dir)
    let store = ConfigStore(profile: "test-\(UUID().uuidString)")
    let cfg = AppConfig(role: .lulu, pairCode: "PAIR2", databaseURL: "https://stub.firebaseio.com")
    let client = FirebaseClient(databaseURL: cfg.databaseURL, pairCode: cfg.pairCode, session: stubSession)
    let ch = PairChannel(config: cfg, store: store, client: client, history: history, scope: .extra("p2"))
    ch.sendRetryBase = 0.01
    let sent = both.map { ch.send($0) }
    for _ in 0..<300 where ch.failedIds.count < 2 { try? await Task.sleep(nanoseconds: 10_000_000) }
    check(sent[0].ts < sent[1].ts, "reply: the words are stamped before the sticker")
    check(ch.failedIds == sent.map(\.id) && history.all().map(\.kind) == [.text, .sticker], "reply offline: both 「没发出去」, kept in this pair's record (\(ch.failedIds.count))")
    check(StubProtocol.requests.allSatisfy { !$0.url.path.hasPrefix("/pairs/PAIR/") }, "reply: nothing reaches another pair")
    StubProtocol.replies = ["PUT /pairs/PAIR2/messages/*": .init(status: 200, body: "{}")]
    let again = sent.compactMap { ch.resend($0.id) }
    for _ in 0..<300 where !ch.outbox.isEmpty { try? await Task.sleep(nanoseconds: 10_000_000) }
    check(again.count == 2 && again[0].kind == .text && again[0].replyTo == "-A" && again[1].stickerId == "hug"
          && again[0].ts < again[1].ts && ch.outbox.isEmpty && ch.failedIds.isEmpty, "reply 重发: goes out, quote and order kept")
    ch.stop()
    store.wipe()
    try? FileManager.default.removeItem(at: dir)
    StubProtocol.replies = [:]
}
