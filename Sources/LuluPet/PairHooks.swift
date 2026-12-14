import AppKit
import LuluCore

/// Hidden test hooks for multi-pair (多个配对), same conventions as `GroupHooks`: nothing runs without `--demo-hooks`.
///
///     --pair-control FILE      read commands from FILE (one per line, appended by a test script; polled every 0.2 s)
///                              and append one JSON line per command to FILE.out. At start only the lines appended
///                              from then on are read (a relaunched instance never replays the earlier ones) and
///                              `{"cmd":"ready"}` is written: send nothing before it.
///
/// Pairs are addressed by their index in the list (0 = the primary); ids and codes never appear in the output.
///
///     add <code> <couple|friend> <gen|join> <alias|->     as the 添加配对 window: couple → seat = my character,
///                                                         friend → gen = lulu, join = lumei; `R1-` = 噜噜中转
///     current <i> | alias <i> <text|-> | remove <i> <keep|wipe|relay>   (remove = the 解除 dialog's answer)
///     send text <t> | send sticker <id> | send poke       to the current pair, like the compose panel
///     sendto <i> text <t> | sendto <i> sticker <id> | sendto <i> poke   to pair i, as if picked in the recipient picker
///     explicit text <t> | explicit sticker <id> | explicit poke | explicit remind <water|stand> | explicit visit
///                                                         an explicit send through the compose / menu entry points
///                                                         (传话 text, sticker, ❤️, reminder, 去找TA): with 2+ pairs the
///                                                         recipient picker opens (`picker` true in the answer), else it
///                                                         goes to the current pair. Esc on text reopens compose with it
///     picker                                              the open picker ({title, item, selected, rows}) or null;
///                                                         a row: {i, name, tag, current, selected, online, character,
///                                                         outfit, hasThumb}. It stays open while the current pair or
///                                                         a partner's presence changes; a pair added / removed cancels it
///     picker key <up|down|enter|esc> | picker click <i> | picker snapshot <png>   (i = pair index)
///     picker key enter-repeat | picker key enter-early    a held (auto-repeat) Return / a Return pressed before the
///                                                         picker was on screen: neither sends
///     compose                                             the ⌃⌥M shortcut (an open picker is cancelled first; a 传话
///                                                         picker's text moves into the new compose)
///     reply <i|last> <text>                               the inline reply to the newest bubble from pair i (`last`:
///                                                         the newest bubble from any pair, even one removed since)
///     ack                                                 every bubble 收到 (marked read)
///     welcome solo <lulu|lumei>                           the welcome window's finish with 一个人
///     eyedrop                                             滴了 for today's 08:00 slot (a local check-in)
///     state | settings pairs | snapshot <png> | menu <png>   (menu: the 和谁玩 submenu, popped up for a moment)
extension DemoHooks {
    nonisolated static let pairControl: String? = enabled ? flagValue("--pair-control") : nil
}

/// What `explicit` sends: each runs the app's own explicit entry point (compose's 传话 / sticker / ❤️ / reminder,
/// 去找TA).
enum ExplicitSend {
    case text(String), sticker(String), heart, remind(ReminderKind), visit
}

/// What the hooks need from the app (AppDelegate implements it next to its private state).
@MainActor
protocol PairHooksHost: AnyObject {
    var hookPairs: PairsController { get }
    var hookProfileCharacter: PetCharacter { get }
    func hookAdd(_ cfg: AppConfig, alias: String?) -> PairsError?
    func hookSetAlias(_ alias: String?, for id: String)
    func hookRemove(_ id: String, wipe: Bool, relay: Bool)
    func hookSend(_ m: (Role) -> Message) -> Bool
    /// An explicit send to `pair`, built with my seat in that pair.
    func hookSendTo(pair: String, _ make: (Role) -> Message) -> Bool
    /// An explicit send (compose / menu): the recipient picker with 2+ pairs.
    func hookExplicit(_ send: ExplicitSend) -> Bool
    /// The open recipient picker.
    var hookPicker: RecipientPickerWindow? { get }
    /// ⌃⌥M (also the pet double-click and Dock click path): opens compose.
    func hookComposeShortcut()
    /// The newest bubble item from `pair` (nil = from any pair): the inline reply is sent for it.
    func hookReply(pair: String?, text: String) -> Bool
    func hookAck() -> Int
    func hookWelcomeSolo(_ cfg: AppConfig) -> Bool
    func hookEyedropDone()
    /// launch, character, menuRows, configMatchesPrimary, eyedropsTarget, home, visitor, tripPair, bubbles, outfit,
    /// visitorPair, compose ({open, draft}).
    func hookStateExtras(index: (String?) -> Int?) -> [String: Any]
    func hookOpenSettingsPairs() -> NSWindow?
    var hookPairsSubmenu: NSMenu? { get }
    var hookMenuAnchor: NSPoint { get }
}

@MainActor
enum PairHooks {
    private static var offset = 0
    private static var timer: Timer?
    private static weak var host: (any PairHooksHost)?
    private static var settingsWindow: NSWindow?
    /// Every partner message `receive` saw: (pair id, kind, the header its bubble has / would have).
    private static var received: [(pair: String?, kind: String, header: String)] = []

    /// The hooks are on (`--demo-hooks --pair-control FILE`); the app only builds what they record then.
    static var active: Bool { DemoHooks.pairControl != nil }

    static func start(_ h: PairHooksHost) {
        guard let path = DemoHooks.pairControl else { return }
        host = h
        if !FileManager.default.fileExists(atPath: path) { FileManager.default.createFile(atPath: path, contents: Data()) }
        offset = (try? Data(contentsOf: URL(fileURLWithPath: path)))?.count ?? 0
        reply(path + ".out", ["cmd": "ready", "ok": true, "pid": Int(ProcessInfo.processInfo.processIdentifier)])
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { _ in MainActor.assumeIsolated { poll(path) } }
    }

    /// `receive` got a partner message from `pair` (the header is built only while the hooks are on).
    static func noteReceived(_ m: Message, pair: String?, header: @autoclosure () -> String) {
        guard active else { return }
        received.append((pair, m.kind.rawValue, header()))
        if received.count > 200 { received.removeFirst(received.count - 200) }
    }

    private static func poll(_ path: String) {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)), data.count > offset else { return }
        let chunk = data.subdata(in: offset..<data.count)
        guard let lastNL = chunk.lastIndex(of: UInt8(ascii: "\n")) else { return }
        let complete = chunk.subdata(in: chunk.startIndex..<(lastNL + 1))
        offset += complete.count
        for line in String(decoding: complete, as: UTF8.self).split(separator: "\n") where !line.isEmpty {
            run(String(line), out: path + ".out")
        }
    }

    private static func reply(_ out: String, _ obj: [String: Any]) {
        var o = obj
        o["ms"] = Int64(Date().timeIntervalSince1970 * 1000)
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return }
        if let h = FileHandle(forWritingAtPath: out) {
            h.seekToEndOfFile()
            h.write(d + Data("\n".utf8))
            try? h.close()
        } else {
            FileManager.default.createFile(atPath: out, contents: d + Data("\n".utf8))
        }
    }

    private static func errorName(_ e: PairsError) -> String {
        switch e {
        case .full: return "full"
        case .duplicate: return "duplicate"
        case .incomplete, .notPaired, .unknownPair: return "incomplete"
        }
    }

    /// The config the 添加配对 window would finish with: the profile's character, couple seat = character, friend seat
    /// by who made the code; the server follows the code (`R1-` = 噜噜中转).
    private static func addConfig(code: String, mode: String, side: String, character: PetCharacter) -> AppConfig {
        let draft = PairingDraft(initial: nil, defaultRole: side == "join" ? .lumei : .lulu)
        draft.mode = mode == "friend" ? .friend : .couple
        draft.character = character
        if HostedCode.looksHosted(code) {
            draft.server = .hosted
            draft.hostedCode = code
        } else {
            draft.server = .firebase
            draft.pairCode = code
        }
        return draft.config
    }

    /// The open picker as the hooks report it: rows by pair index, never ids.
    private static func pickerJSON(_ w: RecipientPickerWindow?, index: (String?) -> Int?) -> [String: Any]? {
        guard let w, !w.model.finished else { return nil }
        let m = w.model
        return [
            "title": m.title,
            "item": w.item.logName,
            "selected": m.rows.firstIndex { $0.id == m.selected } ?? NSNull(),
            "rows": m.rows.map { r -> [String: Any] in
                ["i": index(r.id) ?? NSNull(), "name": r.name, "tag": r.tag, "current": r.isCurrent, "selected": r.id == m.selected,
                 "online": r.online ?? NSNull(), "character": r.character.rawValue, "outfit": r.outfit ?? NSNull(),
                 "hasThumb": m.thumbnail(r) != nil]
            },
        ]
    }

    private static func run(_ line: String, out: String) {
        guard let h = host else { return }
        let pairs = h.hookPairs
        let a = line.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
        guard let cmd = a.first else { return }
        DemoHooks.log("pair-cmd", "cmd=\(cmd)")   // never the arguments (codes, texts)
        func arg(_ i: Int) -> String { i < a.count ? a[i] : "" }
        func rest(_ i: Int) -> String { a.count > i ? a[i...].joined(separator: " ") : "" }
        func pair(_ s: String) -> String? { Int(s).flatMap { i in i >= 0 && i < pairs.all.count ? pairs.all[i].id : nil } }
        func done(_ ok: Bool, _ extra: [String: Any] = [:]) { reply(out, extra.merging(["cmd": cmd, "ok": ok]) { _, n in n }) }
        func index(_ id: String?) -> Int? { id.flatMap { id in pairs.all.firstIndex { $0.id == id } } }
        switch cmd {
        case "add":
            let cfg = addConfig(code: arg(1), mode: arg(2), side: arg(3), character: h.hookProfileCharacter)
            let alias = arg(4) == "-" || arg(4).isEmpty ? nil : rest(4)
            if let e = h.hookAdd(cfg, alias: alias) { done(false, ["error": errorName(e)]) } else { done(true) }
        case "current":
            guard let id = pair(arg(1)) else { done(false, ["error": "no such pair"]); return }
            pairs.setCurrent(id)   // as 和谁玩 / 设为当前
            done(true)
        case "alias":
            guard let id = pair(arg(1)) else { done(false, ["error": "no such pair"]); return }
            h.hookSetAlias(arg(2) == "-" ? nil : rest(2), for: id)
            done(true)
        case "remove":
            guard let id = pair(arg(1)) else { done(false, ["error": "no such pair"]); return }
            done(true)   // first: removing the last pair quits and relaunches this instance
            h.hookRemove(id, wipe: arg(2) == "wipe", relay: arg(2) == "relay")
        case "send":
            let ok: Bool
            switch arg(1) {
            case "text": let t = rest(2); ok = h.hookSend { Message.text(t, from: $0) }
            case "sticker": let s = arg(2); ok = h.hookSend { Message.sticker(s, from: $0) }
            case "poke": ok = h.hookSend { Message.poke(from: $0) }
            default: ok = false
            }
            done(ok)
        case "sendto":
            guard let id = pair(arg(1)) else { done(false, ["error": "no such pair"]); return }
            let ok: Bool
            switch arg(2) {
            case "text": let t = rest(3); ok = h.hookSendTo(pair: id) { Message.text(t, from: $0) }
            case "sticker": let s = arg(3); ok = h.hookSendTo(pair: id) { Message.sticker(s, from: $0) }
            case "poke": ok = h.hookSendTo(pair: id) { Message.poke(from: $0) }
            default: ok = false
            }
            done(ok)
        case "explicit":
            let send: ExplicitSend
            switch arg(1) {
            case "text": send = .text(rest(2))
            case "sticker": send = .sticker(arg(2))
            case "poke": send = .heart
            case "remind":
                guard let k = ReminderKind(rawValue: arg(2)) else { done(false, ["error": "no such reminder"]); return }
                send = .remind(k)
            case "visit": send = .visit
            default: done(false, ["error": "unknown item"]); return
            }
            let ok = h.hookExplicit(send)
            done(ok, ["picker": h.hookPicker != nil])
        case "picker":
            guard arg(1) != "" else { done(true, ["picker": pickerJSON(h.hookPicker, index: index) ?? NSNull()]); return }
            guard let w = h.hookPicker else { done(false, ["error": "no picker"]); return }
            switch arg(1) {
            case "key":
                let codes: [String: UInt16] = ["up": 126, "down": 125, "enter": 36, "esc": 53, "enter-repeat": 36, "enter-early": 36]
                let now = ProcessInfo.processInfo.systemUptime
                let at = arg(2) == "enter-early" ? (w.shownAt ?? now) - 0.05 : now
                guard let code = codes[arg(2)],
                      let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: at,
                                               windowNumber: w.windowNumber, context: nil, characters: "", charactersIgnoringModifiers: "",
                                               isARepeat: arg(2) == "enter-repeat", keyCode: code) else { done(false, ["error": "unknown key"]); return }
                w.sendEvent(e)   // the panel's own key handling
                done(true)
            case "click":
                guard let id = pair(arg(2)), w.model.rows.contains(where: { $0.id == id }) else { done(false, ["error": "no such row"]); return }
                w.model.pick(id)   // what a click on the row does
                done(true)
            case "snapshot":
                guard let view = w.contentView, let img = DebugSnapshot.render(view, over: NSColor(white: 0.93, alpha: 1)),
                      let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { done(false); return }
                try? png.write(to: URL(fileURLWithPath: arg(2)))
                done(true)
            default: done(false, ["error": "unknown picker command"])
            }
        case "reply":
            let target: String?
            if arg(1) == "last" { target = nil } else {
                guard let id = pair(arg(1)) else { done(false, ["error": "no such pair"]); return }
                target = id
            }
            done(h.hookReply(pair: target, text: rest(2)))
        case "ack": done(true, ["dismissed": h.hookAck()])
        case "welcome":
            let c = PetCharacter(rawValue: arg(2)) ?? .lulu
            let draft = PairingDraft(initial: nil, defaultRole: Role(rawValue: c.rawValue) ?? .lulu)
            draft.mode = .solo
            draft.character = c
            done(arg(1) == "solo" && h.hookWelcomeSolo(draft.config))
        case "eyedrop": h.hookEyedropDone(); done(true)
        case "compose": h.hookComposeShortcut(); done(true)
        case "state":
            let cur = pairs.current?.id
            let list: [[String: Any]] = pairs.all.enumerated().map { i, rt in
                ["i": i, "name": pairs.displayName(rt.id), "alias": rt.entry.alias ?? NSNull(),
                 "mode": rt.entry.config.effectiveMode.rawValue, "primary": pairs.state.isPrimary(rt.id),
                 "online": rt.channel.partnerOnline ?? NSNull(), "unread": pairs.unread.count(rt.id),
                 "historyCount": rt.history.count, "dir": rt.scope == .primary ? "root" : "pairs"]
            }
            var s = h.hookStateExtras(index: index)
            s["current"] = index(cur) ?? NSNull()
            s["pairs"] = list
            s["picker"] = pickerJSON(h.hookPicker, index: index) ?? NSNull()
            s["received"] = received.map { ["pair": index($0.pair) ?? NSNull(), "kind": $0.kind, "header": $0.header] as [String: Any] }
            done(true, ["state": s])
        case "settings":
            settingsWindow = h.hookOpenSettingsPairs()
            done(settingsWindow != nil)
        case "snapshot":
            guard let w = settingsWindow, let view = w.contentView, let img = DebugSnapshot.render(view, over: NSColor(white: 0.93, alpha: 1)),
                  let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { done(false); return }
            try? png.write(to: URL(fileURLWithPath: arg(1)))
            done(true)
        case "menu":
            // Menus are not app windows and the main thread tracks while one is open: capture this process's menu
            // windows from the window server on another queue, then end the tracking.
            guard let menu = h.hookPairsSubmenu else { done(false, ["error": "no 和谁玩 menu"]); return }
            let target = URL(fileURLWithPath: arg(1))
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("lulu-pairmenu-\(UUID().uuidString)")
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) {
                DebugSnapshot.captureOwnMenus(into: dir)
                let fm = FileManager.default
                // `menus.png` (every menu window together) when it could be composed, else the one menu window's PNG
                let single = (try? fm.contentsOfDirectory(atPath: dir.path))?.first { $0.hasPrefix("menu-") && $0.hasSuffix(".png") }
                let shot = fm.fileExists(atPath: dir.appendingPathComponent("menus.png").path) ? "menus.png" : single
                try? fm.removeItem(at: target)
                if let shot { try? fm.moveItem(at: dir.appendingPathComponent(shot), to: target) }
                try? fm.removeItem(at: dir)
                DispatchQueue.main.async { menu.cancelTracking() }
            }
            menu.popUp(positioning: nil, at: h.hookMenuAnchor, in: nil)
            done(FileManager.default.fileExists(atPath: target.path))
        default:
            done(false, ["error": "unknown command"])
        }
    }
}
