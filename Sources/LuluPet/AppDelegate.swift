import AppKit
import CoreLocation
import LuluCore
import LuluSync

/// Multi-pair: where an incoming message came from. A pair id: that pair's channel (marked read there, replies go
/// back to it). nil: a local or demo item.
typealias PairSource = String?

/// Wires config → PairChannel → pet window, bubble, compose panel and menus.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private struct Options {
        var profile: String?
        var role: Role?
        var demo = false          // use a dummy config if none is saved
        var demoBubble = false    // queue a local text + sticker bubble
        var demoSticker = false   // queue only a sticker bubble
        var demoCompose = false   // open the compose panel at launch
        var demoSleep = false     // show the sleeping state
        var demoPoke = false      // simulate an incoming poke shortly before the snapshot
        var demoNotice = false    // pretend the channel is misconfigured and show the notice
        var demoOffline = false   // pretend the network is down and show the offline hint
        var demoLink: LinkTrouble?   // --demo-link busy|offline|unreachable: pin that connection trouble (snapshots)
        var demoUnsent = false    // --demo-unsent: a message of mine that did not go out (「没发出去 · 重发」 + helper)
        var demoSettings = false  // open the settings window at launch
        var forceDark = false     // --force-dark: whole app in Dark Mode (to test panels)
        var selftestReopen = false // close Welcome without finishing, then reopen via the menu's 设置… and the Dock click; log which window shows
        var selftestPaste = false // open Settings, focus a text field, send ⌘V through the main menu, log the result
        var autotest = false      // send a poke, a text and a sticker through the real channel after 5 s
        var snapshotDir: String?  // render visible windows to PNGs (no Screen Recording permission needed)
        var rotateSeconds: TimeInterval?  // shorten the outfit rotation interval (testing)
        var demoTogglePinAfter: TimeInterval?  // act as if "固定这套造型" was clicked after N s (testing)
        var demoVisit = false     // simulate the partner visiting (a text, or --demo-visit-kind K) after 1 s
        var demoVisitKind: Message.Kind?
        var demoVisitSticker: String?   // --demo-visit-sticker ID[,ID...]: the demo visit is that sticker (several: one every --demo-visit-every s)
        var demoVisitEvery: TimeInterval = 9
        var demoGoOnline: Bool?   // --demo-go-online / --demo-go-offline: pretend presence, then "去找TA" after 1 s
        var demoMerge = false     // visitor present, then simulate dragging the home pet onto it
        var demoDismissBubble: TimeInterval?  // click away every bubble after N s (lets a text visit end)
        var autovisit: [TimeInterval] = []   // "去找TA" through the real channel at these seconds after launch
        var snapshotAt: [TimeInterval] = []  // with --snapshot DIR: capture at these seconds into DIR/t<sec>/
        var fakeCutoffNotice: String?   // --fake-cutoff-notice JSON: this 停用旧版本 notice instead of the relay's /notice.json (testing)
        var fakeOldSeen: TimeInterval?   // --fake-old-seen SECONDS: the relay's 「≤ 0.25 client seen in the room」 marker is that long ago (testing)
        var fakeNow: Date?   // --fake-now ISO8601: the clock the cutoff day is compared with (testing)
        var fakeAppVersion: String?   // --fake-app-version X: report X as my app version (testing the upgrade nudge)
        var presenceFast = false  // 2 s heartbeat / poll, offline after 6 s (testing)
        var seatCheckInterval: TimeInterval?   // --seat-check-interval S: read my own seat every S s instead of ~3 min (testing)
        var demoSettingsCharacter: (PetCharacter, TimeInterval)?   // --demo-settings-character lulu@3: open Settings and pick that character at 3 s (testing)
        var seatConfirm: Bool?    // --seat-confirm accept|cancel: answer the 换角色 confirmation without a dialog (testing)
        var pairConfirm: String?  // --pair-confirm keep|wipe|relay|cancel: answer 「解除这个配对」 without a dialog (testing)
        var dozeSeconds: TimeInterval?    // doze after N s without interaction (default IdleRules.dozeAfter)
        var fidgetSeconds: TimeInterval?  // fidget every N s instead of a random 45–120 s
        // v0.4
        var demoHide: HideOption?         // --demo-hide-5m / --demo-hide: hide 0.8 s after launch
        var demoHideRemaining: TimeInterval?  // --demo-hide-5m-remaining N: a 5 min hide with only N s left
        var demoHiddenMessages = 0        // --demo-hidden-messages N: N partner messages arrive while hidden
        var demoUnhideAfter: TimeInterval?  // --demo-unhide-after S: show again after S s (plays "你不在的时候…")
        var demoHistory = false           // --demo-history: seed an EMPTY profile history with ~40 messages over 3 days
        var demoOpenHistory = false       // --demo-open-history: open the compose panel on the「记录」tab
        var demoOpenHistoryAt: TimeInterval?  // --demo-open-history-at S: (re)open the panel on the「记录」tab at S s (demo GIFs)
        var demoMoreStickersAt: TimeInterval?  // --demo-more-stickers S: open 「更多表情…」 in the compose panel at S s (demo GIFs, snapshots)
        var demoStickerQuery: String?          // --demo-sticker-query bb: type that into the compose panel's 「搜表情」 at 1.2 s (snapshots); "fp@4.2" = letter by letter from 4.2 s
        var demoHotkeys: [(HotkeyCenter.Action, TimeInterval)] = []   // --demo-hotkey toggle@2,compose@4
        var demoMenu: TimeInterval?       // --demo-menu S: pop up the status menu at S s (snapshots)
        var demoPressCard: TimeInterval?  // --demo-press-card S: press the card's「看看」at S s
        var demoMenuSubmenu = false       // --demo-menu-submenu: …with the 隐藏 submenu open
        // v0.5
        var demoMenuSound = false         // --demo-menu-sound: --demo-menu pops up the 声音 submenu instead
        var demoClicks: [TimeInterval] = []   // --demo-click 2,4: a single click on the home pet at these seconds
        var demoFidgets: [TimeInterval] = []  // --demo-fidget 2: a random fidget at these seconds (demo GIFs)
        var demoOutfitChanges: [TimeInterval] = []   // --demo-outfit-change 2: 「换个造型」 at these seconds (tests)
        var demoSend: [TimeInterval] = []     // --demo-heart 3: 「❤️ 发送爱心」 at these seconds (demo database: nothing leaves)
        var outfit: String?               // --outfit NAME: wear this outfit at launch (not pinned; testing / snapshots)
        var forceCouple: String?          // --force-couple NAME: every meeting plays this couples.json clip (demos / tests)
        var demoVisitOutfit: String?      // --demo-visit-outfit NAME: the demo partner message carries `outfit` NAME
        var today: Date?                  // --today YYYY-MM-DD: pretend it is this day (seasonal outfits)
        // v0.6
        /// --auto-send "poke@5,sticker:hug@7,text:你好@9,visit@11": sends through the real channel (same path as the
        /// buttons) at these seconds after launch; a time > 1e12 is an absolute Unix time in ms (two instances in sync).
        var autoSend: [(kind: Message.Kind, arg: String?, at: TimeInterval)] = []
        var autoSendTs: Int64?            // --auto-send-ts MS: the first auto-send carries this ts (same-ms collision tests)
        // v0.7
        var scale: Double?                // --scale 1.4: pet size for this run (not saved; testing / snapshots)
        var demoResizeHandle = false      // --demo-resize-handle: keep the hover resize handle visible
        var demoResizeDrag: (CGVector, TimeInterval)?   // --demo-resize-drag DX,DY@T: drag the handle by (DX, DY) pt at T s
        var demoScale: [(Double, TimeInterval)] = []    // --demo-scale 1.3@3,1@6: menu 大小 → that scale at T s
        var demoMenuSize = false          // --demo-menu-size: --demo-menu pops up the 大小 submenu instead
        // v0.7.4
        var visitorMaxStay: TimeInterval?  // --visitor-max-stay 5: the visitor's time limit for this run (default 45 s)
        var demoAck: [TimeInterval] = []   // --demo-ack 3,5: press「收到 ❤️」on the current bubble at these seconds
        // PR #3 (tests; no window is activated or made key)
        var demoBubbleReply: [(at: TimeInterval, text: String)] = []   // --demo-bubble-reply "S:text": inline reply to the current bubble
        var demoChatSend: [(at: TimeInterval, text: String)] = []      // --demo-chat-send "S:text": the「记录」chat bar's send
        var demoPruneReceipts: TimeInterval?   // --demo-prune-receipts S: 设置 → 存储 cloud cleanup (no confirmation dialog)
        var demoVisitText: String?         // --demo-visit-text "…": the demo visit's text (e.g. a long one)
        // v0.8
        var quietSeconds: TimeInterval?    // --quiet-seconds N: quiet mode after N s (default IdleRules.quietAfter)
        var batteryMode = false            // --battery-mode: battery timings (heartbeat / polls / hover) as if unplugged
        var demoDND: (DNDMood, TimeInterval)?   // --demo-dnd angry@2: 勿扰 on at T s through the menu's path
        var demoDNDFor: DNDDuration = .untilOff // --demo-dnd-for thirtyMinutes|oneHour|today|untilOff
        var demoDNDOff: TimeInterval?      // --demo-dnd-off T: 关闭勿扰 at T s
        var demoMenuDND = false            // --demo-menu-dnd: --demo-menu pops up the 勿扰模式 submenu instead
        var demoRemindReply: [(comply: Bool, at: TimeInterval)] = []   // --demo-remind-reply comply@8,snooze@20: press 喝了/好的 or 等会儿 on the bubble
        var demoPartnerFocus: Double?      // --demo-partner-focus 12: pretend the partner is focusing for 12 more minutes
        var demoPartnerDND: DNDMood?       // --demo-partner-dnd busy: pretend the partner has 勿扰 on (status line / sends)
        var demoMenuOutfits = false        // --demo-menu-outfits: --demo-menu pops up the 选择造型 submenu instead
        var demoPomodoro: TimeInterval?    // --demo-pomodoro S: start a focus round of S seconds (breaks S/2) at launch
        var demoReminders: [(ReminderKind, TimeInterval)] = []   // --demo-reminder water@5,stand@9: that bubble pops at T s
        var demoMenuTools: String?         // --demo-menu-tools pomodoro|reminders: --demo-menu pops up that submenu instead
        var demoSnoozeDelay: TimeInterval?   // --demo-snooze-delay S: 等会儿 asks again after S s (test only)
        var demoOutfitSteps: [(String, TimeInterval)] = []   // --demo-outfit change@2,back@4,choose:bear@6,happy@8
        // v0.11 modes (Task 2: welcome / settings / solo)
        var demoWelcome: Int?              // --demo-welcome N: open the welcome window on step N (1 mode, 2 character, 3 city, 4 pairing)
        var demoMode: PairMode?            // --mode solo|couple|friend: the mode of the --demo dummy config (and of --demo-welcome)
        var demoCharacter: PetCharacter?   // --character lulu|lumei: the character of the --demo dummy config
        var demoSeatClash: TimeInterval?   // --demo-seat-clash S: show the seat-clash notice at S s (snapshots; the real detection needs two machines)
        var demoComposeTab: String?        // --demo-compose-tab tools: --demo-compose / --demo-solo-compose open on that tab (snapshots)
        // v0.12 weather
        var fakeWeather = false            // --fake-weather: fixed FakeWeather data and city search, no network (offscreen tests)
        var demoPartnerPlace: WeatherPlace?   // --demo-partner-place 上海: pretend the partner's city is that FakeWeather place
        var demoThink: [(kind: String, at: TimeInterval)] = []   // --demo-think rain@2,snow@8,clear@14: show the 想 TA bubble (forced) with that weather
        var demoPeek: [(at: TimeInterval, state: String?)] = []   // --demo-peek S[:never|offline|online][,S2…]: a 偷看 at S s; a state fakes TA (snapshots, no network), none = the real presence fetch
        var demoMyPlace: WeatherPlace?     // --demo-my-place 洛杉矶: seed my city (temp profiles; snapshots)
        // v0.14.1 current location (testing only; none of these touch the real location permission)
        var fakeLocation: String?          // --fake-location ok|denied|fail: no CoreLocation / geocoder, a fixed answer (ok = 伯克利)
        var demoMyPlaceAuto = false        // --demo-my-place-auto: seed 「使用我现在的位置」 as on (snapshots, temp profiles)
        var demoLocationStatus: LocationStatus?   // --demo-location-status denied|failed|locating: show that status line (snapshots)
        var demoSoloCompose = false        // --demo-solo-compose: open the (simplified) panel at launch like --demo-compose
        // v0.13 更新日志 / 待设置
        var demoWhatsNew: WhatsNewModel.Page?   // --demo-whatsnew [updates|todos]: open the 更新日志 window at 0.5 s
        var demoFeedback: String?          // --demo-feedback [TEXT]: open the 意见反馈 window at 0.5 s (TEXT typed in; "-" = none)
        var demoFeedbackSend: TimeInterval?   // --demo-feedback-send S: press 发送 S seconds after it opened
        var demoWardrobe: String?          // --demo-wardrobe [light|dark|system]: open the 造型衣橱 at 0.5 s (snapshots)
        var demoWardrobeHover: String?     // --demo-wardrobe-hover NAME: …with NAME's card hovered (its idle clip playing)
        var demoWardrobeFocus: String?     // --demo-wardrobe-focus NAME: …with the keyboard focus on NAME's card
        var demoWardrobeSteps: [(String, TimeInterval)] = []   // --demo-wardrobe-steps wear:bear@2,pin:frog@3,unpin@4,auto:off@5,exclude:army@6,include:army@7,random@8
        var demoWhatsNewSeen: String?      // --demo-whatsnew-seen X: set whatsNewSeen to X before the launch check (temp profiles)
        var demoWhatsNewHelp = false       // --demo-whatsnew-help: 待设置 page, partner pretended older, its explanation unfolded
        // v0.14 one-click updater (all hidden, for tests)
        var update = UpdateOptions()       // --update-feed URL / --update-auto-confirm / --update-allow-dir DIR
        var demoUpdateCheck: TimeInterval?  // --demo-update-check S: a manual 检查更新 at S s (card / 已经是最新版)
        var demoPingUpgrade: TimeInterval?  // --demo-ping-upgrade S: press 「📣 叫 TA 升级」 at S s (the 更新日志 button when open)
        /// 噜噜中转 (tests): `--demo-delete-hosted S keep|wipe`: 「删除我们在中转上的数据」 at S s, answered without the dialog.
        var demoDeleteHosted: (after: TimeInterval, wipeHistory: Bool)?
        /// v0.23 UI tests: `--demo-welcome-steps "server:hosted@1,generate@2,copy@3,start@5"` presses the welcome window's
        /// pairing buttons (WelcomeWindow.demoAction); `--demo-settings-copy S` presses 复制 in Settings;
        /// `--demo-settings-edit-code S` presses 改配对码… there (the masked code opens into the full field);
        /// `--demo-delete-dialog S delete|wipe|cancel` shows the 「删除我们在中转上的数据？」 dialog (non-modal, so it stays
        /// below the desktop with --offscreen), snapshots it into <snapshot>/delete-dialog, then answers it;
        /// `--test-pasteboard NAME` makes 复制 / 粘贴 use a named pasteboard instead of the user's clipboard.
        var demoWelcomeSteps: [(action: String, at: TimeInterval)] = []
        var demoSettingsCopy: TimeInterval?
        var demoSettingsEditCode: TimeInterval?
        var demoDeleteDialog: (after: TimeInterval, answer: String)?
        var demoUpdateNow: TimeInterval?    // --demo-update-now S: 「一键更新」 at S s (check, confirm, install, restart)

        init(_ args: [String]) {
            var it = args.dropFirst().makeIterator()
            while let a = it.next() {
                switch a {
                case "--profile": profile = it.next()
                case "--role": role = it.next().flatMap(Role.init(rawValue:))
                case "--demo": demo = true
                case "--demo-bubble": demoBubble = true
                case "--demo-sticker": demoSticker = true
                case "--demo-compose": demoCompose = true
                case "--demo-sleep": demoSleep = true
                case "--demo-poke": demoPoke = true
                case "--demo-notice": demoNotice = true
                case "--demo-offline": demoOffline = true
                case "--demo-link": demoLink = it.next().flatMap(LinkTrouble.init(rawValue:))
                case "--demo-unsent": demoUnsent = true
                case "--demo-settings": demoSettings = true
                case "--selftest-paste": selftestPaste = true
                case "--selftest-reopen": selftestReopen = true
                case "--force-dark": forceDark = true
                case "--autotest": autotest = true
                case "--snapshot": snapshotDir = it.next()
                case "--rotate-seconds": rotateSeconds = it.next().flatMap(TimeInterval.init)
                case "--demo-toggle-pin": demoTogglePinAfter = it.next().flatMap(TimeInterval.init)
                case "--demo-visit": demoVisit = true
                case "--demo-visit-kind": demoVisit = true; demoVisitKind = it.next().map(Message.Kind.init(rawValue:))
                case "--demo-visit-sticker": demoVisit = true; demoVisitKind = .sticker; demoVisitSticker = it.next()
                case "--demo-visit-every": demoVisitEvery = it.next().flatMap(TimeInterval.init) ?? demoVisitEvery
                case "--demo-go-online": demoGoOnline = true
                case "--demo-go-offline": demoGoOnline = false
                case "--demo-merge": demoMerge = true
                case "--demo-dismiss-bubble": demoDismissBubble = it.next().flatMap(TimeInterval.init)
                case "--autovisit": autovisit = Self.seconds(it.next())
                case "--snapshot-at": snapshotAt = Self.seconds(it.next())
                case "--presence-fast": presenceFast = true
                case "--fake-cutoff-notice": fakeCutoffNotice = it.next()
                case "--fake-old-seen": fakeOldSeen = it.next().flatMap(TimeInterval.init)
                case "--fake-now": fakeNow = it.next().flatMap { ISO8601DateFormatter().date(from: $0) }
                case "--fake-app-version": fakeAppVersion = it.next(); AppVersionSource.override = fakeAppVersion; RelayClientTag.version = fakeAppVersion
                case "--seat-check-interval": seatCheckInterval = it.next().flatMap(TimeInterval.init)
                case "--demo-settings-character":
                    if let spec = it.next() {
                        let p = spec.split(separator: "@")
                        if p.count == 2, let c = PetCharacter(rawValue: String(p[0])), let t = TimeInterval(p[1]) { demoSettingsCharacter = (c, t) }
                    }
                case "--seat-confirm": seatConfirm = it.next() == "accept"
                case "--pair-confirm": pairConfirm = it.next()
                case "--doze-seconds": dozeSeconds = it.next().flatMap(TimeInterval.init)
                case "--fidget-seconds": fidgetSeconds = it.next().flatMap(TimeInterval.init)
                case "--demo-hide-5m": demoHide = .fiveMinutes
                case "--demo-hide-5m-remaining": demoHide = .fiveMinutes; demoHideRemaining = it.next().flatMap(TimeInterval.init)
                case "--demo-hide": demoHide = .untilReopened
                case "--demo-hidden-messages": demoHiddenMessages = it.next().flatMap(Int.init) ?? 3
                case "--demo-unhide-after": demoUnhideAfter = it.next().flatMap(TimeInterval.init)
                case "--demo-history": demoHistory = true
                case "--demo-open-history": demoOpenHistory = true
                case "--demo-open-history-at": demoOpenHistoryAt = it.next().flatMap(TimeInterval.init)
                case "--demo-more-stickers": demoMoreStickersAt = it.next().flatMap(TimeInterval.init)
                case "--demo-sticker-query": demoStickerQuery = it.next(); StickersPage.demoQuery = demoStickerQuery ?? ""
                case "--demo-history-day": demoOpenHistory = true; HistoryModel.demoScrollToDaysAgo = it.next().flatMap(Int.init)
                case "--demo-hotkey":
                    demoHotkeys = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let t = TimeInterval(bits[1]) else { return nil }
                        return (HotkeyCenter.Action.allCases.first { $0.name == bits[0] } ?? .toggle, t)
                    }
                case "--demo-menu": demoMenu = it.next().flatMap(TimeInterval.init)
                case "--demo-menu-submenu": demoMenuSubmenu = true
                case "--demo-press-card": demoPressCard = it.next().flatMap(TimeInterval.init)
                case "--demo-menu-sound": demoMenuSound = true
                case "--demo-click": demoClicks = Self.seconds(it.next())
                case "--demo-fidget": demoFidgets = Self.seconds(it.next())
                case "--demo-outfit-change": demoOutfitChanges = Self.seconds(it.next())
                case "--demo-heart": demoSend = Self.seconds(it.next())
                case "--outfit": outfit = it.next()
                case "--demo-visit-outfit": demoVisitOutfit = it.next()
                case "--force-couple": forceCouple = it.next()
                case "--auto-send": autoSend += Self.autoSends(it.next())
                case "--auto-send-ts": autoSendTs = it.next().flatMap(Int64.init)
                case "--scale": scale = it.next().flatMap(Double.init)
                case "--demo-resize-handle": demoResizeHandle = true
                case "--demo-resize-drag":
                    let parts = (it.next() ?? "").split(separator: "@")
                    let xy = (parts.first ?? "").split(separator: ",").compactMap { Double($0) }
                    if xy.count == 2 { demoResizeDrag = (CGVector(dx: xy[0], dy: xy[1]), parts.count > 1 ? Double(parts[1]) ?? 3 : 3) }
                case "--demo-scale":
                    demoScale = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let v = Double(bits[0]), let t = TimeInterval(bits[1]) else { return nil }
                        return (v, t)
                    }
                case "--demo-menu-size": demoMenuSize = true
                case "--visitor-max-stay": visitorMaxStay = it.next().flatMap(TimeInterval.init)
                case "--demo-ack": demoAck = Self.seconds(it.next())
                case "--demo-bubble-reply": if let x = Self.timedText(it.next()) { demoBubbleReply.append(x) }
                case "--demo-chat-send": if let x = Self.timedText(it.next()) { demoChatSend.append(x) }
                case "--demo-prune-receipts": demoPruneReceipts = it.next().flatMap(TimeInterval.init)
                case "--demo-visit-text": demoVisit = true; demoVisitKind = .text; demoVisitText = it.next()
                case "--quiet-seconds": quietSeconds = it.next().flatMap(TimeInterval.init)
                case "--battery-mode": batteryMode = true
                case "--demo-dnd":
                    let bits = (it.next() ?? "").split(separator: "@")
                    demoDND = (bits.first.flatMap { DNDMood(rawValue: String($0)) } ?? .default, bits.count > 1 ? TimeInterval(bits[1]) ?? 0.8 : 0.8)
                case "--demo-dnd-for": demoDNDFor = it.next().flatMap(DNDDuration.init(rawValue:)) ?? .untilOff
                case "--demo-dnd-off": demoDNDOff = it.next().flatMap(TimeInterval.init)
                case "--demo-menu-dnd": demoMenuDND = true
                case "--demo-menu-outfits": demoMenuOutfits = true
                case "--demo-pomodoro": demoPomodoro = it.next().flatMap(TimeInterval.init)
                case "--demo-reminder":
                    demoReminders = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let k = ReminderKind(rawValue: String(bits[0])), let t = TimeInterval(bits[1]) else { return nil }
                        return (k, t)
                    }
                case "--demo-menu-tools": demoMenuTools = it.next()
                case "--demo-snooze-delay": demoSnoozeDelay = it.next().flatMap(TimeInterval.init)
                case "--demo-settings-tools": SettingsWindow.demoToolsPage = true
                case "--demo-settings-custom-reminders": SettingsWindow.demoToolsPage = true; SettingsWindow.demoCustomReminders = true
                case "--demo-settings-storage": SettingsWindow.demoStoragePage = true
                case "--demo-settings-stickers": SettingsWindow.demoStickersPage = true
                case "--demo-settings-pairs": SettingsWindow.demoPairsPage = true
                case "--demo-solo-compose": demoSoloCompose = true
                case "--demo-compose-tab": demoComposeTab = it.next()
                case "--demo-seat-clash": demoSeatClash = it.next().flatMap(TimeInterval.init) ?? 1
                case "--fake-weather": fakeWeather = true
                case "--demo-partner-place": demoPartnerPlace = it.next().flatMap { n in FakeWeather.places.first { $0.name == n } }
                case "--demo-think":
                    demoThink = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let t = TimeInterval(bits[1]) else { return nil }
                        return (String(bits[0]), t)
                    }
                case "--demo-peek":
                    demoPeek = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: ":").map(String.init)
                        guard let t = bits.first.flatMap(TimeInterval.init) else { return nil }
                        return (t, bits.count > 1 ? bits[1] : nil)
                    }
                case "--demo-my-place": demoMyPlace = it.next().flatMap { n in FakeWeather.places.first { $0.name == n } }
                case "--demo-city-query": CityPicker.demoQuery = it.next()
                case "--fake-location": fakeLocation = it.next()
                case "--demo-my-place-auto": demoMyPlaceAuto = true
                case "--demo-location-status":
                    demoLocationStatus = ["denied": .denied, "failed": .failed, "locating": .locating][it.next() ?? ""]
                case "--demo-whatsnew":
                    let next = args.firstIndex(of: a).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
                    demoWhatsNew = next == "todos" ? .todos : .updates   // an unknown following arg is ignored by the loop
                case "--demo-whatsnew-seen": demoWhatsNewSeen = it.next()
                case "--demo-feedback": demoFeedback = it.next() ?? "-"
                case "--demo-feedback-send": demoFeedbackSend = it.next().flatMap(TimeInterval.init) ?? 1
                case "--demo-wardrobe": demoWardrobe = it.next() ?? "system"
                case "--demo-wardrobe-hover": demoWardrobeHover = it.next()
                case "--demo-wardrobe-focus": demoWardrobeFocus = it.next()
                case "--demo-wardrobe-steps":
                    demoWardrobeSteps = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let p = part.split(separator: "@")
                        guard p.count == 2, let t = TimeInterval(p[1]) else { return nil }
                        return (String(p[0]), t)
                    }
                case "--update-feed":   // https, or http to this Mac only; anything else is ignored (the real GitHub feed is used)
                    let raw = it.next()
                    update.feed = UpdateFeed.sanitizedOverride(raw)?.absoluteString
                    if update.feed == nil { NSLog("[lulu] ignoring --update-feed %@ (only https or http://127.0.0.1 / localhost)", raw ?? "") }
                case "--update-auto-confirm": update.autoConfirm = true
                case "--update-allow-dir": update.allowDir = it.next()
                case "--demo-update-check": demoUpdateCheck = it.next().flatMap(TimeInterval.init) ?? 1.5
                case "--demo-ping-upgrade": demoPingUpgrade = it.next().flatMap(TimeInterval.init) ?? 3
                case "--demo-delete-hosted":
                    let after = it.next().flatMap(TimeInterval.init) ?? 3
                    demoDeleteHosted = (after, it.next() == "wipe")
                case "--demo-update-now": demoUpdateNow = it.next().flatMap(TimeInterval.init) ?? 1.5
                case "--demo-whatsnew-help": demoWhatsNewHelp = true; demoWhatsNew = .todos
                case "--demo-welcome": demoWelcome = it.next().flatMap(Int.init) ?? 1
                case "--demo-welcome-steps":
                    demoWelcomeSteps = (it.next() ?? "").split(separator: ",").compactMap { part in
                        guard let at = part.lastIndex(of: "@"), let t = TimeInterval(part[part.index(after: at)...]) else { return nil }
                        return (String(part[..<at]), t)
                    }
                case "--demo-settings-copy": demoSettingsCopy = it.next().flatMap(TimeInterval.init)
                case "--demo-settings-edit-code": demoSettingsEditCode = it.next().flatMap(TimeInterval.init)
                case "--demo-delete-dialog":
                    let after = it.next().flatMap(TimeInterval.init) ?? 3
                    demoDeleteDialog = (after, it.next() ?? "cancel")
                case "--test-pasteboard":
                    if let name = it.next(), !name.isEmpty { PairingDraft.pasteboard = NSPasteboard(name: .init("lulupet.test." + name)) }
                case "--mode": demoMode = it.next().flatMap(PairMode.init(rawValue:))
                case "--character": demoCharacter = it.next().flatMap(PetCharacter.init(rawValue:))
                case "--demo-outfit":
                    demoOutfitSteps = (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let t = TimeInterval(bits[1]) else { return nil }
                        return (String(bits[0]), t)
                    }
                case "--demo-remind-reply":
                    demoRemindReply += (it.next() ?? "").split(separator: ",").compactMap { part in
                        let bits = part.split(separator: "@")
                        guard bits.count == 2, let t = TimeInterval(bits[1]), bits[0] == "comply" || bits[0] == "snooze" else { return nil }
                        return (bits[0] == "comply", t)
                    }
                case "--demo-partner-focus": demoPartnerFocus = it.next().flatMap(Double.init)
                case "--demo-partner-dnd": demoPartnerDND = it.next().flatMap(DNDMood.init(rawValue:))
                case "--today":
                    let f = DateFormatter()
                    f.calendar = OutfitSeason.calendar
                    f.timeZone = .current
                    f.dateFormat = "yyyy-MM-dd"
                    today = it.next().flatMap(f.date(from:)).map { $0.addingTimeInterval(12 * 3600) }   // midday
                default: break
                }
            }
        }

        /// "poke@5,sticker:hug@7.5" → [(poke, nil, 5), (sticker, "hug", 7.5)]
        private static func autoSends(_ s: String?) -> [(kind: Message.Kind, arg: String?, at: TimeInterval)] {
            (s ?? "").split(separator: ",").compactMap { part in
                guard let at = part.lastIndex(of: "@"), let t = TimeInterval(part[part.index(after: at)...]) else { return nil }
                let what = part[..<at]
                let colon = what.firstIndex(of: ":")
                let kind = Message.Kind(rawValue: String(what[..<(colon ?? what.endIndex)]))
                return (kind, colon.map { String(what[what.index(after: $0)...]) }, t)
            }
        }

        /// "1,2.5,4" → [1, 2.5, 4]
        private static func seconds(_ s: String?) -> [TimeInterval] {
            (s ?? "").split(separator: ",").compactMap { TimeInterval($0.trimmingCharacters(in: .whitespaces)) }
        }

        /// "S:text" → (S, text).
        private static func timedText(_ s: String?) -> (at: TimeInterval, text: String)? {
            guard let s, let i = s.firstIndex(of: ":"), let t = TimeInterval(s[..<i]) else { return nil }
            let text = String(s[s.index(after: i)...])
            return text.isEmpty ? nil : (t, text)
        }
    }

    private let options = Options(CommandLine.arguments)
    private lazy var store = ConfigStore(profile: options.profile)
    /// The profile root's history: the primary pair's (and a solo profile's).
    private lazy var primaryHistory = HistoryStore(directory: HistoryStore.defaultDirectory(profile: options.profile))
    /// The current pair's history (the root one while solo).
    private var history: HistoryStore { pairs.current?.history ?? primaryHistory }
    /// v0.15.2 快捷栏 + send counts, shared by the compose panel and the Settings 「表情」 page (counts are built from history once).
    private lazy var stickerPrefs = StickerPrefsModel(store: store, library: stickers.stickers.map(\.id), scanHistory: { [unowned self] in
        self.role.map { StickerPanel.sendCounts(from: self.history.all(), me: $0) }   // prelaunch-C: nil until a role exists (nothing stored)
    })
    private let sprites = SpriteCatalog(root: resourcesRoot().appendingPathComponent("Sprites"))
    private let stickers = StickerCatalog(root: resourcesRoot().appendingPathComponent("Stickers"))
    private let couples = CoupleCatalog(root: resourcesRoot().appendingPathComponent("Couples"))
    private let reactions = ReactionTable(url: resourcesRoot().appendingPathComponent("reactions.json"))
    private lazy var visits = VisitController(sprites: sprites, couples: couples, bubble: bubble, notice: notice)
    /// v0.5 sounds (Resources/Sounds/sounds.json).
    private lazy var sound = SoundPlayer(root: resourcesRoot().appendingPathComponent("Sounds"),
                                         enabled: store.soundEnabled, volume: store.soundVolume, bgmEnabled: store.bgmEnabled)
    /// `--demo` without a saved config: the database is a placeholder, so nothing real is sent.
    private var usingDummyConfig = false
    /// 噜噜中转: the partner version the 「TA 需要升级」 notice was shown for (this launch).
    private var hostedUpgradeNoticeShown: String?

    /// Multi-pair: one channel per pair; `config` / `channel` are the current pair's.
    private lazy var pairs: PairsController = PairsController(env: .init(
        store: store, profileDir: HistoryStore.defaultDirectory(profile: options.profile), primaryHistory: primaryHistory,
        configure: { [weak self] ch, id in self?.configureChannel(ch, pairId: id) },
        changed: { [weak self] in self?.pairsChanged() },
        currentChanged: { [weak self] old in self?.currentPairChanged(old: old) },
        primaryPromoted: { [weak self] in self?.eyedrops.primaryPromoted(); self?.customReminders.primaryPromoted() }))
    /// Settings 「配对」 (rows follow `pairsChanged`).
    private lazy var pairsModel = PairsSettingsModel(actions: .init(
        makeCurrent: { [weak self] id in self?.pairs.setCurrent(id) },
        setAlias: { [weak self] alias, id in self?.setPairAlias(alias, for: id) },
        remove: { [weak self] id in self?.removePair(id) },
        add: { [weak self] in self?.openAddPair() }))
    /// 添加配对 (the welcome window's pairing steps).
    private var addPairWindow: WelcomeWindow?
    /// What the open Settings' 通用 page was built for (window or panel): the current pair and the number of pairs.
    private var settingsBuiltFor: (current: String?, count: Int)?
    /// The 一个人 config (a profile with no pair).
    private var soloConfig: AppConfig?
    private var config: AppConfig? { pairs.current?.entry.config ?? soloConfig }
    private var channel: PairChannel? { pairs.current?.channel }
    /// groups P1: 噜噜客厅 (its own channel, window and record; never touches the pair).
    private lazy var groups: GroupController = GroupController(env: .init(
        store: store, profile: options.profile, sprites: sprites, stickers: stickers,
        appVersion: { AppVersionSource.current },
        dnd: { [weak self] in self.flatMap { $0.dnd.status(now: $0.wallClock) } },
        focus: { [weak self] in self?.toolsStore.pomodoro.focusStatus },
        fullscreen: { [weak self] in self?.fullscreenWatcher.isFullscreen ?? false },
        idleSeconds: { PersonalToolsController.idleSeconds() },
        menuChanged: { [weak self] in self.map { $0.statusMenu?.setGroup($0.groups.inGroup) } },
        petCue: { [weak self] text in self?.showGroupCue(text) ?? false }))

    /// A small notice from my desktop pet for the 客厅 (@me / 开黑集合 while it is closed); 「去客厅」 opens it.
    /// GroupController already checked 勿扰 / 专注 / fullscreen; a hidden pet (or none) shows nothing.
    /// nil = the 客厅 was opened: the cue goes.
    private func showGroupCue(_ text: String?) -> Bool {
        guard let text else { groupNotice.dismiss(); return false }
        guard let pet, !windowsHidden else { return false }
        groupNotice.show(title: L("🏠 客厅"), body: text, actionTitle: L("去客厅"), action: { [weak self] in self?.groups.openLounge() },
                         autoHide: 12, beside: pet.spriteScreenRect)
        return true
    }
    private var statusMenu: StatusMenu!
    private var pet: PetWindow?
    private var petCharacter: Role?
    private var outfit: String?
    private lazy var bubble = BubbleWindow()
    private var compose: ComposeWindow?
    /// Panels built so far (the hidden hooks tell a rebuilt panel from the same one).
    private var composeSerial = 0
    /// Settings while there is no pet on screen (incomplete config, hidden pet, forced self-tests); otherwise Settings
    /// is the panel's 「设置」 tab. Never both at once.
    private var settingsWindow: SettingsWindow?
    /// Fullscreen auto-hide took the pet away while 设置 had unsaved edits: the session waits here (no window, nothing
    /// activated, so the user stays in fullscreen) until the next panel opens and adopts it.
    private var parkedSettings: SettingsSession?
    /// The Settings on screen: the visible panel's 设置 session, else the visible window's.
    private var openSettingsSession: SettingsSession? {
        if let c = compose, c.isVisible, let s = c.settingsSession { return s }
        return settingsWindow?.isVisible == true ? settingsWindow?.session : nil
    }
    /// Hidden hook `seatconfirm accept|cancel`: answers the 换角色 confirmation (before `--seat-confirm`).
    private var seatConfirmOverride: Bool?
    /// How often the 换角色 confirmation was consulted (hidden hooks).
    private var seatConfirmAsks = 0
    private var whatsNewWindow: WhatsNewWindow?   // v0.13
    /// v0.14 one-click updater (daily check = housekeeping `.updateCheck`).
    private lazy var updater = UpdateController(env: .init(
        store: store, options: options.update,
        petRect: { [weak self] in self?.pet?.spriteScreenRect },
        bubble: bubble, notice: notice,
        bubbleFree: { [weak self] in self.map { $0.pet != nil && !$0.windowsHidden && !$0.dndOn && !$0.holdingForFocus } ?? false },
        menuLine: { [weak self] in self?.statusMenu.setUpdateLine($0) },
        needsArm: { [weak self] in self?.housekeeping.setNeedsArm() },
        terminate: { NSApp.terminate(nil) }))
    /// v0.13: the launch check decided on a card for this many new items; shown when the pet is free.
    private var pendingUpgradeCard: Int?
    private lazy var changelog: [ChangelogEntry] =
        (try? Data(contentsOf: resourcesRoot().appendingPathComponent("changelog.json"))).map(Changelog.parse) ?? []
    private var welcome: WelcomeWindow?   // v0.11
    private lazy var notice = NoticeWindow()
    /// 客厅 cues from my pet (@me / 开黑集合 while the 客厅 is closed): its own window, never in the way of the pair's notices.
    private lazy var groupNotice = NoticeWindow()
    /// v0.11: the seat-clash notice is up (a "connected" must not dismiss it).
    private var seatClashShown = false
    private var connection: PairChannel.ConnectionState?
    private var partnerOnline: Bool?

    // v0.4 hide / fullscreen / "你不在的时候…"
    private var hide = HideState()
    /// Whether the pet's windows are currently taken off screen (follows `hide.isHidden`).
    private var windowsHidden = false
    /// Wall-clock time a timed hide ends (for the menu).
    private var hideUntilDate: Date?
    /// ⌃⌥L / "显示" while a fullscreen app is in front: show the pet over it until fullscreen ends.
    private var fullscreenOverride = false
    private let fullscreenWatcher = FullscreenWatcher()
    /// Partner messages that arrived while hidden (and the pair they came from, where they are marked read; nil = a
    /// local / demo item), in arrival order.
    private var awayMessages: [(message: Message, pair: PairSource)] = []
    /// Summary of the last "你不在的时候" batch until the「记录」tab has been looked at.
    private var unseenAway: AwaySummary?
    /// v0.6: partner messages that arrived while our pet was over at theirs (shown on the
    /// "在TA那边的时候" card when it is home again), in arrival order.
    private var tripMessages: [(message: Message, pair: PairSource)] = []
    /// Multi-pair: the pair our pet's trip went to (the current one when the trip started); nil once it is home.
    /// Only that pair's messages can collide with the trip.
    private var tripPair: String?

    // v0.8 勿扰模式 / 省电
    private lazy var dnd = store.dnd
    /// The queued batch (`awayMessages`) holds messages that came in during 勿扰: the card is the 诚意清单.
    private var awayBatchIsDND = false
    // v0.10 partner: while OUR pomodoro focus runs, incoming visits are held like 勿扰 (read from the shared store;
    // PersonalToolsController owns the state).
    private lazy var toolsStore = PersonalToolsStore(defaults: store.defaults)
    private var holdingForFocus: Bool { Visits.isHoldingForFocus(state: toolsStore.pomodoro, now: wallClock) }
    private var awayBatchIsFocus = false
    /// v0.10: partner receipts (「TA 喝啦」) that arrived while our pet was out; shown when it is home again.
    private lazy var unseenAwayTitle = L("🍊 你不在的时候")
    private var dndOn: Bool { dnd.isOn(now: wallClock) }
    private let visibility = VisibilityMonitor()
    private lazy var power = PowerMonitor(forceBattery: options.batteryMode)

    private var role: Role? { config?.role }

    // MARK: v0.11 policy helpers (contentPolicy / partnerIdentity live in the v0.11 modes block)
    /// The character the partner draws, for a message `m` that just arrived (the channel has already noted its
    /// `character`); never the seat's name when something better is known.
    private func partnerCharacter(for m: Message? = nil) -> PetCharacter {
        partnerIdentity?.character ?? m?.character ?? (m?.from ?? role?.partner).map(PetCharacter.init) ?? .lumei
    }
    /// My own drawn character as the sprite catalog's key.
    private var myCharacterRole: Role? { config.flatMap { Role(rawValue: $0.myCharacter.rawValue) } }
    // MARK: end v0.11 policy

    /// v0.7 "大小" of everything on this desk (`petScale`; `--scale` overrides it for one run).
    private lazy var petScale: Double = options.scale.map(PetScale.clamp) ?? store.petScale
    /// A size chosen while the home pet is out on a trip / in a meeting: applied once it is back.
    private var pendingHostScale: Double?

    func applicationDidFinishLaunching(_ notification: Notification) {
        // UI language: before any window or menu is built (docs/i18n.md; Chinese until ENGLISH is released)
        L10n.boot(defaults: store.defaults, arguments: CommandLine.arguments)
        L10n.currentTA = { [weak self] in   // {ta} in English texts: the current pair's own name, else partner / friend
            guard let self, let config = self.config, config.effectiveMode != .solo else { return nil }
            return L10n.TA(name: self.pairs.current?.entry.alias,
                           friend: config.effectiveMode == .friend || self.partnerIdentity?.mode == .friend)
        }
        // Presence: sign off when the Mac sleeps, report back at once when it wakes.
        let ws = NSWorkspace.shared.notificationCenter
        ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.pairs.signOffAll(); self?.groups.sleep() }
        }
        ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.checkDNDExpiry(reason: "wake")
                self?.pairs.resumeAll()   // v0.17: the sleep sign-off ended the presence loops; restart them
                self?.groups.wake()
                self?.refreshLocation(userInitiated: false, minGap: 300)   // v0.14.1: the Mac may have moved (no-op unless 「使用我现在的位置」 is on)
                self?.refreshWeather(force: false)   // v0.12: overdue after sleep → fetch now (no-op when nothing needs weather)
            }
        }
        if options.forceDark { NSApp.appearance = NSAppearance(named: .darkAqua) }
        AppMenus.install()   // Edit menu: ⌘C / ⌘V / ⌘A work in text fields
        DockPresence.shared.always = store.showInDock
        if options.selftestReopen { DispatchQueue.main.async { [weak self] in self?.runReopenSelfTest() } }
        if options.selftestPaste { DispatchQueue.main.async { [weak self] in self?.runPasteSelfTest() } }
        statusMenu = StatusMenu()
        statusMenu.onSettings = { [weak self] in self?.openSettings() }
        statusMenu.onChangeOutfit = { [weak self] in self?.changeOutfit() }
        statusMenu.onTogglePin = { [weak self] in self?.togglePin() }
        statusMenu.onOutfitBack = { [weak self] in self?.outfitBack() }
        statusMenu.onChooseOutfit = { [weak self] o in self?.chooseOutfit(o) }
        statusMenu.onGoVisit = { [weak self] in self?.goVisit() }
        statusMenu.onPeek = { [weak self] in self?.peekAtPartner() }   // v0.14.3
        statusMenu.onSelectPair = { [weak self] id in self?.pairs.setCurrent(id) }   // multi-pair 和谁玩
        statusMenu.onAddPair = { [weak self] in self?.openAddPair() }
        statusMenu.onWhatsNew = { [weak self] in self?.openWhatsNew(page: .updates) }   // v0.13
        statusMenu.onSetupTodos = { [weak self] in self?.openWhatsNew(page: .todos) }
        statusMenu.onPingUpgrade = { [weak self] cutoff in self?.pingPartnerToUpgrade(stoppedButton: cutoff) }   // v0.15.5
        statusMenu.onCopyReminder = { [weak self] in self?.copyReminder(self?.pairs.current) }
        statusMenu.onCopyDownloadAddress = { [weak self] in self?.copyDownloadAddress() }
        statusMenu.onUpdateSelf = { [weak self] in self?.updater.updateTapped() }   // 停用旧版本
        statusMenu.onCheckUpdate = { [weak self] in self?.updater.check(manual: true) }   // v0.14
        statusMenu.onFeedback = { [weak self] in self?.openFeedback() }   // v0.29
        statusMenu.onWardrobe = { [weak self] in self?.openWardrobe() }   // v0.30 造型衣橱
        statusMenu.onUpdateTapped = { [weak self] in self?.updater.updateTapped() }
        statusMenu.onOpen = { [weak self] in
            self?.evaluateUpgradeNudge()   // 停用旧版本: also for a TA who is offline (no presence read to trigger it)
            self?.syncSetupTodoMenu()   // v0.13: recomputed each time the menu opens
            self?.checkDNDExpiry(reason: "menu")
            self?.noteActivity("menu")
        }
        statusMenu.onCompose = { [weak self] in self?.composeShortcut() }
        statusMenu.onLounge = { [weak self] in self?.groups.openLounge() }   // groups P1: 🏠 客厅
        statusMenu.onGather = { [weak self] in self?.groups.gather() }
        statusMenu.onGroupSettings = { [weak self] in self.map { GroupSettingsWindow.show(model: $0.groups.settings) } }
        statusMenu.onHide = { [weak self] option in self?.hidePet(option) }
        statusMenu.onShow = { [weak self] in self?.showPetAgain(reason: "menu") }
        statusMenu.setOutfitChangeEnabled(false)
        statusMenu.setOutfitPinned(false)
        statusMenu.onSoundEnabled = { [weak self] on in self?.setSoundEnabled(on) }
        statusMenu.onSoundVolume = { [weak self] v in self?.setSoundVolume(v) }
        statusMenu.onBGM = { [weak self] on in self?.setBGM(on) }
        refreshSoundMenu()
        statusMenu.onScale = { [weak self] s in self?.setPetScale(s, source: "menu") }
        visits.setPetScale(CGFloat(petScale))
        refreshScaleMenu()
        NSLog("[lulu] pet scale: %.2f (%@)", petScale, options.scale != nil ? "--scale" : "saved or default")
        groups.start()   // groups P1: 噜噜客厅 (independent of the pair)
        PairHooks.start(self)   // multi-pair test hooks (--demo-hooks --pair-control F only)
        statusMenu.setGroup(groups.inGroup)

        if let limit = options.visitorMaxStay { visits.visitorMaxStay = limit; NSLog("[lulu] visitor max stay: %.0f s (--visitor-max-stay)", limit) }
        bubble.onDismiss = { [weak self] item in
            if let m = item.message {
                self?.markRead(m, from: item.pair)
                NSLog("[lulu] read: %@ ts %lld (acknowledged)", m.kind.rawValue, m.ts)
            }
            item.alsoRead.forEach { self?.pairs.markRead($0.0, pair: $0.1) }
            // All read: the away replay is over (before the visitor's leave sound).
            if self?.bubble.isShowingSomething == false { self?.sound.endAwayOnly() }
            self?.visits.bubbleDismissed()
            self?.somethingEnded()   // a bubble being read holds up a due quiet / doze / rotation
        }
        bubble.onShow = { [weak self] item in
            self?.petMoved()   // v0.12.1: anchor per item (my own bubbles stay on the home pet)
            if case .card = item.content { self?.sound.play(.awaySummary) } else { self?.sound.play(.bubble) }
        }
        bubble.onReplyModeChanged = { [weak self] replying in
            if replying {
                self?.visits.holdVisitorForReply()
            } else {
                self?.replyStickers?.dismiss()
                self?.visits.bubbleDismissed()
            }
        }
        bubble.onReply = { [weak self] item, text, sticker in
            self?.sendBubbleReply(text, sticker: sticker, to: item)
        }
        bubble.onPickSticker = { [weak self] item in self?.openReplyStickers(for: item) }
        bubble.onSuspend = { [weak self] in self?.replyStickers?.dismiss() }
        visits.onSound = { [weak self] keys, who in
            self?.sound.playFirstAvailable(keys, visitor: who, allowIntimate: self?.visits.policy.allowsIntimateAutomatically ?? true)
        }
        // v0.11 friends: the visitor is the partner's character; intimate clips / sounds follow the policy (v0.26: friend
        // mode plays an intimate clip only for an intimate sticker; intimate voice lines stay couple-only).
        visits.identity = { [weak self] in
            guard let self else { return (nil, .couple) }
            return (self.partnerIdentity?.character, self.contentPolicy)
        }
        visits.onLayoutChanged = { [weak self] in
            self?.applyPendingHostScale()
            self?.petMoved()
            self?.somethingEnded()   // a visit may have held up a due quiet / doze / rotation
        }
        visits.onNoVisitor = { [weak self] e in self?.showOnHomePet(e) }
        // Phase 3: a message that waited too long for another pair's visitor (or found the queue full): its bubble on the
        // home pet (anchored there even while a visitor is here), unread, without sound or animation.
        visits.onLateVisit = { [weak self] events in
            guard let self else { return }
            events.compactMap(\.bubble).forEach(self.bubble.enqueueAtHome)
            self.petMoved()
        }
        // prelaunch-B15: a 喝了 / 等会儿 reply that couldn't ride the return toast (trip reset, bounce, collision)
        // shows as the usual small bubble on the home pet instead of being dropped.
        visits.returnToast = { [weak self] m in self?.reactions.returnToast(kind: m.kind, stickerId: m.stickerId) }
        visits.onToastLost = { [weak self] line in
            guard let self else { return }
            NSLog("[lulu] remind reply: return toast lost, showing at home: %@", line)
            self.bubble.enqueueAtHome(BubbleItem(header: self.partnerCharacter().displayName, content: .text(line), autoHide: 4))
            self.petMoved()
        }
        visits.onHome = { [weak self] in
            let trip = self?.tripPair
            self?.tripPair = nil
            self?.playTripCard(tripPair: trip)
        }
        visits.outfitFor = { [weak self] character in
            guard let self else { return nil }
            return self.pinnedOutfit(for: character).flatMap { self.sprites.outfits(for: character).contains($0) ? $0 : nil }
        }
        visits.configureVisitor = { [weak self] w in
            w.onClick = { [weak w] in w.map { self?.petClicked($0) } }
            w.onCompose = nil   // double-click only opens compose on your OWN pet, not on the visitor
            w.contextMenu = { self?.statusMenu.menu }
            w.onInteraction = { self?.noteActivity("visitor click") }
        }

        // v0.8 勿扰模式
        statusMenu.onDNDStart = { [weak self] d in self?.startDND(d, source: "menu") }
        statusMenu.onDNDMood = { [weak self] m in self?.setDNDMood(m) }
        statusMenu.onDNDOff = { [weak self] in self?.endDND(reason: "menu") }
        checkDNDExpiry(reason: "launch")
        if dndOn { NSLog("[lulu] dnd: still on from before (%@)", dnd.statusLine()) }
        statusMenu.setDND(dnd)
        setUpHousekeeping()   // v0.8.1: one timer for 勿扰 / hide ends, quiet, doze, fidgets, outfit rotation
        tools.onOpenSettings = { [weak self] in self?.openSettings(page: .tools) }
        tools.onOpenPanel = { [weak self] in self?.openCompose(tab: .tools) }
        tools.testSnoozeDelay = options.demoSnoozeDelay
        customReminders.testSnoozeDelay = options.demoSnoozeDelay
        customReminders.onChange = { [weak self] in self?.tools.panel.objectWillChange.send() }
        tools.custom = customReminders   // v0.30 自定义提醒 (synced between my devices)
        tools.start(menu: statusMenu)   // v0.10: 🍅 / 提醒 menus, restore the pomodoro, arm the reminders
        eyedrops.start()   // v0.18 (after tools: it chains the menu's onToolsOpen)
        customReminders.start()
        // v0.14.4: 「喝了」 on the re-reminder a partner-remind 等会儿 caused → tell TA 「终于做到了」.
        NotificationCenter.default.addObserver(forName: PersonalToolsNotification.didCompleteLate, object: nil, queue: .main) { [weak self] n in
            guard let kind = (n.userInfo?["kind"] as? String).flatMap(ReminderKind.init(rawValue:)), let ackOf = n.userInfo?["ackOf"] as? String else { return }
            let origin = RemindSnoozeOrigin(ackOf: ackOf, at: 0, pair: n.userInfo?["pair"] as? String)   // no pair: an older record
            MainActor.assumeIsolated {
                guard let self else { return }
                // Multi-pair: the pair whose reminder was snoozed; a pair removed meanwhile gets nothing (never another one).
                let pair: String?
                switch origin.lateReceiptTarget(pairs: self.pairs.all.map(\.id), pairContainingAck: self.pairs.pairId(containing: ackOf)) {
                case .pair(let id): pair = id
                case .current: pair = nil
                case .drop:
                    NSLog("[lulu] remind %@: done after all, but its pair is gone: no receipt", kind.rawValue)
                    return
                }
                guard let role = self.myRole(in: pair) else { return }
                self.transmit(RemindReply(kind: kind, answer: .now, late: true).message(from: role, ackOf: ackOf), to: pair)
            }
        }
        tools.onFocusEnded = { [weak self] in DispatchQueue.main.async { self?.releaseFocusHold(reason: "focus ended"); self?.showUpgradeCardIfFree() } }   // after the controller saved the new phase
        housekeeping.setNeedsArm()
        // v0.8 省电
        visibility.onChange = { [weak self] unseen, why in self?.visibilityChanged(unseen, why: why) }
        visibility.start()
        power.onChange = { [weak self] _ in self?.applyPower() }
        power.start()

        registerHotkeys()
        fullscreenWatcher.screen = { [weak self] in
            guard let pet = self?.pet else { return NSScreen.main }
            return NSScreen.screens.first { $0.frame.contains(NSPoint(x: pet.frame.midX, y: pet.frame.minY + 1)) } ?? NSScreen.main
        }
        fullscreenWatcher.onChange = { [weak self] fs in self?.fullscreenChanged(fs) }
        LuluWindowLevel.alwaysOnTopFullscreen = store.alwaysOnTopFullscreen
        if store.alwaysOnTopFullscreen && store.autoHideInFullscreen {
            store.autoHideInFullscreen = false
        }
        setAutoHideFullscreen(store.autoHideInFullscreen)
        refreshOverlayWindowLevels()

        let migrated = store.runMigrations()
        if !migrated.isEmpty { NSLog("[lulu] migrated local data to schema %ld", store.schemaVersion) }
        reconcileProfile()
        NSLog("[lulu] history: %ld messages in %@", primaryHistory.count, primaryHistory.fileURL.path)

        if let p = options.demoMyPlace { weatherStore.myPlace = p }   // v0.12 --demo-my-place (temp profiles)
        if options.demoMyPlaceAuto { weatherStore.myPlaceAuto = true }   // v0.14.1 (temp profiles)
        // v0.13: was there a saved config before this launch? (old user vs. new user, see `Changelog.plan`)
        let hadConfig = store.load() != nil
        if let seen = options.demoWhatsNewSeen { store.whatsNewSeen = seen }
        var loaded = store.load()
        if loaded?.isComplete != true, options.demo {
            loaded = AppConfig(role: options.role ?? .lulu,
                               pairCode: "ABCDEFGHJKLMNPQRSTUVWXYZ",
                               databaseURL: "https://example-default-rtdb.firebaseio.com",
                               mode: options.demoMode, character: options.demoCharacter)
            usingDummyConfig = true
        }
        // --- v0.11 welcome: only for a config that is not complete AND has no mode (a complete config never sees it)
        if let step = options.demoWelcome {
            WelcomeWindow.demoStep = step
            WelcomeWindow.demoMode = options.demoMode ?? .couple
            openWelcome()
        } else if usingDummyConfig, var cfg = loaded {
            // Not persisted: the dummy pair only lives for this run.
            if let r = options.role { cfg.role = r }
            var demo = PairsState()
            if case .failure = demo.add(cfg, alias: nil, now: 0) { soloConfig = cfg }
            applyProfile(demo)
        } else {
            switch PairsLaunch.decide(pairs: store.pairs, legacy: loaded) {
            case .paired:
                var state = store.pairs ?? PairsState()
                if let r = options.role, state.items.count == 1 { state.items[0].config.role = r }   // this run only
                applyProfile(state)
            case .solo:
                soloConfig = loaded.map { cfg in options.role.map { var c = cfg; c.role = $0; return c } ?? cfg }
                applyProfile()
            case .welcome:
                openWelcome()
            case .settings:
                openSettings()
            }
        }
        // --- end v0.11 welcome
        planUpgradeCard(hadConfig: hadConfig)
        startCutoff()
        checkFeedbackReplies(force: true)   // §51
        syncSetupTodoMenu()
        if let text = options.demoFeedback {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self else { return }
                self.openFeedback()
                if text != "-" { self.feedbackWindow?.model.text = text }
                if let t = self.options.demoFeedbackSend {
                    DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.feedbackWindow?.model.send() }
                }
            }
        }
        if let look = options.demoWardrobe {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self else { return }
                self.openWardrobe()
                guard let w = self.wardrobeWindow else { return }
                if look == "dark" { w.appearance = NSAppearance(named: .darkAqua) } else if look == "light" { w.appearance = NSAppearance(named: .aqua) }
                if let h = self.options.demoWardrobeHover { w.model.hover(h, true) }
                if let f = self.options.demoWardrobeFocus { w.model.focusRequest = f }
            }
        }
        for (step, t) in options.demoWardrobeSteps {   // the window's actions, as its buttons call them (tests)
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self else { return }
                let arg = step.split(separator: ":").dropFirst().first.map(String.init) ?? ""
                switch step.split(separator: ":").first.map(String.init) ?? "" {
                case "wear": self.performWardrobe(.wear(arg))
                case "pin": self.performWardrobe(.pin(arg))
                case "unpin": self.performWardrobe(.unpin)
                case "auto": self.performWardrobe(.setAutoRotate(arg == "on"))
                case "exclude": self.performWardrobe(.setExcluded(arg, true))
                case "include": self.performWardrobe(.setExcluded(arg, false))
                case "random": self.changeOutfit()
                default: break
                }
                NSLog("[lulu] demo: wardrobe %@ → %@; %@", step, self.wardrobeWindow?.model.logLine ?? "(no window)", self.statusMenu.pinItemDescription)
            }
        }
        if let page = options.demoWhatsNew {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.openWhatsNew(page: page) }
        }
        if let t = options.demoUpdateCheck {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.updater.check(manual: true) }
        }
        if let t = options.demoPingUpgrade {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self else { return }
                NSLog("[lulu] demo: pressing 叫 TA 升级 (status %@)", String(describing: self.upgradePingStatus()))
                if let w = self.whatsNewWindow, w.isVisible { w.model.sendPing() } else { self.pingPartnerToUpgrade() }
            }
        }
        for s in options.demoWelcomeSteps {
            DispatchQueue.main.asyncAfter(deadline: .now() + s.at) { [weak self] in self?.welcome?.demoAction(s.action) }
        }
        if let t = options.demoSettingsCopy {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                self?.openSettingsSession?.demoCopyCode()
                NSLog("[lulu] demo: settings 复制 → %@", PairingDraft.pasteboard.string(forType: .string).map { String($0.prefix(3)) + "…" } ?? "(nothing)")
            }
        }
        if let t = options.demoSettingsEditCode {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                self?.openSettingsSession?.demoEditCode()
                NSLog("[lulu] demo: settings 改配对码…")
            }
        }
        if let d = options.demoDeleteDialog {
            DispatchQueue.main.asyncAfter(deadline: .now() + d.after) { [weak self] in self?.demoDeleteDialog(answer: d.answer) }
        }
        if let d = options.demoDeleteHosted {
            DispatchQueue.main.asyncAfter(deadline: .now() + d.after) { [weak self] in
                NSLog("[lulu] demo: deleting our data on the relay (%@ local history)", d.wipeHistory ? "wipe" : "keep")
                self?.deleteHostedData(confirmed: d.wipeHistory)
            }
        }
        if let t = options.demoUpdateNow {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.updater.updateTapped() }
        }

        if options.demoBubble || options.demoSticker { runDemoBubbles(text: options.demoBubble) }
        if options.demoSleep { pet?.setSleeping(true) }
        if options.demoNotice || options.demoOffline || options.demoLink != nil {
            connectionChanged(options.demoNotice ? .misconfigured(L("数据库地址有误 (HTTP 404)")) : .offline(options.demoLink ?? .offline))
            if !options.demoCompose, !options.demoSettings {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in self?.showNotConnectedNotice() }
            }
        }
        if options.demoUnsent {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.runDemoUnsent() }
        }
        if options.demoSettings {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.openSettings() }
        }
        if let (c, t) = options.demoSettingsCharacter {
            DispatchQueue.main.asyncAfter(deadline: .now() + t - 1) { [weak self] in self?.openSettings() }
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.openSettingsSession?.demoPickCharacter(c) }
        }
        if let t = options.demoSeatClash {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.seatClashChanged(true) }
        }
        if options.demoCompose || options.demoSoloCompose {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                self?.openCompose(tab: self?.options.demoComposeTab == "tools" ? .tools : self?.options.demoComposeTab == "history" ? .history : .compose)
            }
        }
        if options.demoPoke, let role {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
                self?.receive(.poke(from: role.partner), live: true, from: nil)
            }
        }
        if options.demoVisit || options.demoMerge { runDemoVisit() }
        if let online = options.demoGoOnline {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                guard let self else { return }
                self.connectionChanged(.connected)
                self.partnerOnlineChanged(online)
                self.goVisit(explicit: false)
            }
        }
        if let delay = options.demoDismissBubble {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self else { return }
                NSLog("[lulu] demo: dismissing bubbles")
                while self.bubble.isShowingSomething { self.bubble.dismissCurrent() }
            }
        }
        for s in options.autoSend {
            let delay = s.at > 1e12 ? (s.at - Date().timeIntervalSince1970 * 1000) / 1000 : s.at
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, delay)) { [weak self] in
                NSLog("[lulu] auto-send %@%@", s.kind.rawValue, s.arg.map { ":\($0)" } ?? "")
                self?.autoSendNow(s.kind, arg: s.arg)
            }
        }
        for t in options.autovisit {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] autovisit at %.0f s", t)
                self?.goVisit(explicit: false)
            }
        }
        if options.autotest {
            DispatchQueue.main.asyncAfter(deadline: .now() + 5.0) { [weak self] in self?.runAutotest() }
        }
        if let delay = options.demoTogglePinAfter {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.togglePin() }
        }
        runV04Demos()
        runV05Demos()
        DemoHooks.start(openCompose: { [weak self] in self?.pet?.onCompose?() },   // --demo-hooks (scripted recordings)
                        petRect: { [weak self] in self?.pet?.visibleSpriteScreenRect })
        if let s = options.demoPomodoro { DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in self?.tools.demoPomodoro(focusSeconds: s) } }
        for (kind, t) in options.demoReminders { tools.demoReminder(kind, after: t) }
        // Background music (if turned on) once at launch, when the pet is on screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            guard let self, !self.windowsHidden else { return }
            self.sound.playBGMOnce(reason: "launch")
        }
        DemoRecorder.startIfRequested()   // --record DIR (README demo GIFs)
        if let dir = options.snapshotDir {
            if options.snapshotAt.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
                    DebugSnapshot.capture(into: URL(fileURLWithPath: dir))
                }
            }
            for t in options.snapshotAt {
                DispatchQueue.main.asyncAfter(deadline: .now() + t) {
                    DebugSnapshot.capture(into: URL(fileURLWithPath: dir).appendingPathComponent(String(format: "t%05.2f", t)))
                }
            }
        }
    }

    /// Hidden self-test (`--selftest-reopen`, run with an empty profile): Welcome closed with no config must come back
    /// from the menu-bar 设置… and from a Dock click, never as the raw Settings form.
    private func runReopenSelfTest() {
        func state(_ what: String) {
            NSLog("[lulu] selftest reopen: %@ → welcome %@, settings %@, pet %@", what,
                  welcome?.isVisible == true ? "visible" : "hidden", openSettingsSession != nil ? "visible" : "hidden",
                  pet == nil ? "none" : "shown")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            guard let self else { return }
            state("launch")
            self.welcome?.close(); state("welcome closed")
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                guard let self else { return }
                self.statusMenu.onSettings?(); state("menu 设置…")  // i18n-ignore: test hook output
                self.welcome?.close()
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                    guard let self else { return }
                    _ = self.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false); state("Dock click")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                        // Once more while Welcome is still open: it comes to the front, no second window.
                        _ = self?.applicationShouldHandleReopen(NSApp, hasVisibleWindows: true); state("Dock click again")
                        NSApp.terminate(nil)
                    }
                }
            }
        }
    }

    /// Dock icon clicked (only visible while Settings is open or with 在程序坞中显示图标 on).
    /// Hidden self-test: ⌘V must reach a focused text field via the (invisible) Edit menu.
    private func runPasteSelfTest() {
        openSettings(force: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let win = self?.settingsWindow else { NSLog("[lulu] selftest paste: no settings window"); return }
            func fields(_ v: NSView) -> [NSTextField] {
                var out: [NSTextField] = []
                if let f = v as? NSTextField, f.isEditable { out.append(f) }
                for sub in v.subviews { out += fields(sub) }
                return out
            }
            let editable = win.contentView.map(fields) ?? []
            guard let field = editable.last else { NSLog("[lulu] selftest paste: no editable field"); return }
            field.stringValue = ""
            win.makeKeyAndOrderFront(nil)
            win.makeFirstResponder(field)
            let ev = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
                                      windowNumber: win.windowNumber, context: nil, characters: "v",
                                      charactersIgnoringModifiers: "v", isARepeat: false, keyCode: 9)!
            let handled = NSApp.mainMenu?.performKeyEquivalent(with: ev) ?? false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                let text = (win.firstResponder as? NSText)?.string ?? field.stringValue
                NSLog("[lulu] selftest paste: menu handled=%@ fields=%d pasted=\"%@\"", handled ? "yes" : "no", editable.count, text)
                NSApp.terminate(nil)
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if config == nil { openSettings() }   // → Welcome while there is no mode yet
        else if hide.isHidden { showPetAgain(reason: "dock") }
        else { composeShortcut() }
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        DemoRecorder.shared?.finish()
        // Tell the partner right away that we're gone (otherwise it takes up to 75 s to notice).
        if !usingDummyConfig { pairs.signOffAll() }   // every pair at once, one shared deadline
        pairs.stopAll()
        groups.signOff()
        PetNeighbors.unregister()
    }

    // MARK: Config → channel + pet

    private static let stalePokeMs: Int64 = 5 * 60 * 1000
    /// The「记录」live chat counts as "being read" only with input in the last minute (HID idle time).
    private static let liveChatActiveSeconds: TimeInterval = 60
    private var shownMisconfigNotice = false

    /// The legacy `config` wins over the pair list (an older build, Settings or Welcome may have written it). A friend
    /// pair that became the primary on the way takes over the legacy keys and root files (the old primary's are
    /// archived, never deleted).
    private func reconcileProfile() {
        if store.pairs == nil { store.migratePairsV1() }   // no config yet when the migration ran (Welcome came later)
        let before = store.pairs?.primary?.id
        let removals = store.reconcilePairs()
        if let old = before, let new = store.pairs?.primary?.id, new != old,
           removals.contains(where: { $0.removed.id == new || $0.newPrimary?.id == new }) {
            pairs.promote(new, replacing: old)
        }
        // With at most one pair the legacy config's character is the profile's.
        if (store.pairs?.items.count ?? 0) <= 1, let c = store.load()?.myCharacter, store.profileCharacter != c {
            store.profileCharacter = c
        }
    }

    /// The profile → channels + pet. Every pair gets a channel that publishes my presence; the current one drives the
    /// menu bar, the visitor and sends. `override`: a state for this run only (`--demo`, `--role`); else the stored one.
    private func applyProfile(_ override: PairsState? = nil) {
        let next = override ?? store.pairs ?? PairsState()
        guard let cfg = next.currentEntry?.config ?? soloConfig else { return }
        // prelaunch-B10: what was queued / waiting belongs to the old mode / seat / pair code — never show it under the new one.
        if Self.seatChanged(from: config, to: cfg) { dropQueued(from: nil) }
        // v0.11: leaving a seat (solo, or another seat / code): `load` tells that partner right away that it is empty.
        pairs.load(next, signOffLeaving: !usingDummyConfig, runOnly: override != nil && override != store.pairs)
        applyCurrentPair(cfg)
    }

    /// The current pair's mode, seat or code is not the one before (`previous`).
    private static func seatChanged(from previous: AppConfig?, to cfg: AppConfig) -> Bool {
        cfg.effectiveMode != previous?.effectiveMode || cfg.role != previous?.role || cfg.pairCode != previous?.pairCode
    }

    /// Takes queued messages (勿扰 / hidden / focus batch, trip card) out of the queues: those of `pair` (removed, or
    /// re-paired), or every one (nil: the whole profile was applied again with another seat).
    private func dropQueued(from pair: String?) {
        if let pair {
            awayMessages.removeAll { $0.pair == pair }
            tripMessages.removeAll { $0.pair == pair }
        } else {
            awayMessages = []
            tripMessages = []
        }
        if awayMessages.isEmpty {
            awayBatchIsDND = false
            awayBatchIsFocus = false
            unseenAway = nil
        }
        statusMenu.setUnseen(awayMessages.count)
    }

    /// The current pair's channel is new (the profile was applied, or Settings re-paired it / changed 我的角色): the
    /// menu bar, the pet (my character, the seat) and the visitor start again from `cfg`.
    private func applyCurrentPair(_ cfg: AppConfig) {
        partnerOnline = nil
        shownMisconfigNotice = false
        seatClashShown = false
        statusMenu.setSeatClash(false)   // prelaunch-B9: the status line must not keep the old seat's clash
        bubble.clearAll()
        notice.dismiss()
        statusMenu.setSolo(cfg.effectiveMode == .solo)
        statusMenu.setPartnerFocus(nil, name: partnerName)
        statusMenu.setPartnerDND(nil)
        statusMenu.setVersionLine(nil)
        // v0.2: the desktop shows my own character (the profile's); the partner's comes to visit.
        let character = usingDummyConfig ? cfg.myCharacter : store.profileCharacter ?? cfg.myCharacter
        let sprite = Role(rawValue: character.rawValue) ?? cfg.role

        guard let ch = channel else {
            // v0.11 一个人: no channel at all; the pet lives on its own.
            connection = nil
            statusMenu.setConnection(nil)
            showPet(for: sprite, seat: cfg.role)
            if let pet { visits.setHost(pet, character: sprite) }
            tools.syncFocus()
            refreshScaleMenu()
            applyHidden()   // the menu's 隐藏 / 显示 title carries the pet's name
            applyPower()
            applyDND()
            weatherConfigChanged()   // v0.12
            NSLog("[lulu] mode: solo, character %@ (no channel)", cfg.myCharacter.rawValue)
            return
        }

        statusMenu.hosted = ch.isHosted
        tools.syncFocus()   // v0.10: a focus round in progress goes out with the new channels' heartbeats
        connection = .connecting
        statusMenu.setConnection(.connecting)
        statusMenu.setPartnerOnline(nil)
        showPet(for: sprite, seat: cfg.role)
        if let pet { visits.setHost(pet, character: sprite, seat: cfg.role) }
        refreshScaleMenu()
        applyPower()
        applyDND()
        if let m = options.demoPartnerDND { statusMenu.setPartnerDND(DNDStatus(mood: m.rawValue, untilMs: 0)) }
        if let minutes = options.demoPartnerFocus {
            statusMenu.setPartnerFocus(FocusStatus(until: nowMs() + Int64(minutes * 60_000)), name: partnerName)
        }
        weatherConfigChanged()   // v0.12
    }

    /// A pair's channel was built (`PairsController.load`): my presence (who I am, version, city, 勿扰, focus, look,
    /// power timings) goes out on every pair, then its callbacks are wired.
    private func configureChannel(_ ch: PairChannel, pairId: String) {
        let cfg = ch.config
        if ch.isHosted { NSLog("[lulu] server: 噜噜中转 (%@), %@", HostedRelay.url(config: cfg, defaults: store.defaults), Redact.config(cfg)) }
        // --- v0.11: heartbeats carry who I am (character / mode / device); a second machine on my seat is noticed
        ch.setIdentity(character: cfg.myCharacter, mode: cfg.effectiveMode, device: store.deviceId)
        // v0.19: heartbeats also keep `devices/<seat>/<deviceId>` = {kind, activeAt, at} fresh (HID idle, honours --fake-idle)
        ch.idleSeconds = { PersonalToolsController.idleSeconds() }
        ch.setAppVersion(AppVersionSource.current)   // v0.11.2: nil outside a bundle = not published
        if let s = options.seatCheckInterval { ch.seatCheckInterval = s }
        if options.presenceFast {
            ch.heartbeatInterval = 2
            ch.presencePollInterval = 2
            ch.presenceThresholdMs = 6_000
        } else {
            let p = PowerProfile.current(onBattery: power.onBattery)
            ch.heartbeatInterval = p.heartbeat
            ch.presencePollInterval = p.presencePoll
        }
        ch.dnd = dnd.status(now: wallClock)
        ch.setPlace(weatherStore.myPlace)   // v0.12: heartbeats carry my city from the first one
        ch.setLook(presenceLook)   // v0.14.2: the first heartbeat already carries outfit + pose
        tools.syncFocus(on: ch)   // v0.10
        wireChannel(ch, pairId: pairId)
    }

    /// The channel's callbacks. prelaunch-A: each ignores a channel that has been replaced / stopped; the ones about
    /// the partner (presence, identity, online, 勿扰, focus, connection, seat clash) only follow the current pair.
    private func wireChannel(_ ch: PairChannel, pairId: String) {
        ch.onSeatClash = { [weak self, weak ch] clash in
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }
            self.seatClashChanged(clash)
        }
        ch.onPartnerPresence = { [weak self, weak ch] _ in
            self?.pairs.partnerChanged()   // 和谁玩 rows (every pair)
            self?.evaluateCutoffNotices()   // 停用旧版本: any pair's TA below the minimum (a notice once per launch)
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }   // prelaunch-A
            if let p = ch.partnerPresence {   // v0.23: one line per change (hosted interop checks read it)
                let line = "place \(p.place?.name ?? "-"), outfit \(p.outfit ?? "-"), dnd \(p.dnd?.mood ?? "-"), app \(p.app ?? "-")"
                if line != self.lastPartnerPresenceLog { self.lastPartnerPresenceLog = line; NSLog("[lulu] partner presence: %@", line) }
            }
            self.evaluateUpgradeNudge()
            self.partnerPlaceMaybeChanged()   // v0.12
            self.refreshComposeWeatherCard()  // v0.15.1 TA's status tag
        }
        ch.onPartnerIdentity = { [weak self, weak ch] id in
            self?.pairs.partnerChanged()   // 和谁玩 rows (every pair)
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }   // prelaunch-A
            NSLog("[lulu] partner identity: %@ / %@", id.character.rawValue, id.mode.rawValue)
            self.partnerIdentityChanged()
        }
        // Every pair's messages play in full (the sender's name on the bubbles) and are marked read in their own pair.
        ch.onMessage = { [weak self, weak ch] m, live in
            guard let self, let ch, let rt = self.pairs.runtime(of: ch) else { return }   // prelaunch-A
            self.pairs.noteDelivered(m, pair: rt.id)
            self.receive(m, live: live, from: rt.id)
            self.readViewedHistory()   // the 记录 showing this pair is open: read on arrival
        }
        ch.onPartnerOnline = { [weak self, weak ch] online in
            self?.pairs.partnerChanged()   // 和谁玩 rows (every pair)
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }   // prelaunch-A
            self.partnerOnlineChanged(online)
        }
        // v0.26: a message that did not go out (quick tries used up, 噜噜中转 too full, refused): 「没发出去 · 重发」 in
        // 记录, and once per session the helper next to the pet (hosted: 自建数据库 → 怎么建). Never sent later by itself.
        ch.onSendFailed = { [weak self, weak ch] m, trouble in
            guard let self, let ch, let rt = self.pairs.runtime(of: ch) else { return }
            self.sendFailed(m, trouble: trouble, hosted: ch.isHosted, pair: rt.id)
        }
        ch.onUnsentChanged = { NotificationCenter.default.post(name: HistoryModel.unsentDidChange, object: nil) }
        // prelaunch-A: a backlog of > 50 partner messages was folded (only the newest 50 reach `receive`; the older
        // ones are already in history, marked read) — say so once, they're in 记录.
        ch.onMessagesFolded = { [weak self, weak ch] count in
            guard let self, let ch, let rt = self.pairs.runtime(of: ch) else { return }
            NSLog("[lulu] backlog folded: %ld older message(s) only in history", count)
            let who = self.pairs.isCurrent(ch) ? "" : "\(self.pairs.displayName(rt.id)) "
            self.pet?.showToast(L("{who}还有 {n} 条更早的话在「记录」里", ["who": who, "n": count]))
        }
        ch.onPartnerDND = { [weak self, weak ch] d in
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }   // prelaunch-A
            NSLog("[lulu] partner dnd: %@", d.map { DND.partnerStatusLine($0) + " until \($0.untilMs)" } ?? "off")
            self.statusMenu.setPartnerDND(d)
        }
        ch.onPartnerFocus = { [weak self, weak ch] f in
            guard let self, let ch, self.pairs.isCurrent(ch) else { return }   // prelaunch-A
            NSLog("[lulu] partner focus: %@", f.map { "until \($0.until)" } ?? "off")
            self.statusMenu.setPartnerFocus(f, name: self.partnerName)
        }
        ch.onConnection = { [weak self, weak ch] state in
            // `--demo-notice` / `--demo-offline` pin a fake state for snapshots.
            guard let self, let ch, self.pairs.isCurrent(ch), !self.options.demoNotice, !self.options.demoOffline, self.options.demoLink == nil else { return }
            self.connectionChanged(state)
        }
    }

    // MARK: v0.12 weather: city picker + compose line (Task 2)

    /// City search for the picker: Open-Meteo, or `FakeWeather.places` filtered by the query with `--fake-weather`.
    /// v0.13.1: open the Open-Meteo connection while the city picker is coming up, so the first search is quick.
    private func warmUpCitySearch() {
        guard !options.fakeWeather else { return }
        Task.detached(priority: .utility) { await WeatherClient().warmUp() }
    }

    var citySearch: CitySearch {
        if options.fakeWeather {
            return { q in
                let q = q.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                return FakeWeather.places.filter { p in [p.name, p.admin ?? "", p.country ?? ""].contains { $0.lowercased().contains(q) } }
            }
        }
        return { q in try await WeatherClient().search(q) }
    }

    /// I picked (or cleared) my city by hand: save it (this turns 「使用我现在的位置」 off), tell TA with the next heartbeat, fetch.
    func setMyPlace(_ place: WeatherPlace?) {
        weatherStore.myPlaceAuto = false
        cityModel.auto = false
        cityModel.status = .idle
        storeMyPlace(place)
    }

    private func storeMyPlace(_ place: WeatherPlace?) {
        weatherStore.myPlace = place
        cityModel.place = place
        pairs.forEachChannel { $0.setPlace(weatherStore.myPlace) }   // prelaunch-C (S5): the store's copy is flagged coarse while auto-located
        NSLog("[lulu] weather: my city → %@%@", place?.name ?? "none", weatherStore.myPlaceAuto ? " (located)" : "")
        refreshWeather(force: true)
        housekeeping.setNeedsArm()
    }

    // MARK: v0.14.1 「使用我现在的位置」
    /// Shared with the Settings 我的城市 section (a located city shows up there while it is open).
    lazy var cityModel: CityModel = {
        let m = CityModel()
        m.place = weatherStore.myPlace
        m.auto = weatherStore.myPlaceAuto
        m.status = options.demoLocationStatus ?? .idle
        return m
    }()
    private lazy var locationProvider = LocationProvider()
    private var locating = false
    private var locationLastAttempt: TimeInterval?

    /// The Settings toggle. On: ask for permission (the one place the system prompt may appear) and look up the city;
    /// denied / failed → the toggle goes back off and the manual city stays. Off: just stop (the city stays as it is).
    func setAutoLocation(_ on: Bool) {
        weatherStore.myPlaceAuto = on
        cityModel.auto = on
        cityModel.status = .idle
        NSLog("[lulu] location: auto %@", on ? "on" : "off")
        if on { refreshLocation(userInitiated: true) }
        housekeeping.setNeedsArm()
    }

    /// One look-up: location → (moved > 3 km, or asked by hand) city name → my city. Never prompts unless `userInitiated`.
    /// `minGap`: skip when the last look-up was less than that many seconds ago.
    func refreshLocation(userInitiated: Bool, minGap: TimeInterval = 0) {
        guard weatherStore.myPlaceAuto, !locating else { return }
        let now = wallClock
        if let last = locationLastAttempt, now >= last, now - last < minGap { return }
        locating = true
        locationLastAttempt = now
        if userInitiated { cityModel.status = .locating }
        let fix: (Result<CLLocation, LocationFailure>) -> Void = { [weak self] result in
            guard let self else { return }
            Task { @MainActor in await self.locationArrived(result, userInitiated: userInitiated) }
        }
        switch options.fakeLocation {
        case nil: locationProvider.locate(prompt: userInitiated, completion: fix)
        case "denied": fix(.failure(.denied))
        case "fail": fix(.failure(.unavailable))
        default: fix(.success(CLLocation(latitude: 37.8716, longitude: -122.2727)))
        }
    }

    private func locationArrived(_ result: Result<CLLocation, LocationFailure>, userInitiated: Bool) async {
        defer { locating = false; housekeeping.setNeedsArm() }
        guard weatherStore.myPlaceAuto else { return }   // switched off meanwhile
        func fail(_ status: LocationStatus) {
            cityModel.status = status
            NSLog("[lulu] location: %@", status == .denied ? "denied" : "no fix")
            if userInitiated { weatherStore.myPlaceAuto = false; cityModel.auto = false }   // the toggle did not take
        }
        guard case .success(let loc) = result else {
            if case .failure(let why) = result { fail(why == .denied ? .denied : .failed) }
            return
        }
        cityModel.status = .idle
        let c = loc.coordinate
        guard userInitiated || LocationRules.needsGeocode(current: weatherStore.myPlace, latitude: c.latitude, longitude: c.longitude) else {
            NSLog("[lulu] location: still within %.0f km of %@", LocationRules.moveKm, weatherStore.myPlace?.name ?? "?")
            return
        }
        let place: WeatherPlace?
        if options.fakeLocation != nil {
            place = WeatherPlace(name: "伯克利", admin: "加利福尼亚", country: "美国", latitude: c.latitude, longitude: c.longitude, timezone: "America/Los_Angeles")  // i18n-ignore: demo screenshot data
        } else {
            place = await PlaceGeocoder.place(for: loc)
        }
        guard weatherStore.myPlaceAuto else { return }
        guard let place else { fail(.failed); return }
        if place != weatherStore.myPlace { storeMyPlace(place) }
    }

    /// 系统设置 → 隐私与安全性 → 定位服务.
    func openLocationSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices") { NSWorkspace.shared.open(url) }
    }
    // MARK: end v0.14.1 location

    /// v0.13.3 the weather card at the top of the compose panel: TA's row first (paired, once TA's city is known), then
    /// mine; solo only mine. No city of mine → the 「设置我的城市」 link.
    /// v0.15.3 the compose panel's ⚙︎ by 「快捷栏」: Settings opened on the 「表情」 page.
    private func openStickerSettings() { openSettings(page: .stickers) }

    private func refreshComposeWeatherCard() {
        if let compose, compose.isVisible { compose.setWeatherCard(composeWeatherCard()) }
    }

    private func composeWeatherCard() -> WeatherCardData {
        var rows: [WeatherRow] = []
        if !isSolo, let channel {
            // v0.15.1: TA's row is there even without TA's city — it carries TA's online / 勿扰 / 专注 tag.
            let theirChar = Role(rawValue: partnerCharacter().rawValue)
            let p = channel.partnerPresence
            let status = PartnerStatus(online: partnerOnline, neverSeen: channel.partnerNeverSeen, lastSeenMs: p?.lastSeen,
                                       dnd: p?.dnd, focus: channel.partnerFocus, link: linkTrouble, hosted: isHostedPair)
            rows.append(WeatherRow(id: "ta", label: L("TA@@名字"), avatar: theirChar.flatMap(avatar(for:)), emoji: "💛",
                                   place: weather.partnerPlace, snapshot: weather.partner, status: status))
        }
        if let place = weatherStore.myPlace {
            rows.append(WeatherRow(id: "me", label: L("我"), avatar: myCharacterRole.flatMap(avatar(for:)), emoji: "🍊", place: place, snapshot: weather.mine))
        }
        return WeatherCardData(rows: rows, hasMyCity: weatherStore.myPlace != nil)
    }
    // MARK: end v0.12 weather: city picker + compose line

    // MARK: v0.11 modes: who is who, welcome, seat clash

    /// The character I draw, as the `Role`-typed key the sprite / outfit catalogs use (same raw values).
    private func spriteRole(_ cfg: AppConfig) -> Role { Role(rawValue: cfg.myCharacter.rawValue) ?? cfg.role }

    var isSolo: Bool { config?.effectiveMode == .solo }
    private var myName: String { (config?.myCharacter ?? options.demoCharacter ?? .lulu).displayName }
    /// The partner's character name (presence → their last message → their seat's namesake); "TA" in solo.
    private var partnerName: String {
        guard let config, config.effectiveMode != .solo else { return "TA" }
        return (partnerIdentity?.character ?? PetCharacter(config.role.partner)).displayName
    }

    /// nil in solo (or before a config exists). One source for the content policy and the partner's name.
    var partnerIdentity: PartnerIdentity? {
        guard let config, config.effectiveMode != .solo else { return nil }
        return channel?.partnerIdentity
            ?? PartnerIdentity.resolve(partnerSeat: config.role.partner, presence: nil, lastMessageCharacter: nil)
    }

    /// What may be shown with this partner (stickers, couple clips, sounds): `ContentPolicy` from my config
    /// and the partner's identity. Before a config exists: the couple default.
    var contentPolicy: ContentPolicy {
        guard let config else { return .couple }
        return ContentPolicy(myMode: config.effectiveMode, partnerMode: partnerIdentity?.mode,
                             me: config.myCharacter, partner: partnerIdentity?.character)
    }

    // MARK: v0.13 更新日志 + 待设置

    /// The to-dos right now (pure rules in `SetupTodos`; recomputed from the live state every time).
    private func setupTodoList() -> [SetupTodo] {
        let paired = config.map { $0.effectiveMode != .solo } ?? false
        let warning = currentCutoffWarning()?.1
        var older = options.demoWhatsNewHelp || warning?.phase == .over   // a refused TA is offline
        if paired, partnerOnline == true,
           case .partnerOlder = UpgradeNudge.evaluate(mine: AppVersionSource.current, partner: channel?.partnerPresence?.app, lastNudged: nil) {
            older = true
        }
        let ts = toolsStore.settings
        return SetupTodos.compute(hasCity: weatherStore.myPlace != nil,
                                  waterOn: ts.waterEnabled, standOn: ts.standEnabled,
                                  paired: paired || options.demoWhatsNewHelp, partnerOlder: older, partnerCutoff: warning, dismissed: store.setupTodoDismissed)
    }

    private func syncSetupTodoMenu() { statusMenu.setSetupTodoCount(setupTodoList().count) }

    /// Launch check (`Changelog.plan`): new user → record silently; upgraded user → remember to show the card.
    private func planUpgradeCard(hadConfig: Bool) {
        guard let current = AppVersionSource.current else { return }   // swift run: no version, no card
        let plan = Changelog.plan(seen: store.whatsNewSeen, hadConfig: hadConfig, current: current, in: changelog)
        NSLog("[lulu] whatsnew: seen %@, current %@, hadConfig %@ → %@", store.whatsNewSeen ?? "nil", current, hadConfig ? "yes" : "no", String(describing: plan))
        switch plan {
        case .none: break
        case .markSeen: store.whatsNewSeen = current
        case .card(let n):
            pendingUpgradeCard = n
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.showUpgradeCardIfFree() }
        }
    }

    /// The「升级到 vX 啦」card from my own pet, once the pet is on screen and nothing (hidden / 勿扰 / focus round)
    /// holds bubbles back; retried whenever one of those ends. Dismissing it or 「看看」 records the version.
    private func showUpgradeCardIfFree() {
        defer { updater.showCardIfFree(); noticeFeedbackReply() }   // v0.14: a found update (and §51 a reply) waits for the same moments
        guard let n = pendingUpgradeCard, let current = AppVersionSource.current, pet != nil,
              !windowsHidden, !dndOn, !holdingForFocus else { return }
        pendingUpgradeCard = nil
        let todos = setupTodoList().count
        NSLog("[lulu] whatsnew: upgrade card (%ld item(s), %ld to-do(s))", n, todos)
        bubble.enqueueAtHome(BubbleItem(
            header: L("🆕 新版本"), content: .text(Changelog.cardText(current: current, newItems: n, todos: todos)), message: nil,
            buttons: [BubbleButton(title: L("看看"), action: { [weak self] in self?.openWhatsNew(page: .updates) })],
            onClose: { [weak self] in self?.store.whatsNewSeen = current }))
    }

    // MARK: v0.29 意见反馈

    private var feedbackWindow: FeedbackWindow?
    /// §51: runs only while a sent feedback can still get a reply; the relay is asked every 6 h (and at launch).
    private var feedbackTimer: Timer?
    private var feedbackNoticeQueued = Set<String>()

    /// At launch and on each tick. No request, and no timer, without an open ticket.
    private func checkFeedbackReplies(force: Bool) {
        syncFeedbackTimer()
        let defaults = store.defaults
        let base = HostedRelay.url(config: nil, defaults: defaults)
        Task { [weak self] in
            if await FeedbackThreads.poll(defaults: defaults, base: base, force: force) {
                NSLog("[lulu] feedback: replies checked")
                self?.feedbackWindow?.model.reload()
            }
            self?.noticeFeedbackReply()
        }
    }

    private func syncFeedbackTimer() {
        let open = !FeedbackThreads.load(from: store.defaults).open(now: Date().timeIntervalSince1970 * 1000).isEmpty
        if !open { feedbackTimer?.invalidate(); feedbackTimer = nil; return }
        guard feedbackTimer == nil else { return }
        let t = Timer.scheduledTimer(withTimeInterval: 1800, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkFeedbackReplies(force: false) }
        }
        t.tolerance = 300
        feedbackTimer = t
    }

    /// 「作者回复了你的反馈 💬」 beside the pet, in the bubble queue: once per reply (remembered when it is really on
    /// screen), and not while hidden / fullscreen / 勿扰 / a focus round (retried when those end).
    private func noticeFeedbackReply() {
        guard pet != nil, !windowsHidden, !hide.isHidden, !dndOn, !holdingForFocus else { return }
        let defaults = store.defaults
        guard let t = FeedbackThreads.load(from: defaults).list.first(where: {
            $0.needsNotice && !feedbackNoticeQueued.contains("\($0.secret) \($0.lastAuthorTs)")
        }) else { return }
        feedbackNoticeQueued.insert("\(t.secret) \(t.lastAuthorTs)")
        let secret = t.secret
        bubble.enqueueAtHome(BubbleItem(
            header: L("💬 意见反馈"), content: .text(FeedbackThreads.replyNotice), message: nil,
            buttons: [BubbleButton(title: L("看看"), action: { [weak self] in self?.openFeedback(thread: secret) }),
                      BubbleButton(title: L("知道啦"), action: {})],
            onShown: { FeedbackThreads.change(in: defaults) { $0.markNoticed(secret) } }))
    }

    /// 🍊 「意见反馈…」 / 设置 「💬 意见反馈…」. Goes to the author's relay (`HostedRelay.url` without the pair's config:
    /// also for pairs on their own Firebase; `--relay-url` / the `relayURL` defaults key point tests at a local stub).
    func openFeedback(thread: String? = nil) {
        if let w = feedbackWindow, w.isVisible { if let thread { w.model.page = .thread(thread) }; w.show(); return }
        let defaults = store.defaults
        let model = FeedbackModel(defaults: defaults, version: AppVersionSource.current,
                                  relay: { HostedRelay.url(config: nil, defaults: defaults) })
        let w = FeedbackWindow(model: model)
        model.visible = { [weak w] in w.map { $0.isVisible && $0.occlusionState.contains(.visible) } ?? false }
        model.onThreadsChanged = { [weak self] in self?.syncFeedbackTimer() }
        if let thread { model.page = .thread(thread) }
        feedbackWindow = w
        w.show()
        NSLog("[lulu] feedback: window opened")
    }

    // MARK: v0.30 👗 造型衣橱 (rules in LuluCore Wardrobe; window in WardrobeWindow)

    private var wardrobeWindow: WardrobeWindow?
    /// Outfit pictures outside the wardrobe (the recipient picker's rows).
    private lazy var outfitThumbs = OutfitThumbnails(sprites: sprites)

    /// 🍊 → 选择造型 → 「打开造型衣橱…」 / 设置 → 通用 「👗 打开造型衣橱…」.
    func openWardrobe() {
        if let w = wardrobeWindow, w.isVisible { w.model.reload(); w.show(); return }
        let model = WardrobeModel(sprites: sprites, state: { [weak self] in self?.wardrobeState() },
                                  perform: { [weak self] intent in self?.performWardrobe(intent) },
                                  randomize: { [weak self] in self?.changeOutfit() })
        let w = WardrobeWindow(model: model)
        wardrobeWindow = w
        w.show()
        NSLog("[lulu] wardrobe: window opened (%@)", model.logLine)
    }

    /// The wardrobe's view of my character (nil before a pet is set up).
    private func wardrobeState() -> (character: Role, input: WardrobeInput, today: Date)? {
        guard let character = petCharacter else { return nil }
        return (character, WardrobeInput(outfits: sprites.outfits(for: character), labels: sprites.labels(for: character),
                                         seasons: sprites.seasons(for: character), trials: sprites.trials(for: character),
                                         since: sprites.since(for: character), current: outfit, pinned: pinnedOutfit(for: character),
                                         excluded: store.outfitRotationExcluded(for: character)), today)
    }

    /// A card click / 固定这套 / 自动换装 / 不想自动换到它: wears through the same path as 选择造型 (the partner sees the new
    /// outfit via presence + the next message), then moves the pin and restarts the rotation.
    private func performWardrobe(_ intent: WardrobeIntent) {
        guard let (character, input, _) = wardrobeState() else { return }
        let e = Wardrobe.effect(of: intent, input, on: today)
        NSLog("[lulu] wardrobe: %@ → wear %@, pin %@, excluded %@", String(describing: intent), e.wear ?? "-",
              e.pin.map { $0 ?? "off" } ?? "-", e.excluded.map { $0.sorted().joined(separator: ",") } ?? "-")
        if let ex = e.excluded { store.setOutfitRotationExcluded(ex, for: character) }
        if let o = e.wear { wearOutfit(o, reason: "wardrobe", remember: true) }
        if let pin = e.pin {
            setPinnedOutfit(pin, for: character)
            scheduleOutfitRotation()   // pinned: stops; unpinned: resumes a full interval from now
        }
        refreshOutfitMenu()   // also reloads the wardrobe
    }

    private func openWhatsNew(page: WhatsNewModel.Page) {
        if let w = whatsNewWindow, w.isVisible { w.show(page: page); return }
        let current = AppVersionSource.current
        let curVersion = AppVersion(current)
        let model = WhatsNewModel(
            entries: changelog.filter { e in curVersion.map { v in AppVersion(e.version).map { $0 <= v } ?? false } ?? true },
            seen: store.whatsNewSeen, current: current, page: page, todos: setupTodoList(),
            reload: { [weak self] in self?.setupTodoList() ?? [] },
            perform: { [weak self] todo in self?.performSetupTodo(todo) },
            dismiss: { [weak self] id in
                guard let self else { return }
                self.store.setupTodoDismissed.insert(id)
                NSLog("[lulu] whatsnew: to-do %@ dismissed", id)
            })
        model.showUpgradeHelp = options.demoWhatsNewHelp
        model.pingStatusProvider = { [weak self] in self?.upgradePingStatus() ?? .unavailable }   // v0.15.5
        model.ping = { [weak self, weak model] in   // does what the button says (`pingStatus` is what it was drawn from)
            guard let self else { return }
            if model?.pingStatus == .copy { self.copyReminder(self.pairs.current) }
            else { self.pingPartnerToUpgrade(stoppedButton: self.currentCutoffWarning() != nil) }
        }
        model.pingStatus = model.pingStatusProvider()
        model.checkUpdate = { [weak self] report in self?.updater.check(manual: true, report: report) }   // v0.14
        model.onTodosChanged = { [weak self] todos in self?.statusMenu.setSetupTodoCount(todos.count) }
        if let current { store.whatsNewSeen = current }   // opening the log = seen (the 「新」 badges use the value from before)
        let w = WhatsNewWindow(model: model)
        whatsNewWindow = w
        w.show(page: page)
        NSLog("[lulu] whatsnew: window opened on %@ (%ld entries, %ld to-dos)", page.rawValue, model.entries.count, model.todos.count)
    }

    private func performSetupTodo(_ todo: SetupTodo) {
        NSLog("[lulu] whatsnew: to-do %@ → %@", todo.id, todo.action.rawValue)
        switch todo.action {
        case .openSettingsCity: openSettings()   // 通用 page: 我的城市
        case .openToolsTab: openCompose(tab: .tools)   // same path as「这是什么？」
        case .howToUpgradePartner: break   // unfolded inside the window
        }
    }

    // MARK: v0.11.2 upgrade nudge

    /// The partner's version I last showed in a bubble that is still waiting / showing (never queue it twice).
    private var upgradeBubbleQueued: String?

    /// Paired modes only, and only while the partner is online-ish (their presence is fresh): the menu line follows the
    /// version comparison; the bubble appears once per new partner version, when the pet is free (not hidden /
    /// fullscreen / 勿扰 / our own focus round). Re-evaluated on every partner presence read, which also retries a
    /// deferred bubble.
    private func evaluateUpgradeNudge() {
        // v0.15.5: an open 更新日志 window follows the partner's version / my ping state.
        defer { if let w = whatsNewWindow, w.isVisible { w.model.refresh() } }
        if showCutoffLine() { return }   // 停用旧版本: the red line wins over the plain 「还在用 vX」 ones
        guard let config, config.effectiveMode != .solo, let channel, partnerOnline == true else {
            statusMenu.setVersionLine(nil)
            return
        }
        let mine = AppVersionSource.current
        // 噜噜中转: TA's (decrypted) presence reports a version older than the relay needs.
        if config.isHosted, HostedRelay.partnerTooOld(app: channel.partnerPresence?.app), let v = channel.partnerPresence?.app {
            hostedUpgradeNotice(partnerVersion: v, mine: mine)
            return
        }
        let scope = currentScope
        let nudge = UpgradeNudge.evaluate(mine: mine, partner: channel.partnerPresence?.app, lastNudged: store.upgradeNudgedFor(scope))
        switch nudge {
        case .none:
            statusMenu.setVersionLine(nil)
        case .partnerOlder(let v):
            // v0.15.5: clickable while I can still ping for this version; afterwards a plain line.
            if UpgradePing.canPing(mine: mine, partner: v, sent: store.upgradePingSent(scope)) {
                statusMenu.setVersionLine(L("TA 还在用 v{v} · 📣 叫 TA 升级", ["v": v]), pingable: true)
            } else {
                statusMenu.setVersionLine(L("TA 还在用 v{v}", ["v": v]))
            }
        case .partnerNewer(let v, let shouldBubble):
            statusMenu.setVersionLine(L("有新版本 v{v}（TA 已升级）", ["v": v]))
            guard shouldBubble, upgradeBubbleQueued != v, !hide.isHidden, !dndOn, !holdingForFocus else { return }
            upgradeBubbleQueued = v
            // Once per partner version: persisted when the bubble is actually shown (B17: not while it waits in the queue,
            // else quitting before it showed would lose the nudge for good).
            NSLog("[lulu] upgrade nudge: partner is on v%@, mine v%@ — bubble", v, mine ?? "?")
            bubble.enqueueAtHome(BubbleItem(header: partnerName, content: .text(L("{partnerName}已经升级到 v{v} 啦，你也升级一下吧～点「一键更新」就行", ["partnerName": partnerName, "v": v])),
                                      message: nil,
                                      buttons: [BubbleButton(title: L("一键更新"), action: { [weak self] in self?.updater.updateTapped() }),   // v0.14
                                                BubbleButton(title: L("知道啦"), action: {})],
                                      onShown: { [weak self] in self?.store.setUpgradeNudgedFor(v, scope) }))
        }
    }

    /// 噜噜中转: TA's app is older than `HostedRelay.minimumAppVersion`: the menu line says so (clickable 📣 while a ping
    /// can still go out) and a notice beside the pet, once per partner version per launch.
    private func hostedUpgradeNotice(partnerVersion v: String, mine: String?) {
        let pingable = UpgradePing.canPing(mine: mine, partner: v, sent: store.upgradePingSent(currentScope))
        statusMenu.setVersionLine(pingable ? L("TA 需要升级才能继续用噜噜中转 · 📣 叫 TA 升级") : L("TA 需要升级才能继续用噜噜中转"), pingable: pingable)
        guard hostedUpgradeNoticeShown != v, let pet, !hide.isHidden else { return }
        hostedUpgradeNoticeShown = v
        NSLog("[lulu] hosted: partner app v%@ is older than the relay minimum v%@", v, HostedRelay.minimumAppVersion)
        notice.show(title: L("TA 需要升级"), body: L("{partnerName}还在用 v{v}，噜噜中转需要 v{minimumAppVersion} 或更新的版本才能一直连着。叫 TA 升级一下吧～", ["partnerName": partnerName, "v": v, "minimumAppVersion": HostedRelay.minimumAppVersion]),
                    actionTitle: pingable ? L("📣 叫 TA 升级") : L("知道了"),
                    action: { [weak self] in if pingable { self?.pingPartnerToUpgrade() } },
                    beside: pet.spriteScreenRect)
    }

    // MARK: 停用旧版本 (LuluCore ClientCutoff, docs/upgrade-compat.md §47)

    private lazy var cutoff = CutoffController(defaults: store.defaults)
    /// "self <phase>" / "<pair id> <TA version> <phase>": the notices already shown in this launch.
    private var cutoffShown = Set<String>()   // also stored (`cutoffNoticedFor`), like the web's: once per phase, across launches
    /// pair id → the relay's 「≤ 0.25 client wrote on this seat」 markers (ms per seat), read every 30 min while TA's version is
    /// unknown or low (CutoffNotice.shouldPollOld); a failed read keeps the last value.
    private var cutoffOldSeen: [String: [String: Int64]] = [:]
    private var cutoffHostedCount = 0
    private var cutoffOldTimer: Timer?

    private func rememberCutoffShown(_ key: String) {
        cutoffShown.insert(key)
        store.defaults.set(Array(cutoffShown.sorted().suffix(60)), forKey: "cutoffNoticedFor")
    }

    private var cutoffNow: Date { options.fakeNow ?? Date() }
    /// 噜噜中转 is only the pairs on the owner's relay: the notice means nothing for the others.
    private var hostedPairs: [PairsController.PairRuntime] { pairs.all.filter { $0.entry.config.isHosted } }
    private var cutoffBase: URL? {
        guard let cfg = hostedPairs.first?.entry.config ?? (config?.isHosted == true ? config : nil) else { return nil }
        return URL(string: HostedRelay.url(config: cfg, defaults: store.defaults))
    }

    private func startCutoff() {
        cutoffShown = Set(store.defaults.stringArray(forKey: "cutoffNoticedFor") ?? [])
        cutoff.onChange = { [weak self] in
            self?.pollCutoffOldSeen()
            self?.evaluateUpgradeNudge()
            self?.evaluateCutoffNotices()
        }
        if let json = options.fakeCutoffNotice { cutoff.fix(json) } else { cutoff.start(base: { [weak self] in self?.cutoffBase }) }
        cutoffOldTimer = Timer.scheduledTimer(withTimeInterval: CutoffNotice.oldPollInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.cutoffTick() }
        }
        pollCutoffOldSeen()
    }

    /// Every 30 min: the marker, the notice again around the day while some TA is old (so the switch is seen), and the line /
    /// notice again (a TA who is offline, a notice held back by 勿扰 or a hidden pet).
    private func cutoffTick() {
        if let n = cutoff.notice, n.shouldFreshen(now: cutoffNow), hostedPairs.contains(where: { partnerCutoffWarning($0, n, cutoffNow) != nil }) {
            cutoff.refreshNow(base: cutoffBase)
        }
        pollCutoffOldSeen()
        evaluateUpgradeNudge()
        evaluateCutoffNotices()
    }

    /// The relay's marker for each hosted pair whose TA's version is unknown or low (only while a notice exists).
    private func pollCutoffOldSeen() {
        guard let n = cutoff.notice else { return }
        let now = cutoffNow
        for rt in hostedPairs where n.shouldPollOld(partnerApp: rt.channel.partnerPresence?.app, now: now) {
            let id = rt.id, ch = rt.channel
            if let ago = options.fakeOldSeen {
                cutoffOldSeen[id] = [rt.entry.config.role.partner.rawValue: Int64((now.timeIntervalSince1970 - ago) * 1000)]
                evaluateUpgradeNudge(); evaluateCutoffNotices()
                continue
            }
            Task { [weak self] in
                guard let at = await ch.oldClientSeenAt() else { return }   // a failed read keeps the last value
                await MainActor.run {
                    guard let self, self.cutoffOldSeen[id] != at else { return }
                    self.cutoffOldSeen[id] = at
                    self.evaluateUpgradeNudge()
                    self.evaluateCutoffNotices()
                }
            }
        }
    }

    /// TA's version below the minimum (presence `app`, which decides alone when it parses), else the relay's marker for TA's seat.
    private func partnerCutoffWarning(_ rt: PairsController.PairRuntime, _ n: CutoffNotice, _ now: Date) -> CutoffNotice.Warning? {
        n.partnerCutoffWarning(app: rt.channel.partnerPresence?.app,
                               oldSeenAt: cutoffOldSeen[rt.id]?[rt.entry.config.role.partner.rawValue], now: now, who: partnerWho(for: rt))
    }

    /// The red menu line: my own version below the minimum first, else the current pair's TA (online or not).
    /// true = the line is set (the plain upgrade lines stay out of the way).
    private func showCutoffLine() -> Bool {
        guard let n = cutoff.notice, !hostedPairs.isEmpty || config?.isHosted == true else { return false }
        let now = cutoffNow, mine = AppVersionSource.current
        if let w = n.selfWarning(mine: mine, now: now) {
            statusMenu.setVersionLine(w.line, urgent: true, updateSelf: true)
            return true
        }
        guard config?.isHosted == true, config?.effectiveMode != .solo, let cur = pairs.current,
              let w = partnerCutoffWarning(cur, n, now) else { return false }
        if isUnreachable(w) {   // 📣 can't help: the click copies the sentence instead
            statusMenu.setVersionLine(L("{line} · 点这里复制提醒给 TA", ["line": w.line]), urgent: true, partnerCutoff: true, copies: true)
            return true
        }
        // TA's version may be unknown (only the relay's marker: maybe 0.26–0.32 by now): never refused, online or not
        let pingable = (partnerOnline == true || w.version == nil) && !UpgradePing.alreadySent(mine: mine, sent: store.upgradePingSent(currentScope)) && AppVersion(mine) != nil
        statusMenu.setVersionLine(pingable ? L("{line} · 📣 叫 TA 升级", ["line": w.line]) : w.line, pingable: pingable, urgent: true, partnerCutoff: true)
        return true
    }

    /// The relay refuses TA now: the switch is on and TA's version is known to be old.
    private func isUnreachable(_ w: CutoffNotice.Warning) -> Bool { w.phase == .over && w.version != nil }

    /// 「TA」 with one pair, the pair's name with several.
    private func partnerWho(for rt: PairsController.PairRuntime?) -> String {
        guard pairs.all.count > 1, let rt else { return "TA" }
        return pairs.displayName(rt.id)
    }

    /// A notice beside the pet, once per launch for each (me | pair + TA's version) and phase: my own version first, then
    /// each online TA below the minimum (any pair; the next one on the next presence read, not stacked over this one).
    private func evaluateCutoffNotices() {
        guard let n = cutoff.notice, !hostedPairs.isEmpty, let pet, !hide.isHidden, !dndOn, !holdingForFocus else { return }
        let now = cutoffNow, mine = AppVersionSource.current
        if let w = n.selfWarning(mine: mine, now: now) {
            let key = "self \(w.phase.rawValue)"
            guard !cutoffShown.contains(key) else { return }
            rememberCutoffShown(key)
            NSLog("[lulu] cutoff: my version %@ is below the minimum v%@ (%@)", mine ?? "?", n.minVersion.description, w.phase.rawValue)
            notice.show(title: w.phase == .over ? L("此版本已停用") : L("当前版本即将停用"), body: w.line, actionTitle: L("更新"),
                        action: { [weak self] in self?.updater.updateTapped() }, urgent: true, beside: pet.spriteScreenRect)
            return
        }
        for rt in hostedPairs where rt.channel.partnerOnline != nil {
            // a refused TA never comes online again, so the notice does not wait for that
            guard let w = partnerCutoffWarning(rt, n, now), w.phase == .over || rt.channel.partnerOnline == true else { continue }
            let v = w.version ?? "old"
            let key = "\(rt.id) \(v) \(w.phase.rawValue)"
            guard !cutoffShown.contains(key) else { continue }
            rememberCutoffShown(key)
            let isCurrent = rt.id == pairs.current?.id
            let pingable = isCurrent && !isUnreachable(w) && !UpgradePing.alreadySent(mine: mine, sent: store.upgradePingSent(rt.scope)) && AppVersion(mine) != nil
            NSLog("[lulu] cutoff: a partner on v%@ is below the minimum v%@ (%@)", v, n.minVersion.description, w.phase.rawValue)
            let body = isUnreachable(w) ? L("{line}。把这句话用微信等发给 TA：\n\n{phase}", ["line": w.line, "phase": n.oldPartnerText(w.phase)]) : w.line
            var links: [(title: String, run: () -> Void)] = []
            if pingable { links.append((L("复制提醒给 TA"), { [weak self] in self?.copyReminder(rt) })) }
            links.append((L("复制下载地址@@notice"), { [weak self] in self?.copyDownloadAddress() }))
            notice.show(title: w.version == nil ? L("TA 的噜噜版本可能太旧") : L("TA 的噜噜版本太旧"), body: body, actionTitle: pingable ? L("📣 叫 TA 升级") : L("复制提醒给 TA"),
                        action: { [weak self] in
                            guard let self else { return }
                            if !pingable { self.copyReminder(rt) }
                            else if rt.id == self.pairs.current?.id { self.pingPartnerToUpgrade(stoppedButton: true) }
                            else { self.pet?.showToast(L("先切回 TA 的配对，再叫 TA 升级")) }
                        },
                        links: links, urgent: true, beside: pet.spriteScreenRect)
            return
        }
    }

    // MARK: 噜噜中转: 「删除我们在中转上的数据」 (DESIGN §6.3)

    /// Asks (with a 「同时删掉这台电脑上的聊天记录」 box, off by default), deletes the pair's whole node on the relay, then
    /// resets this profile to the welcome state: the config and read cursor are removed and the app starts again (local
    /// history is kept unless the box was ticked). `confirmed` = answered already (tests: whether to wipe history).
    private func makeDeleteHostedAlert() -> (alert: NSAlert, wipeBox: NSButton) {
        let alert = NSAlert()
        alert.messageText = L("删除我们在中转上的数据？")
        alert.informativeText = L("会立刻删掉噜噜中转上你们这对的所有消息和状态，这台电脑回到欢迎页面（要重新配对）。各自电脑上的聊天记录不受影响。TA 那边如果还开着，会重新出现在线状态。")
        let box = NSButton(checkboxWithTitle: L("同时删掉这台电脑上的聊天记录"), target: nil, action: nil)
        box.state = .off
        alert.accessoryView = box
        alert.addButton(withTitle: L("删除"))
        alert.addButton(withTitle: L("取消"))
        alert.buttons.first?.hasDestructiveAction = true
        return (alert, box)
    }

    /// `--demo-delete-dialog S delete|wipe|cancel` (tests): the same dialog, shown without a modal session so that with
    /// --offscreen it stays below the desktop; snapshotted, then answered as if the button was pressed.
    private func demoDeleteDialog(answer: String) {
        guard config?.isHosted == true else { NSLog("[lulu] demo: delete dialog — not a hosted pair"); return }
        let (alert, box) = makeDeleteHostedAlert()
        alert.layout()
        alert.window.setLuluLevel(.modalPanel)
        alert.window.orderFront(nil)
        if answer == "wipe" { box.state = .on }
        NSLog("[lulu] demo: delete dialog shown (answer %@)", answer)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            if let dir = self?.options.snapshotDir { DebugSnapshot.capture(into: URL(fileURLWithPath: dir).appendingPathComponent("delete-dialog")) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                alert.window.orderOut(nil)
                guard answer != "cancel" else { NSLog("[lulu] demo: delete dialog cancelled"); return }
                self?.deleteHostedData(confirmed: box.state == .on)
            }
        }
    }

    /// The current pair's data on the relay (Settings 通用, one hosted pair). With more pairs it is the same removal as
    /// 「解除这个配对」 with the relay box ticked: the next pair is promoted, nothing is left dormant.
    private func deleteHostedData(confirmed: Bool? = nil) {
        guard let cur = pairs.current, cur.entry.config.isHosted else { return }
        let wipe: Bool
        if let confirmed {
            wipe = confirmed
        } else {
            let (alert, box) = makeDeleteHostedAlert()
            NSApp.activate()
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            wipe = box.state == .on
        }
        performPairRemoval(cur.id, wipeLocal: wipe, relay: true, interactive: confirmed == nil)
    }

    // MARK: Multi-pair: 添加配对 / 改备注 / 解除这个配对 (Settings 「配对」, menu 和谁玩)

    /// The pair list can be edited: not while a run-only state (`--demo`, `--role`) is loaded, which is never saved.
    private var pairsEditable: Bool {
        if pairs.runOnly || usingDummyConfig { NSLog("[lulu] pairs: run-only state (--demo / --role), the pair list is not edited"); return false }
        return true
    }

    /// No pair is edited while one's relay data is being deleted: a re-pair or a reload would start its channel again
    /// and write into the room being emptied (final review I2).
    private var removalInFlight: Bool {
        if pairs.pendingRemoval.isEmpty { return false }
        NSLog("[lulu] pairs: a removal is in flight, nothing else is changed until it finishes")
        return true
    }

    /// An edit the user asked for (保存, 添加配对, 解除, 改备注) while a removal is in flight: refused, and said so.
    private func refusedWhileRemoving() -> Bool {
        guard removalInFlight else { return false }
        tell(L("正在解除配对"), L("等它完成后再改。"))
        return true
    }

    /// 添加配对… (Settings 「配对」 and the menu): the welcome window's pairing steps with my character; refused at 5.
    private func openAddPair() {
        guard pairsEditable, !refusedWhileRemoving() else { return }
        guard !pairs.state.isFull else {
            NSLog("[lulu] pairs: add refused, already %ld pairs", pairs.state.items.count)
            tell(L("最多 {maxPairs} 个配对", ["maxPairs": PairsState.maxPairs]), L("要添加新的，先在设置 →「配对」里解除一个。"))
            return
        }
        if let w = addPairWindow, w.isVisible { w.show(); return }
        let character = store.profileCharacter ?? config?.myCharacter ?? PetCharacter(options.role ?? .lulu)
        let w = WelcomeWindow(sprites: sprites, defaultRole: Role(rawValue: character.rawValue) ?? .lulu, citySearch: citySearch,
                              purpose: .addPair(character: character))
        w.onFinish = { [weak self] cfg, alias in
            // A removal may have started while the window was open: refused (and said so) like every other edit.
            guard let self, !self.refusedWhileRemoving() else { return }
            if case .failure(let e) = self.addPair(cfg, alias: alias) { self.tell(Self.addPairFailure(e), L("这个配对没有加上。")) }
        }
        addPairWindow = w
        w.show()
    }

    /// Adds a pair (the 添加配对 window, Settings 通用 for a profile with none, the first-launch welcome). The first
    /// pair of a profile becomes the primary and current (`config` is overwritten with it) and the profile is applied
    /// again; any later one starts its channel next to the others.
    @discardableResult
    private func addPair(_ cfg: AppConfig, alias: String?) -> Result<PairsController.PairRuntime, PairsError> {
        guard pairsEditable else { return .failure(.notPaired) }
        let first = pairs.state.items.isEmpty
        let r = pairs.add(cfg, alias: alias)
        switch r {
        case .failure(let e): NSLog("[lulu] pairs: add refused (%@)", String(describing: e))
        case .success:
            if first {
                soloConfig = nil
                applyProfile()
            }
        }
        return r
    }

    private static func addPairFailure(_ e: PairsError) -> String {
        switch e {
        case .full: return L("最多 {maxPairs} 个配对", ["maxPairs": PairsState.maxPairs])
        case .duplicate: return L("已经和这个配对码配对了")
        case .incomplete, .notPaired, .unknownPair: return L("配对码不完整")
        }
    }

    private func setPairAlias(_ alias: String?, for id: String) {
        guard pairsEditable, !refusedWhileRemoving() else { return }
        pairs.setAlias(alias, for: id)
    }

    /// 「解除这个配对」: asks (wipe the local chat, and for a hosted pair also delete our data on the relay), then removes
    /// it. `--pair-confirm keep|wipe|relay|cancel` answers without the dialog (tests).
    private func removePair(_ id: String) {
        guard pairsEditable, !refusedWhileRemoving(), let rt = pairs.runtime(id) else { return }
        let hosted = rt.entry.config.isHosted
        let wipe: Bool, relay: Bool
        if let answer = options.pairConfirm {
            NSLog("[lulu] remove pair confirm → %@ (auto)", answer)
            guard answer != "cancel" else { return }
            wipe = answer == "wipe"
            relay = answer == "relay" && hosted
        } else {
            let name = pairs.displayName(id)
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = L("和{name}解除配对？", ["name": name])
            alert.informativeText = L("解除后不会再收到{name}的消息。别的配对不受影响。", ["name": name])
            let wipeBox = NSButton(checkboxWithTitle: L("同时删掉这台电脑上和{name}的聊天记录", ["name": name]), target: nil, action: nil)
            let relayBox = NSButton(checkboxWithTitle: L("同时删除我们在中转上的数据"), target: nil, action: nil)
            wipeBox.state = .off
            relayBox.state = .off
            let boxes = NSStackView(views: hosted ? [wipeBox, relayBox] : [wipeBox])
            boxes.orientation = .vertical
            boxes.alignment = .leading
            boxes.spacing = 6
            boxes.setFrameSize(boxes.fittingSize)
            alert.accessoryView = boxes
            alert.addButton(withTitle: L("解除"))
            alert.addButton(withTitle: L("取消"))
            alert.buttons.first?.hasDestructiveAction = true
            alert.window.appearance = NSAppearance(named: .aqua)
            NSApp.activate()
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            wipe = wipeBox.state == .on
            relay = hosted && relayBox.state == .on
        }
        performPairRemoval(id, wipeLocal: wipe, relay: relay, interactive: options.pairConfirm == nil)
    }

    /// Removes a pair (the 解除 dialog, 删除我们在中转上的数据, the test hooks). `relay`: our data on the relay is deleted
    /// first; if that fails nothing changes here. The last pair goes like today's un-pair: back to the welcome window.
    /// While the relay delete is in flight Settings (the panel's 设置 or the window) is closed (as before multi-pair) and
    /// the pair is `pendingRemoval`:
    /// nothing restarts its channel, re-pairs it or signs it off.
    private func performPairRemoval(_ id: String, wipeLocal: Bool, relay: Bool, interactive: Bool) {
        guard pairsEditable, !removalInFlight, let rt = pairs.runtime(id) else { return }
        guard relay, rt.entry.config.isHosted else {
            finishPairRemoval(id, wipeLocal: wipeLocal, relayDeleted: false)
            return
        }
        closeSettings()
        pairs.beginRemoval(id)
        let ch = rt.channel
        Task { @MainActor [weak self] in
            do {
                try await ch.deleteHostedData()
            } catch {
                NSLog("[lulu] hosted: delete failed (%@)", String(describing: error))
                if interactive {
                    let a = NSAlert()
                    a.messageText = L("没删成")
                    a.informativeText = L("连不上噜噜中转，中转上的数据还在。请稍后再试。")
                    a.runModal()
                }
                self?.pairs.endRemoval(id)
                self?.pairs.runtime(id)?.channel.start()   // this pair's channel (rebuilt stopped if the list was reloaded)
                return
            }
            NSLog("[lulu] hosted: deleted our data on the relay; local history %@", wipeLocal ? "wiped" : "kept")
            self?.pairs.endRemoval(id)
            self?.finishPairRemoval(id, wipeLocal: wipeLocal, relayDeleted: true)
        }
    }

    /// `relayDeleted`: the channel was stopped by the delete and must not sign off (it would write into the emptied room).
    /// Settings is closed first (its 通用 page may be editing the pair that goes, its 配对 rows change).
    private func finishPairRemoval(_ id: String, wipeLocal: Bool, relayDeleted: Bool) {
        guard let rt = pairs.runtime(id) else { return }
        closeSettings()
        guard pairs.state.items.count > 1 else {
            // The last pair: today's un-pair. Local history stays unless asked; the profile starts again at Welcome.
            NSLog("[lulu] pairs: the last pair was removed (local history %@), back to the welcome window", wipeLocal ? "wiped" : "kept")
            if wipeLocal { _ = rt.history.wipe() }
            pairs.load(PairsState(), signOffLeaving: !relayDeleted)
            soloConfig = nil
            store.defaults.removeObject(forKey: "config")
            store.pairs = PairsState()
            store.lastReadTs = 0
            relaunchToWelcome()
            return
        }
        visits.dropWaiting(pair: id)   // before the removal: a switch of the current pair would hand its bubbles back
        guard pairs.remove(id, wipeLocal: wipeLocal, signOff: !relayDeleted) != nil else { return }
        dropQueued(from: id)   // nothing it sent is shown later under another pair's name
    }

    /// A short notice (an alert; only logged in a test instance, where nobody can answer it).
    private func tell(_ title: String, _ body: String) {
        NSLog("[lulu] notice: %@", title)
        guard !Offscreen.enabled else { return }
        let a = NSAlert()
        a.messageText = title
        a.informativeText = body
        NSApp.activate()
        a.runModal()
    }

    /// Starts this app (same executable, same arguments: profile, --offscreen …) again once this process has quit; with
    /// no config it opens the welcome window, exactly like a first launch.
    private func relaunchToWelcome() {
        let exe = Bundle.main.executableURL?.path ?? CommandLine.arguments[0]
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; shift; exec \"$@\"", "sh",
                       String(ProcessInfo.processInfo.processIdentifier), exe] + Array(CommandLine.arguments.dropFirst())
        do { try p.run() } catch { NSLog("[lulu] relaunch failed: %@", String(describing: error)) }
        NSApp.terminate(nil)
    }

    // MARK: v0.15.5 叫 TA 升级

    private func upgradePingStatus() -> WhatsNewModel.PingStatus {
        guard let config, config.effectiveMode != .solo else { return .unavailable }
        if let w = currentCutoffWarning()?.1, w.phase == .over {   // also with TA offline: that is why they are
            return isUnreachable(w) || UpgradePing.alreadySent(mine: AppVersionSource.current, sent: store.upgradePingSent(currentScope)) ? .copy : .ready
        }
        guard partnerOnline == true else { return .unavailable }
        let mine = AppVersionSource.current
        let partner = channel?.partnerPresence?.app
        let sent = store.upgradePingSent(currentScope)
        if UpgradePing.alreadySent(mine: mine, sent: sent) {
            return AppVersion(partner).map { p in AppVersion(mine).map { p < $0 } ?? false } == true ? .sent : .unavailable
        }
        return UpgradePing.canPing(mine: mine, partner: partner, sent: sent) ? .ready : .unavailable
    }

    /// Once per my version: a normal text message + `upgradeTo`, sent like any text (queues when TA is offline).
    /// `stoppedButton` = a 📣 that was drawn under a stopped-version warning: it sends even if the relay's switch has been
    /// turned on meanwhile (the message waits for TA's update), and says so if TA has updated instead.
    private func pingPartnerToUpgrade(stoppedButton: Bool = false) {
        guard let role, !isSolo, let mine = AppVersionSource.current else { return }
        let stopped = currentCutoffWarning()
        if stoppedButton {
            guard stopped != nil else { sayNoNeed(pairs.current); return }
            guard !UpgradePing.alreadySent(mine: mine, sent: store.upgradePingSent(currentScope)) else { pet?.showToast(L("已经叫 TA 升级啦")); return }
        } else {
            guard UpgradePing.canPing(mine: mine, partner: channel?.partnerPresence?.app, sent: store.upgradePingSent(currentScope)) || cutoffPingAllowed(mine: mine)
            else { return }
        }
        let words = stopped.map { $0.0.oldPartnerText($0.1.phase, sure: $0.1.version != nil) }
        guard let ping = UpgradePing.message(from: role, version: mine, words: words) else { return }
        store.setUpgradePingSent(mine, currentScope)
        NSLog("[lulu] upgrade ping: v%@ → partner on v%@", mine, channel?.partnerPresence?.app ?? "?")
        send(ping)
        let sent = stopped.flatMap { $0.1.phase != .over ? nil : $0.1.version != nil ? L("发出去了，TA 更新后才能收到") : L("发出去了，TA 要是还是旧版，更新后才能收到") }
        pet?.showToast(sent ?? L("已经叫 TA 升级啦"))
        evaluateUpgradeNudge()   // the menu line stops being clickable
    }

    /// 停用旧版本: TA's version is unknown but the relay saw a ≤ 0.25 client in this room: the ping still goes out, once per my version.
    private func cutoffPingAllowed(mine: String) -> Bool {
        guard currentCutoffWarning() != nil else { return false }
        return !UpgradePing.alreadySent(mine: mine, sent: store.upgradePingSent(currentScope))
    }

    /// The current pair's TA is on a version being stopped (噜噜中转 only).
    private func currentCutoffWarning() -> (CutoffNotice, CutoffNotice.Warning)? {
        guard let n = cutoff.notice, let cur = pairs.current, cur.entry.config.isHosted, let w = partnerCutoffWarning(cur, n, cutoffNow) else { return nil }
        return (n, w)
    }

    /// A button about a stopped partner was pressed after the warning went away.
    private func sayNoNeed(_ rt: PairsController.PairRuntime?) {
        let updated = AppVersion(rt?.channel.partnerPresence?.app).map { v in cutoff.notice.map { v >= $0.minVersion } ?? false } ?? false
        pet?.showToast(updated ? L("TA 已经更新啦，不用发了") : L("现在不用发了"))
        evaluateUpgradeNudge()
    }

    private func copyReminder(_ rt: PairsController.PairRuntime?) {
        guard let rt, let n = cutoff.notice, let w = partnerCutoffWarning(rt, n, cutoffNow) else { sayNoNeed(rt); return }
        copyToPasteboard(n.oldPartnerText(w.phase, sure: w.version != nil), toast: L("复制好了，用微信等发给 TA 吧"))
    }

    private func copyDownloadAddress() {
        copyToPasteboard(CutoffNotice.downloadAddress, toast: L("下载地址复制好了"))
    }

    private func copyToPasteboard(_ text: String, toast: String) {
        let pb = PairingDraft.pasteboard   // `--test-pasteboard` keeps tests off the user's clipboard
        pb.clearContents()
        pet?.showToast(pb.setString(text, forType: .string) ? toast : L("复制不了，请手动记下：{downloadAddress}", ["downloadAddress": CutoffNotice.downloadAddress]))
    }

    /// The current pair's key scope (the upgrade nudge / ping are remembered per pair).
    private var currentScope: PairScope { pairs.current?.scope ?? .primary }

    private func partnerIdentityChanged() {
        statusMenu.setPartnerFocus(channel?.partnerFocus, name: partnerName)
    }

    private func seatClashChanged(_ clash: Bool) {
        NSLog("[lulu] seat clash: %@", clash ? "another device is on my seat" : "resolved")
        statusMenu.setSeatClash(clash)   // stays in the menu even if the notice is clicked away
        // The channel only reports a change after two consecutive reads (`SeatClashMonitor`), so this does not flap:
        // show the notice on a clash, take it down again when it is resolved.
        if !clash {
            if seatClashShown { seatClashShown = false; notice.dismiss() }
            return
        }
        guard !seatClashShown, let pet else { return }
        seatClashShown = true
        notice.show(title: L("座位冲突了"), body: SeatClash.message,
                    actionTitle: L("去设置"), action: { [weak self] in self?.openSettings() },
                    beside: pet.spriteScreenRect)
    }

    /// Multi-pair: some pair's presence / online state / unread changed, or the list / the current pair: the 和谁玩
    /// rows, the Settings 「配对」 rows and an open Settings window follow.
    private func pairsChanged() {
        // 停用旧版本: a hosted pair was added mid-session → read the notice now (not at the next 6 h tick)
        let hosted = hostedPairs.count
        if hosted > cutoffHostedCount, cutoff.notice == nil || cutoffHostedCount == 0 { cutoff.refreshNow(base: cutoffBase) }
        if hosted != cutoffHostedCount { cutoffHostedCount = hosted; pollCutoffOldSeen() }
        let menuRows = pairs.menuRows
        let cur = pairs.current?.id
        statusMenu?.setPairs(menuRows)
        compose?.setHistoryRows(menuRows, current: cur)   // the 记录 switcher (a removed viewed pair falls back)
        let rows = pairs.all.map { rt in
            PairsSettingsModel.Row(id: rt.id, name: pairs.displayName(rt.id), alias: rt.entry.alias,
                                   modeTitle: PairingDraft.modeTitle(rt.entry.config.effectiveMode),
                                   serverTitle: rt.entry.config.isHosted ? L("噜噜中转") : L("自己的数据库"),
                                   online: rt.channel.partnerOnline, isCurrent: rt.id == cur, isPrimary: pairs.state.isPrimary(rt.id))
        }
        if rows != pairsModel.rows { pairsModel.rows = rows }
        refreshSettingsForPairs()
        // An open recipient picker follows (online, outfit, names); a pair added or removed cancels it.
        if let p = picker {
            let recipientRows = RecipientPicker.rows(recipientCandidates(), current: cur, item: p.item)
            if !p.model.update(recipientRows) { p.model.cancel() }
        }
    }

    /// Multi-pair: 和谁玩 picked another pair. Its channel is already running, so nothing reconnects: the menu bar, the
    /// visitor and the automatic behaviour (weather, online line, visits, intimate actions) re-read the new current pair.
    private func currentPairChanged(old: String?) {
        guard let new = pairs.current else { return }
        let ch = new.channel
        NSLog("[lulu] current pair → %@", Redact.pairId(new.id))
        partnerOnline = ch.partnerOnline
        if !options.demoNotice, !options.demoOffline, options.demoLink == nil { connection = ch.connectionState }
        statusMenu.hosted = ch.isHosted
        statusMenu.setConnection(connection)
        statusMenu.setPartnerOnline(partnerOnline)
        statusMenu.setPartnerNeverSeen(ch.partnerNeverSeen)
        statusMenu.setPartnerDND(ch.partnerDND)
        statusMenu.setPartnerFocus(ch.partnerFocus, name: partnerName)
        statusMenu.setSeatClash(ch.seatClash)
        lastPartnerOutfit = ch.partnerPresence?.outfit
        thinkWindow.dismiss()
        unsentHelper = nil
        if seatClashShown { notice.dismiss() }   // the old pair's clash notice
        shownMisconfigNotice = false
        seatClashShown = false
        evaluateUpgradeNudge()
        weatherConfigChanged()
        partnerPlaceMaybeChanged()
        refreshComposeWeatherCard()
        syncSetupTodoMenu()
        // The visitor is the new pair's partner from now on; bubbles still waiting are kept. The reset brings our pet
        // home from a trip (no `onHome`), so the trip ends here like on hide: what was said meanwhile joins the queued
        // batch and is shown now (as after 显示), not whenever something next happens to release it.
        if let pet, let character = petCharacter {
            let kept = visits.resetKeepingBubbles()
            tripPair = nil   // the pet is home again
            let hadTrip = !tripMessages.isEmpty
            moveTripMessagesToAwayBatch()
            visits.setHost(pet, character: character, seat: new.entry.config.role)
            kept.forEach { bubble.enqueueAtHome($0) }
            if hadTrip { releaseFocusHold(reason: "pair switch") }
        }
        // An open panel shows the new pair (its 记录 is that pair's history), on the same tab.
        if let compose, compose.isVisible { openCompose(tab: compose.currentTab) }
    }

    private func openWelcome() {
        if let welcome, welcome.isVisible { welcome.show(); return }
        warmUpCitySearch()
        let w = WelcomeWindow(sprites: sprites, defaultRole: options.role ?? .lulu, citySearch: citySearch)
        w.onPlaceChosen = { [weak self] place in self?.setMyPlace(place) }   // v0.12: before apply, which reads the store
        w.onFinish = { [weak self] cfg, _ in
            guard let self else { return }
            NSLog("[lulu] welcome: mode %@, character %@", cfg.effectiveMode.rawValue, cfg.myCharacter.rawValue)
            self.store.save(cfg)
            self.store.setupTodoDismissed.formUnion([SetupTodos.cityID, SetupTodos.remindersID])   // v0.13: the welcome flow already asked
            // The profile starts with no pair (一个人) or with this one as its primary.
            self.store.profileCharacter = cfg.myCharacter
            self.store.pairs = PairsState()
            if cfg.effectiveMode == .solo {
                self.soloConfig = cfg
                self.applyProfile()
            } else {
                self.addPair(cfg, alias: nil)
            }
        }
        welcome = w
        w.show()
    }

    /// Couple: 我的角色 is the seat, so changing it moves me to the other seat and TA (still on the old seats) no
    /// longer reaches me until they switch too. Returns whether to go ahead.
    private func confirmSeatMove(to character: PetCharacter) -> Bool {
        seatConfirmAsks += 1
        if let answer = seatConfirmOverride ?? options.seatConfirm {
            NSLog("[lulu] seat move confirm → %@ (auto: %@)", character.rawValue, answer ? "accept" : "cancel")
            return answer
        }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = L("换成{character}？", ["character": character.displayName])
        alert.informativeText = L("情侣模式下，角色就是你的座位。换了之后，TA 也要在设置里换成{other}，不然两边会对不上，收不到彼此的消息。", ["other": character.other.displayName])
        alert.addButton(withTitle: L("换，我会告诉TA"))
        alert.addButton(withTitle: L("取消"))
        alert.window.appearance = NSAppearance(named: .aqua)
        NSApp.activate()
        return alert.runModal() == .alertFirstButtonReturn
    }

    /// Settings: the 模式 / 角色 picker changed and the config is usable: applied at once. False = refused.
    private func applyModeChange(_ cfg: AppConfig) -> Bool {
        guard cfg != config else { return true }
        NSLog("[lulu] mode change: %@ / %@ (seat %@)", cfg.effectiveMode.rawValue, cfg.myCharacter.rawValue, cfg.role.rawValue)
        return saveGeneral(cfg)
    }

    /// Settings 通用 (保存, or the 模式 picker): the pairing fields edit the current pair. 一个人 (offered with at most one
    /// pair) keeps the code and URL in `config`, as before, and leaves the pair list empty; a profile without a pair
    /// gets this one as its first. False = refused (nothing saved; the draft stays unsaved).
    @discardableResult
    private func saveGeneral(_ cfg: AppConfig) -> Bool {
        guard pairsEditable, !refusedWhileRemoving() else { return false }
        let count = pairs.state.items.count
        if cfg.effectiveMode == .solo {
            guard count <= 1 else { NSLog("[lulu] settings: 一个人 is not offered with %ld pairs", count); return false }
            store.save(cfg)
            store.profileCharacter = cfg.myCharacter
            store.pairs = PairsState()
            soloConfig = cfg
            applyProfile()   // the pair's seat is signed off
            return true
        }
        guard let cur = pairs.current else {
            store.profileCharacter = cfg.myCharacter   // 我的角色 on this page is the new pair's
            if case .failure(let e) = addPair(cfg, alias: nil) { tell(Self.addPairFailure(e), L("这个配对没有加上。")); return false }
            return true
        }
        var cfg = cfg
        // The same character written the old way (none stored = the seat's) is not a change.
        if cfg.myCharacter == cur.entry.config.myCharacter { cfg.character = cur.entry.config.character }
        guard cfg != cur.entry.config else { return true }
        let previous = cur.entry.config
        switch pairs.replaceConfig(of: cur.id, with: cfg) {
        case .failure(let e):
            NSLog("[lulu] settings: re-pairing refused (%@)", String(describing: e))
            tell(Self.addPairFailure(e), L("设置没有保存。"))
            return false
        case .success:
            if Self.seatChanged(from: previous, to: cfg) { dropQueued(from: pairs.state.items.count > 1 ? cur.id : nil) }
            applyCurrentPair(cfg)
            return true
        }
    }

    /// Settings 我的角色 with at least one pair: every pair follows (a couple seat moves: asked once first, as before).
    private func setProfileCharacter(_ c: PetCharacter) -> Bool {
        guard pairsEditable, !removalInFlight else { return false }
        guard !pairs.state.items.isEmpty else { return true }   // no pair (yet): the 通用 config carries it
        guard c != (store.profileCharacter ?? config?.myCharacter) else { return true }
        if pairs.state.items.contains(where: { $0.config.effectiveMode == .couple }), !confirmSeatMove(to: c) { return false }
        let previous = config
        let moved = pairs.setCharacter(c)
        NSLog("[lulu] character → %@ (%ld couple seat(s) moved)", c.rawValue, moved.count)
        guard let cfg = config else { return true }
        if Self.seatChanged(from: previous, to: cfg) { dropQueued(from: nil) }
        applyCurrentPair(cfg)
        return true
    }

    // MARK: v0.26 relay busy / 「没发出去 · 重发」

    private var isHostedPair: Bool { config?.isHosted == true }
    /// Why the server can't be reached right now (nil = connected / connecting / misconfigured).
    private var linkTrouble: LinkTrouble? { if case .offline(let t)? = connection { return t }; return nil }
    /// The helper under the first message of this session that did not go out (record), nil = none yet / resent.
    private var unsentHelper: (id: String, line: UnsentHelpLine)?
    /// `--demo-unsent`: ids of the fake failed messages.
    private var demoUnsentIds: Set<String> = []
    /// `pair`'s messages that did not go out (nil = the current pair's); the `--demo-unsent` ones are the current pair's.
    private func unsentIds(for pair: String?) -> Set<String> {
        let ch = pair.map { pairs.runtime($0)?.channel } ?? channel
        let demo = pair == nil || pair == pairs.current?.id ? demoUnsentIds : []
        return Set(ch?.failedIds ?? []).union(demo)
    }

    /// The tiny warning under the compose title while the server can't be reached.
    private var composeStatusNote: String? {
        switch connection {
        case .connected?, nil: return nil
        case .offline(let t)?: return L("⚠︎ {status}，现在发可能发不出去", ["status": t.statusLine(hosted: isHostedPair)])
        default: return L("⚠︎ 还没连上，现在发可能发不出去")
        }
    }

    /// `pair`: the pair the message was for (「去重发」 opens its 记录).
    private func sendFailed(_ m: Message, trouble: LinkTrouble?, hosted: Bool, pair: String?) {
        let h = UnsentHelp.line(trouble, hosted: hosted)
        let line = UnsentHelpLine(text: h.text, link: h.link)
        NSLog("[lulu] send failed: a %@ message did not go out (%@)", m.kind.rawValue, trouble?.rawValue ?? "refused")
        visits.messageDidNotGoOut()
        if unsentHelper == nil, OnceGate.unsentHelper.take() {
            unsentHelper = (m.id, line)
            if let pet {
                let body = h.link ? h.text.replacingOccurrences(of: " → ", with: "") : h.text
                notice.show(title: nil, body: body,
                            actionTitle: h.link ? UnsentHelp.busyLink : L("去重发"),
                            action: { [weak self] in
                                if h.link { NSWorkspace.shared.open(UnsentHelp.helpURL) } else { self?.openCompose(tab: .history, historyPair: pair) }
                            },
                            beside: pet.spriteScreenRect)
            }
        } else {
            pet?.showToast(L("有一条没发出去 · 在「记录」里可以重发"))
        }
        NotificationCenter.default.post(name: HistoryModel.unsentDidChange, object: nil)
    }

    /// 「重发」 in `pair`'s 记录 (nil = the current pair's).
    private func resendUnsent(_ id: String, pair: String?) {
        if unsentHelper?.id == id { unsentHelper = nil }
        if demoUnsentIds.remove(id) != nil {
            NSLog("[lulu] demo: resend of a fake failed message")
        } else if let m = (pair.map { pairs.runtime($0)?.channel } ?? channel)?.resend(id) {
            NSLog("[lulu] resend: a %@ message goes again as %@", m.kind.rawValue, m.id)
        }
        NotificationCenter.default.post(name: HistoryModel.unsentDidChange, object: nil)
    }

    /// `--demo-unsent`: one text of mine that did not go out (in history, marked failed), as a send failure.
    private func runDemoUnsent() {
        guard let role else { return }
        var m = Message.text("今晚一起吃火锅吗？", from: role, ts: nowMs())  // i18n-ignore: demo sample text
        m.id = PushKey.generate(at: m.ts)
        history.append(m)
        demoUnsentIds.insert(m.id)
        sendFailed(m, trouble: options.demoLink ?? .busy, hosted: isHostedPair || options.demoLink == .busy, pair: pairs.current?.id)
    }

    private func connectionChanged(_ state: PairChannel.ConnectionState) {
        NSLog("[lulu] connection: %@", String(describing: state))
        connection = state
        statusMenu.setConnection(state)
        switch state {
        case .misconfigured:
            // Explain once, softly, next to the pet (never pop Settings by itself). The dummy
            // `--demo` database is always misconfigured, so stay quiet there.
            if !shownMisconfigNotice, !options.demo {
                shownMisconfigNotice = true
                showNotConnectedNotice()
            }
        case .connected:
            if notice.aboutConnection { notice.dismiss() }   // not a stopped-version notice and the like
        default:
            break
        }
    }

    /// "Can't reach the partner" notice for the current state; nil state = nothing to explain.
    private func showNotConnectedNotice() {
        guard let pet else { return }
        switch connection {
        case .misconfigured(let reason)?:
            notice.show(title: L("还没和TA连上哦"),
                        body: L("{reason}\n请在设置里检查 配对码 和 数据库地址（两个人要填一样的）", ["reason": reason]),
                        actionTitle: L("去设置"), action: { [weak self] in self?.openSettings() },
                        connection: true, beside: pet.spriteScreenRect)
        case .offline(let t)?:
            // v0.26: the real reason (never 「网络断开」 while the network is fine); nothing is kept to send later.
            notice.show(title: nil, body: L("{status}，现在发的话可能发不出去", ["status": t.statusLine(hosted: isHostedPair)]),
                        autoHide: 4, connection: true, beside: pet.spriteScreenRect)
        case .connecting?:
            notice.show(title: nil, body: L("还在连接，现在发的话可能发不出去"),
                        autoHide: 3, connection: true, beside: pet.spriteScreenRect)
        case .connected?, nil:
            break
        }
    }

    private func showPet(for character: Role, seat: Role) {
        if pet == nil {
            let w = PetWindow(defaults: store.defaults)
            w.onClick = { [weak self, weak w] in w.map { self?.petClicked($0) } }
            w.onCompose = { [weak self] in self?.openCompose() }
            w.onMoved = { [weak self] in self?.petMoved() }
            w.onDragEnded = { [weak self] origin in self?.visits.homeDragEnded(from: origin) ?? false }
            w.contextMenu = { [weak self] in self?.statusMenu.menu }
            w.onInteraction = { [weak self] in self?.noteActivity("pet click") }
            w.onScaleChosen = { [weak self] s in self?.scaleChosenByHandle(s) }
            w.forceResizeHandle = options.demoResizeHandle
            w.setPetScale(CGFloat(petScale))
            w.onHover = { [weak self] in self?.quietActivity("hover"); self?.scheduleThinkHover() }
            pet = w
            visibility.watch(w)
        }
        guard let pet else { return }
        pet.defaultSlot = seat == .lumei ? 0 : 1   // v0.11: by seat (the character may be either)
        if petCharacter != character || outfit == nil {
            let all = sprites.outfits(for: character), seasons = sprites.seasons(for: character)
            let saved = pinnedOutfit(for: character)
            let pinned = OutfitRules.resolvePin(saved, outfits: all, seasons: seasons, on: today)
            if let saved, let pinned, saved != pinned {
                // e.g. v0.4's 噜妹 "bow" (removed in v0.5): keep the pet pinned, to the preferred outfit.
                NSLog("[lulu] pinned outfit %@ no longer exists: pinned %@ instead", saved, pinned)
                setPinnedOutfit(pinned, for: character)
            }
            let forced = options.outfit.flatMap { all.contains($0) ? $0 : nil }
            guard let o = forced ?? pinned ?? OutfitRules.launchOutfit(rotationPool(for: character), seasons: seasons, on: today) else {
                NSLog("LuluPet: no sprites for %@ under %@", character.rawValue, sprites.root.path)
                return
            }
            petCharacter = character
            outfit = o
            pet.setCharacter(sprites, character: character, outfit: o)
            refreshPresenceLook()
            let why = forced != nil ? "--outfit" : pinned != nil ? "pinned"
                : OutfitRules.isInSeason(o, seasons: seasons, on: today) ? "in season" : "preferred"
            NSLog("[lulu] outfit: %@ (launch, %@; %ld outfits, %ld wearable today)", o, why, all.count,
                  OutfitRules.eligible(all, seasons: seasons, on: today).count)
            refreshOutfitMenu()
            scheduleOutfitRotation()
        }
        pet.setSleeping(false)
        if windowsHidden {
            pet.orderOut(nil)
        } else {
            pet.orderFrontRegardless()
            pet.didAppear()
        }
        petMoved()
        startIdleBehaviour()
    }

    // MARK: Idle behaviour (v0.3): random fidgets, doze after a long time without interaction

    private var uptime: TimeInterval { ProcessInfo.processInfo.systemUptime }
    private lazy var dozeClock = DozeClock(threshold: options.dozeSeconds ?? IdleRules.dozeAfter, now: uptime)
    /// v0.8 省电 quiet mode: after `IdleRules.quietAfter` without interaction the pet holds a still frame.
    private lazy var quietClock = DozeClock(threshold: options.quietSeconds ?? IdleRules.quietAfter, now: uptime)
    private var quietMode = false
    /// v0.10: a pomodoro focus round also holds the still `quiet` frame (and no fidgets).
    private var restQuiet: Bool { quietMode || tools.isFocusing }
    /// v0.10 personal tools: pomodoro + water / stand reminders (all timing rides on the housekeeping timer).
    private lazy var tools = PersonalToolsController(
        store: PersonalToolsStore(defaults: store.defaults),
        env: .init(pet: { [weak self] in self?.pet }, channels: { [weak self] in self?.pairs.all.map(\.channel) ?? [] },
                   character: { [weak self] in self?.role },
                   showBubble: { [weak self] in self?.showPersonalBubble($0) }, sound: sound,
                   blocked: { [weak self] in self?.windowsHidden ?? true },   // v0.18: 勿扰 / 专注 no longer hold my own reminders
                   dnd: { [weak self] in self?.dndOn ?? false },
                   restChanged: { [weak self] in self?.applyRestPose() },
                   needsArm: { [weak self] in self?.housekeeping.setNeedsArm() }))

    // MARK: v0.18 eye drops + personal reminders that 勿扰 never holds (W2)
    /// Eye-drop reminder (`EyeDropsController`; its timing rides on the housekeeping timer as `.eyedrops`).
    private lazy var eyedrops = EyeDropsController(
        env: .init(pet: { [weak self] in self?.pet }, character: { [weak self] in self?.role },
                   showBubble: { [weak self] in self?.showPersonalBubble($0) },
                   config: { [weak self] in self.flatMap { $0.usingDummyConfig ? nil : $0.pairs.primary?.entry.config } },
                   deviceId: store.deviceId,
                   petVisible: { [weak self] in self.map { $0.pet != nil && !$0.windowsHidden } ?? false },
                   menu: { [weak self] in self?.statusMenu },
                   openPanel: { [weak self] in self?.openCompose(tab: .tools) },
                   openSettings: { [weak self] in self?.tools.onOpenSettings?() },
                   needsArm: { [weak self] in self?.housekeeping.setNeedsArm() },
                   closeBubble: { [weak self] header in
                       guard let self else { return }
                       for b in [self.bubble, self.personalBubble] where b.currentItem?.header == header { b.dismissCurrent(viaButton: true) }
                   }),
        store: toolsStore)
    /// v0.30 自定义提醒 (`CustomRemindersController`; `.customReminders` housekeeping deadline, through `tools`).
    private lazy var customReminders = CustomRemindersController(
        store: toolsStore,
        env: .init(pet: { [weak self] in self?.pet },
                   blocked: { [weak self] in self?.windowsHidden ?? true },
                   showBubble: { [weak self] in self?.showPersonalBubble($0) },
                   closeBubble: { [weak self] title in
                       guard let self else { return }
                       for b in [self.bubble, self.personalBubble] {
                           guard let c = b.currentItem, c.header == CustomRemindersController.header, case .text(let t) = c.content, t == title else { continue }
                           b.dismissCurrent(viaButton: true)
                       }
                   },
                   config: { [weak self] in self.flatMap { $0.usingDummyConfig ? nil : $0.pairs.primary?.entry.config } },
                   deviceId: store.deviceId,
                   needsArm: { [weak self] in self?.housekeeping.setNeedsArm() }))
    /// 勿扰 suspends the shared bubble (TA's messages wait); my own reminders (eye drops, water / stand, pomodoro) are
    /// never held (user decision 2026-10-12), so while it is suspended they use this second bubble at the home pet.
    private lazy var personalBubble: BubbleWindow = {
        let b = BubbleWindow()
        b.onShow = { [weak self] _ in self?.sound.play(.bubble) }
        return b
    }()

    private func showPersonalBubble(_ item: BubbleItem) {
        guard dndOn, !windowsHidden, let pet else { bubble.enqueueAtHome(item); return }
        personalBubble.follow(pet.spriteScreenRect)
        personalBubble.enqueueAtHome(item)
    }

    // v0.8.1 省电: one housekeeping timer for every deadline below (see `HousekeepingScheduler`).
    private let housekeeping = HousekeepingScheduler()
    /// Monotonic (uptime) deadlines; nil = not armed.
    private var quietDue: TimeInterval?
    private var dozeDue: TimeInterval?
    private var fidgetDue: TimeInterval?
    private var rotationDue: TimeInterval?
    /// A rotation came due while hidden: it runs shortly after the pet is shown again (no polling meanwhile).
    private var rotationDeferred = false
    /// Due jobs that found the pet busy, and how many retries in a row (`Housekeeping.blockedRetry`).
    private var blockedTasks: Set<HousekeepingTask> = []
    private var blockedStreak = 0

    private func setUpHousekeeping() {
        housekeeping.deadlines = { [weak self] in self?.housekeepingDeadlines() ?? HousekeepingDeadlines() }
        housekeeping.run = { [weak self] task in self?.runHousekeeping(task) }
    }

    private func housekeepingDeadlines() -> HousekeepingDeadlines {
        var armed = false
        if let pet {
            let pose = RestPose.pick(dozing: pet.isDozing, quiet: restQuiet, dnd: dndOn)
            armed = Housekeeping.fidgetsArmed(pose: pose, hidden: windowsHidden, paused: SpritePlayer.paused)
        }
        fidgetDue = Housekeeping.fidgetDeadline(current: fidgetDue, armed: armed, now: uptime,
                                                delay: IdleRules.fidgetDelay(fixed: options.fidgetSeconds, unit: Double.random(in: 0...1)))
        let dndEnd = dnd.endDeadline // prelaunch-B1: not gated on dndOn (false once the end passes -> timer never fired)
        let hideEnd = hide.manual ? hide.until : nil
        var d = HousekeepingDeadlines(quiet: quietDue, doze: dozeDue, rotation: rotationDue, fidget: fidgetDue,
                                      dndEnd: dndEnd, hideEnd: hideEnd)
        tools.fill(&d)   // v0.10 pomodoro / water / stand
        eyedrops.fill(&d)   // v0.18
        d.weather = weatherDeadline()   // v0.12
        d.updateCheck = updater.deadline()   // v0.14
        d.location = LocationRules.deadline(auto: weatherStore.myPlaceAuto && !locating, last: locationLastAttempt, now: wallClock)   // v0.14.1
        return d
    }

    private func runHousekeeping(_ task: HousekeepingTask) {
        switch task {
        case .quiet: quietDue = nil; quietCheck()
        case .doze: dozeDue = nil; dozeCheck()
        case .fidget: fidgetDue = nil; fidgetNow()
        case .rotation: rotationDue = nil; rotateOutfit()
        case .dndEnd: checkDNDExpiry(reason: "timer")
        case .hideEnd: hideTimeUp()
        case .pomodoro, .water, .stand, .customReminders: tools.run(task)
        case .eyedrops: eyedrops.run(task)   // v0.18
        case .weather: refreshWeather(force: true)   // v0.12: the job only exists (and is only due) when weather is needed
        case .updateCheck: updater.runAuto()   // v0.14: the daily update check
        case .location: refreshLocation(userInitiated: false)   // v0.14.1: 3 h after the last look-up, only while auto-location is on
        }
    }

    /// A due job found the pet busy: try again soon (backing off while it stays busy).
    private func retryWhenFree(_ task: HousekeepingTask) -> TimeInterval {
        blockedTasks.insert(task)
        blockedStreak += 1
        return uptime + Housekeeping.blockedRetry(attempt: blockedStreak)
    }

    /// Whatever blocked a due job may be over (bubble read, visit over, interaction): retry within `IdleRules.retry`.
    private func somethingEnded() {
        releaseFocusHold(reason: "something ended")
        blockedStreak = 0
        guard !blockedTasks.isEmpty else { return }
        let soon = uptime + IdleRules.retry
        for t in blockedTasks {
            switch t {
            case .quiet: quietDue = quietDue.map { min($0, soon) }
            case .doze: dozeDue = dozeDue.map { min($0, soon) }
            case .rotation: rotationDue = rotationDue.map { min($0, soon) }
            default: break
            }
        }
        blockedTasks = []
        housekeeping.setNeedsArm()
    }

    /// Something is going on with the home pet: no doze, no fidget right now.
    private var homePetBusy: Bool {
        guard let pet else { return true }
        return pet.isBusy || pet.isDragging || pet.inputLocked || visits.isActive
            || bubble.isOnScreen || compose?.isVisible == true   // B11: a suspended bubble isn't visible
    }

    // MARK: v0.12 weather (shared)
    lazy var weatherStore = WeatherStore(defaults: store.defaults)
    var weather = WeatherState()
    /// Fetches my city's weather and (paired) TA's, at most 2 requests; `force` skips the 30-minute due check (a city
    /// changed, the housekeeping job fired). Does nothing without my city. `--fake-weather`: fixed data, no network.
    func refreshWeather(force: Bool) {
        let now = wallClock
        let mine = weatherStore.myPlace
        let theirs = currentPartnerPlace()
        var changed = false
        if mine != weatherTrackedMine {
            weatherTrackedMine = mine
            weather.mine = mine.flatMap { weatherStore.cached(for: $0) }
            weatherLastAttempt = nil
            changed = true
        }
        if theirs != weather.partnerPlace {
            weather.partnerPlace = theirs
            weather.partner = theirs.flatMap { weatherStore.cached(for: $0) }
            weatherLastAttempt = nil
            changed = true
        }
        if changed { weatherDidChange() }
        guard let mine else { return }
        if weatherFetching {
            // A city changed (or a forced refresh came) while a fetch runs: fetch again once it is done, so a
            // partner city that arrives a moment after launch isn't left without weather for 30 minutes.
            if changed || force { weatherRefetchPending = true }
            return
        }
        if !force {
            guard weatherNeeded, WeatherRefresh.isDue(last: weatherLastRefresh(), now: now) else { return }
        }
        weatherLastAttempt = now   // a failure waits the full interval too
        if options.fakeWeather {
            takeWeather(mine: FakeWeather.snapshot(for: mine, now: now), partner: theirs.map { FakeWeather.snapshot(for: $0, now: now) },
                        mineAt: mine, partnerAt: theirs)
            return
        }
        weatherFetching = true
        let client = WeatherClient()
        NSLog("[lulu] weather: fetching %@%@", mine.name, theirs.map { " + \($0.name)" } ?? "")
        let store = weatherStore
        let ua = NWSClient.userAgent(version: AppVersionSource.current)
        Task { @MainActor [weak self] in
            // v0.14.1: US places use a nearby station's observation (NWS), everything else (and any failure) Open-Meteo
            let m = try? await client.currentBest(for: mine, store: store, userAgent: ua)
            var t: (snapshot: WeatherSnapshot, source: String)?
            if let theirs { t = try? await client.currentBest(for: theirs, store: store, userAgent: ua) }
            NSLog("[lulu] weather: %@ ← %@%@", mine.name, m?.source ?? "failed", theirs.map { ", \($0.name) ← \(t?.source ?? "failed")" } ?? "")
            guard let self else { return }
            self.weatherFetching = false
            self.weatherLastAttempt = self.wallClock
            if m == nil { NSLog("[lulu] weather: no data for %@ (keeping the last result)", mine.name) }
            self.takeWeather(mine: m?.snapshot, partner: t?.snapshot, mineAt: mine, partnerAt: theirs)
            if self.weatherRefetchPending {
                self.weatherRefetchPending = false
                if self.weatherStore.myPlace != mine || self.weather.partnerPlace != theirs { self.refreshWeather(force: true) }
            }
        }
    }

    /// Stores a fetch result; one for a city that has been changed meanwhile is dropped.
    private func takeWeather(mine m: WeatherSnapshot?, partner t: WeatherSnapshot?, mineAt: WeatherPlace, partnerAt: WeatherPlace?) {
        if mineAt == weatherStore.myPlace, let m {
            weather.mine = m
            weatherStore.setCached(m, for: mineAt)
        }
        if let partnerAt, partnerAt == weather.partnerPlace, let t {
            weather.partner = t
            weatherStore.setCached(t, for: partnerAt)
        }
        weatherDidChange()
    }
    // MARK: end v0.12 weather (shared)

    // MARK: v0.12 weather looks (Task 3)
    private var weatherFetching = false
    private var weatherRefetchPending = false
    private var weatherLastAttempt: TimeInterval?
    private var weatherTrackedMine: WeatherPlace?
    private var weatherLoggedLook: WeatherLook??
    private var weatherAvatars: [String: NSImage] = [:]
    private var lastPartnerPresenceLog = ""

    /// TA's city (their presence), or with `--fake-weather` and none published 上海, so paired snapshots have a second row.
    private func currentPartnerPlace() -> WeatherPlace? {
        guard !isSolo, config != nil else { return nil }
        return channel?.partnerPresence?.place ?? options.demoPartnerPlace ?? (options.fakeWeather ? FakeWeather.places[1] : nil)
    }

    /// Something shows weather: an open compose panel, a character with weather clips, or (paired) TA's city for the 想 TA bubble.
    private var weatherNeeded: Bool {
        WeatherPlan.needsRefresh(hasPlace: weatherStore.myPlace != nil, partnerHasPlace: weather.partnerPlace != nil || currentPartnerPlace() != nil,
                                 composeOpen: compose?.isVisible == true, hasClips: pet?.hasWeatherClips == true)
    }

    private func weatherLastRefresh() -> TimeInterval? {
        WeatherPlan.lastRefresh(fetchedAt: [weather.mine?.fetchedAt] + (weather.partnerPlace == nil ? [] : [weather.partner?.fetchedAt]),
                                lastAttempt: weatherLastAttempt)
    }

    /// `HousekeepingDeadlines.weather` (wall clock): nil unless weather is needed; then 30 min after the last refresh.
    private func weatherDeadline() -> TimeInterval? {
        WeatherPlan.deadline(needed: weatherNeeded && !weatherFetching, last: weatherLastRefresh(), now: wallClock)
    }

    /// My weather's look (rain / snow / hot / cold / windy) unless the data is stale; nil = no look.
    private var currentWeatherLook: WeatherLook? {
        guard let s = weather.mine, !WeatherRefresh.isStale(fetchedAt: s.fetchedAt, now: wallClock) else { return nil }
        return WeatherLook.of(s)
    }

    /// The in-memory weather changed: an open compose panel's weather card, the pet's look.
    private func weatherDidChange() {
        if let compose, compose.isVisible { compose.setWeatherCard(composeWeatherCard()) }
        thinkWeatherChanged()
        refreshPresenceLook()
        let look = currentWeatherLook
        if weatherLoggedLook != .some(look) {
            weatherLoggedLook = .some(look)
            let has = look.map { l in petCharacter.map { !sprites.weatherClips(for: $0, look: l).isEmpty } ?? false } ?? false
            NSLog("[lulu] weather look: %@%@", look?.rawValue ?? "none", look == nil ? "" : (has ? " (this character has clips for it)" : " (no clips for this character)"))
        }
        housekeeping.setNeedsArm()
    }

    /// The character / mode / channel changed (apply): partner row, avatars, the pet's weather clips, first fetch.
    private func weatherConfigChanged() {
        refreshWeather(force: false)
        weatherDidChange()
    }

    private func partnerPlaceMaybeChanged() {
        if weatherNeeded, currentPartnerPlace() != weather.partnerPlace { refreshWeather(force: true) }
    }

    /// A tiny portrait: the first idle frame of the character's current (pinned or worn) outfit.
    private func avatarOutfit(for character: Role) -> String {
        let o = character == petCharacter ? outfit : pinnedOutfit(for: character)
        return o ?? sprites.outfits(for: character).first ?? "classic"
    }

    private func avatar(for character: Role) -> NSImage? {
        let outfitName = avatarOutfit(for: character)
        let key = "\(character.rawValue)/\(outfitName)"
        if let img = weatherAvatars[key] { return img }
        guard let url = sprites.clip(character, outfit: outfitName, action: .idle)?.frames.first,
              let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                                                    kCGImageSourceThumbnailMaxPixelSize: 96,
                                                                    kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary)
        else { return nil }
        let img = NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        weatherAvatars[key] = img
        return img
    }
    // MARK: end v0.12 weather looks (Task 3)

    // MARK: v0.13.3 想 TA thought bubble (rules in LuluCore ThinkRules; window in ThinkBubbleWindow)
    private lazy var thinkWindow = ThinkBubbleWindow()
    private var thinkLastShown: TimeInterval?
    private var thinkNextIdle: TimeInterval?
    private var thinkHoverWork: DispatchWorkItem?
    /// TA's last known weather look (for the "TA 那边下雨啦" trigger); `thinkPartnerHad` = a fresh snapshot existed.
    private var thinkPartnerLook: WeatherLook?
    private var thinkPartnerHad = false
    private var thinkPartnerPlace: WeatherPlace?

    private func thinkContext() -> ThinkContext {
        ThinkContext(solo: isSolo, hidden: windowsHidden || hide.isHidden, dnd: dndOn, focus: tools.isFocusing,
                     quiet: restQuiet || (pet?.isDozing ?? false) || (pet?.isSleeping ?? false),
                     visitActive: visits.isActive, bubbleShowing: bubble.isOnScreen,
                     petBusy: homePetBusy || thinkWindow.isShowing)
    }

    /// Shows the bubble when the rules allow (or `force`, for demos). Returns whether it was shown.
    @discardableResult
    private func tryThink(_ reason: ThinkReason, force: Bool = false, demo: WeatherSnapshot? = nil) -> Bool {
        let isPeek = reason == .peek
        guard config != nil, let pet else { return false }
        if !force {
            guard ThinkRules.shouldShow(reason, context: thinkContext(), lastShown: thinkLastShown, now: uptime) else { return false }
        }
        guard let theirs = Role(rawValue: partnerCharacter().rawValue), let scene = thinkScene(for: theirs) else { return false }
        let place = weather.partnerPlace ?? currentPartnerPlace()
        var snap = demo ?? weather.partner
        if demo == nil, let s = snap, WeatherRefresh.isStale(fetchedAt: s.fetchedAt, now: wallClock) { snap = nil }
        let now = Date()
        let shownSnap = snap.map { s in var s = s; if demo != nil { s.fetchedAt = now.timeIntervalSince1970 }; return s }
        let bar = isPeek ? ThinkRules.peekBarText(online: partnerOnlineForPeek(), place: place, snapshot: shownSnap, now: now)
                         : ThinkRules.barText(reason: reason, place: place, snapshot: shownSnap, now: now)
        thinkLastShown = uptime
        NSLog("[lulu] think: 想 TA (%@) bar \"%@\"", String(describing: reason), bar ?? "-")
        thinkWindow.show(.init(clip: scene.clip, still: scene.still, dimmed: scene.dimmed, badge: scene.badge, barText: bar,
                               flourish: ThinkRules.flourish(snap), clickToClose: isPeek), anchor: pet.spriteScreenRect,
                         now: isPeek ? ThinkRules.peekDuration : ThinkRules.duration)
        return true
    }

    /// v0.14.2: TA's character as on TA's desk: TA's published outfit (else the last message's, else the character's
    /// preferred one; only outfits we have) and pose (`PresenceLook` / `ThinkPoseLook`). Offline TA reads as idle.
    private func thinkScene(for theirs: Role) -> (clip: SpriteClip, still: Bool, dimmed: Bool, badge: ThinkBubbleWindow.Badge?)? {
        let presence = channel?.partnerPresence
        let online = presence.map { Presence.isOnline(lastSeen: $0.lastSeen, now: Int64(wallClock * 1000), thresholdMs: Presence.thresholdMs) } ?? false
        let pose: PetPose? = online ? presence?.pose : nil
        let outfitName = ThinkOutfit.pick(published: presence?.outfit, lastMessage: lastPartnerOutfit,
                                          available: sprites.outfits(for: theirs), preferred: sprites.preferredOutfit(for: theirs)) ?? "classic"
        guard let idle = sprites.clip(theirs, outfit: outfitName, action: .idle) else { return nil }
        let focusClip = sprites.namedClips(theirs, outfit: outfitName, list: .clips).first { ToolClips.pool(.focus, for: theirs).contains($0.name) }?.clip
        let kind = ThinkPoseLook.resolve(pose, hasFocusClip: focusClip != nil,
                                         hasWeatherClip: { !sprites.weatherNamedClips(for: theirs, look: $0).isEmpty })
        let quiet = sprites.clip(theirs, outfit: outfitName, action: .quiet) ?? idle
        NSLog("[lulu] think: TA draws %@ in %@, pose %@ → %@ (%@)", theirs.rawValue, outfitName, pose?.raw ?? "-", String(describing: kind),
              online ? "online" : "offline / no presence")
        switch kind {
        case .idleLoop: return (idle, false, false, nil)
        case .dozeStill:
            if let sleep = sprites.exactClip(theirs, outfit: outfitName, action: .sleep) { return (sleep, true, false, .tiny("z z")) }
            return (idle, true, true, .tiny("z z"))
        case .quietStill: return (quiet, true, false, nil)
        case .focusClip: return (focusClip ?? idle, false, false, nil)
        case .focusStill: return (quiet, true, false, .tiny("🍅"))
        case .dndStill: return (quiet, true, false, .sign(ThinkPoseLook.dndSign(presence?.dnd)))
        case .weatherClip(let look):
            let clips = sprites.weatherNamedClips(for: theirs, look: look)
            return (clips.randomElement()?.clip ?? idle, false, false, nil)
        }
    }

    /// v0.14.2: how my pet looks on my desk, published in presence (outfit + pose) for TA's 想 TA bubble.
    private func refreshPresenceLook() {
        let look = presenceLook
        pairs.forEachChannel { $0.setLook(look) }
    }

    private var presenceLook: PresenceLook {
        let look = currentWeatherLook
        let hasClips = look.map { l in petCharacter.map { !sprites.weatherClips(for: $0, look: l).isEmpty } ?? false } ?? false
        let pose = PetPose.derive(hidden: windowsHidden || hide.isHidden, dnd: dndOn, focus: tools.isFocusing,
                                  dozing: pet?.isDozing ?? false, quiet: restQuiet, weather: look, hasWeatherClips: hasClips)
        return PresenceLook(outfit: outfit, pose: pose)
    }
    /// The outfit on TA's most recent message (fallback for the bubble when presence has none).
    private var lastPartnerOutfit: String?

    /// Called from the fidget slot (no timer of its own): the first call draws a 20–40 min wait, later calls show the
    /// bubble once it is over (and keep trying on later fidgets while something blocks it).
    private func thinkIdleTick() -> Bool {
        guard !isSolo, config != nil else { thinkNextIdle = nil; return false }
        guard let due = thinkNextIdle else {
            thinkNextIdle = uptime + ThinkRules.idleDelay(unit: Double.random(in: 0...1)); return false
        }
        guard uptime >= due, tryThink(.idle) else { return false }
        thinkNextIdle = nil
        return true
    }

    /// Mouse resting on the pet: after ~1 s (if still there) the bubble may show (60 s cooldown in the rules).
    private func scheduleThinkHover() {
        thinkHoverWork?.cancel()
        guard !isSolo, config != nil else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.pet?.isPointerOver == true else { return }
            self.tryThink(.hover)
        }
        thinkHoverWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + ThinkRules.hoverDelay, execute: work)
    }

    /// TA's weather changed: rain / snow / hot starting now announces itself (not at the first data).
    private func thinkWeatherChanged() {
        guard !isSolo else { thinkPartnerHad = false; thinkPartnerLook = nil; return }
        let place = weather.partnerPlace
        if place != thinkPartnerPlace { thinkPartnerPlace = place; thinkPartnerHad = false; thinkPartnerLook = nil }
        let fresh = weather.partner.flatMap { WeatherRefresh.isStale(fetchedAt: $0.fetchedAt, now: wallClock) ? nil : $0 }
        let look = fresh.flatMap { WeatherLook.of($0) }
        let trigger = ThinkRules.weatherTrigger(previous: thinkPartnerLook, hadData: thinkPartnerHad, current: look)
        thinkPartnerHad = fresh != nil
        thinkPartnerLook = look
        if let trigger { tryThink(.weather(trigger)) }
    }

    /// `--demo-think rain@2`: the bubble with a fixed weather for TA (snapshots).
    private func demoThink(_ kind: String) {
        let place = weather.partnerPlace ?? currentPartnerPlace() ?? FakeWeather.places[1]
        let now = wallClock
        let s: WeatherSnapshot
        switch kind {
        case "snow": s = WeatherSnapshot(condition: .snow, temperature: -2, high: 1, low: -5, windSpeed: 8, isDay: true, fetchedAt: now)
        case "clear": s = WeatherSnapshot(condition: .clear, temperature: 24, high: 27, low: 16, windSpeed: 10, isDay: true, fetchedAt: now)
        default: s = WeatherSnapshot(condition: .rain, temperature: 19, high: 21, low: 17, windSpeed: 18, isDay: true, fetchedAt: now)
        }
        if weather.partnerPlace == nil { weather.partnerPlace = place }
        NSLog("[lulu] demo: 想 TA (%@)", kind)
        tryThink(.idle, force: true, demo: s)
    }
    // MARK: end v0.13.3 想 TA

    // MARK: v0.14.3 偷看 (peek at TA on demand; private: nothing is sent)
    private var peekInFlight = false
    private var peekWaiting = false   // prelaunch-A: a peek is waiting for the speech bubble to go (a 2nd press must not start a 2nd wait)

    /// --demo-peek: a faked TA state for this peek (nil = real).
    private var peekDemoState: String?
    /// TA online as the last presence read says (a demo state overrides it for snapshots).
    private func partnerOnlineForPeek() -> Bool {
        if let d = peekDemoState { return d == "online" }
        guard let p = channel?.partnerPresence else { return false }
        return Presence.isOnline(lastSeen: p.lastSeen, now: Int64(wallClock * 1000), thresholdMs: Presence.thresholdMs)
    }
    private func partnerEverSeenForPeek() -> Bool {
        if let d = peekDemoState { return d != "never" }
        return channel?.partnerPresence?.lastSeen != nil || lastPartnerOutfit != nil
    }

    /// 「👀 偷看」 / 「偷看 TA 👀」: one fresh GET of TA's presence, then the 想 TA bubble with that outfit / pose / weather.
    /// Ignores the 60 s cooldown and dnd / focus / quiet / doze (the user asked); a visit in progress or TA never seen
    /// gives a toast; a speech bubble on screen makes the peek wait until it is gone (the cleaner of the two options:
    /// nothing overlaps and the message being read stays readable).
    func peekAtPartner() {
        guard config != nil, !isSolo, pet != nil, !peekInFlight, !peekWaiting else { return }   // prelaunch-A: peekWaiting
        NSLog("[lulu] peek: asked")
        // Checks that need no fetch: hidden / visit (a waiting speech bubble is handled after the fetch).
        let pre = ThinkRules.peekVerdict(context: thinkContext(), partnerEverSeen: true)
        if pre != .show && pre != .wait { applyPeekVerdict(pre); return }
        if peekDemoState != nil || usingDummyConfig || channel == nil || connection != .connected {
            finishPeek(waitedSince: nil)
            return
        }
        peekInFlight = true
        pet?.showToast(ThinkRules.peekCheckingToast)   // the press is acknowledged at once (the fetch takes up to 2 s)
        let started = uptime
        channel?.refreshPartnerPresenceNow { [weak self] online in
            guard let self else { return }
            self.peekInFlight = false
            NSLog("[lulu] peek: fresh presence in %.2f s → %@", self.uptime - started, online.map { $0 ? "online" : "offline" } ?? "check failed (last known)")
            self.finishPeek(waitedSince: nil)
        }
    }

    private func finishPeek(waitedSince: TimeInterval?) {
        guard !isSolo else { peekWaiting = false; return }   // prelaunch-A
        let v = ThinkRules.peekVerdict(context: thinkContext(), partnerEverSeen: partnerEverSeenForPeek())
        switch v {
        case .show:
            peekWaiting = false   // prelaunch-A
            tryThink(.peek, force: true)
        case .wait:
            // A speech bubble is on screen: look again every 0.5 s (only while a peek is waiting), give up after 30 s.
            let since = waitedSince ?? uptime
            guard !ThinkRules.peekWaitExpired(since: since, now: uptime) else {   // prelaunch-A; an unread bubble never goes by itself: say so
                peekWaiting = false
                NSLog("[lulu] peek: gave up waiting for the speech bubble")
                pet?.showToast(ThinkRules.peekGaveUpToast)
                return
            }
            if waitedSince == nil {
                peekWaiting = true
                NSLog("[lulu] peek: waiting for the speech bubble")
                pet?.showToast(ThinkRules.peekWaitToast)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.finishPeek(waitedSince: since) }
        default:
            peekWaiting = false   // prelaunch-A
            applyPeekVerdict(v)
        }
    }

    private func applyPeekVerdict(_ v: ThinkRules.PeekVerdict) {
        switch v {
        case .toast(let text):
            NSLog("[lulu] peek: toast \"%@\"", text)
            pet?.showToast(text)
        case .ignore:
            NSLog("[lulu] peek: ignored (solo / hidden)")
        default: break
        }
    }
    // MARK: end v0.14.3 偷看

    private func startIdleBehaviour() {
        noteActivity("pet shown")
        fidgetDue = nil   // a fresh random wait
        housekeeping.setNeedsArm()
    }

    /// Click / drag / double click / menu / compose / sending / incoming message: restarts the doze
    /// countdown and wakes a dozing pet (happy once, then idle).
    private func noteActivity(_ reason: String) {
        quietActivity(reason)
        if dozeClock.activity(now: uptime), let pet {
            NSLog("[lulu] idle: woke up (%@)", reason)
            pet.setDozing(false)
            refreshPresenceLook()
            if !pet.isBusy { pet.playOnce(.happy) }
        }
        dozeDue = uptime + dozeClock.threshold
        blockedTasks.remove(.doze)
        somethingEnded()
        housekeeping.setNeedsArm()
    }

    /// v0.8: interaction / hover / incoming visit: leave quiet mode at once and restart its countdown.
    private func quietActivity(_ reason: String) {
        quietClock.activity(now: uptime)
        if quietMode {
            quietMode = false
            NSLog("[lulu] quiet: animating again (%@)", reason)
            applyRestPose()
        }
        quietDue = uptime + quietClock.threshold
        blockedTasks.remove(.quiet)
        housekeeping.setNeedsArm()
    }

    private func quietCheck() {
        let now = uptime
        if !quietMode, quietClock.isDue(now: now), homePetBusy {
            quietDue = retryWhenFree(.quiet)
            return
        }
        switch quietClock.check(now: now, blocked: false) {
        case .wait(let t): quietDue = now + t
        case .doze:
            quietMode = true
            blockedTasks.remove(.quiet)
            NSLog("[lulu] quiet: no interaction for %.0f s, holding the still frame (no fidgets)", quietClock.threshold)
            applyRestPose()
        case .none: break
        }
    }

    /// Quiet mode or 勿扰 → the still `quiet` frame; otherwise the idle loop (dozing keeps its own pose).
    private func applyRestPose() {
        housekeeping.setNeedsArm()   // fidgets are armed only in the idle pose
        guard let pet else { return }
        let pose = RestPose.pick(dozing: pet.isDozing, quiet: restQuiet, dnd: dndOn)
        pet.setQuiet(restQuiet || dndOn)
        refreshPresenceLook()
        DispatchQueue.main.async { [weak pet] in
            guard let pet else { return }
            NSLog("[lulu] rest pose: %@ (%@)", pose.rawValue, pet.isStill ? "still, nothing animating" : "animating")
        }
    }

    private func dozeCheck() {
        let now = uptime
        if !dozeClock.dozing, dozeClock.isDue(now: now), homePetBusy {
            dozeDue = retryWhenFree(.doze)
            return
        }
        switch dozeClock.check(now: now, blocked: false) {
        case .wait(let t): dozeDue = now + t
        case .doze:
            blockedTasks.remove(.doze)
            guard let pet else { return }
            pet.setDozing(true)
            refreshPresenceLook()
            housekeeping.setNeedsArm()   // no fidgets while dozing
            NSLog("[lulu] idle: dozing after %.0f s without interaction (%@, %@)", dozeClock.threshold,
                  pet.hasClip(.sleep) ? "still eyes-closed frame + Zzz" : "frozen idle + Zzz", pet.isStill ? "nothing animating" : "animating")
            sound.play(.doze)
        case .none: break
        }
    }

    private func fidgetNow() {
        if thinkIdleTick() { return }   // v0.13.3: now and then the fidget is a 想 TA bubble instead
        // Once a doze is due, no new fidget starts (it would keep postponing the doze).
        // v0.8: no fidgets in quiet mode / 勿扰, nor while nothing can be seen (v0.8.1: not even scheduled then).
        let pose = RestPose.pick(dozing: pet?.isDozing ?? false, quiet: restQuiet, dnd: dndOn)
        if let pet, pose.allowsFidgets, !SpritePlayer.paused, !homePetBusy, !dozeClock.isDue(now: uptime), !pet.isSleeping, let name = pet.playFidget(weather: currentWeatherLook) {
            NSLog("[lulu] idle: fidget %@%@", name, pet.lastFidgetWasWeather ? " (weather look: \(currentWeatherLook?.rawValue ?? "?"))" : "")
        }
        // The next fidget deadline is drawn when the scheduler re-arms.
    }

    // MARK: Outfits

    /// How often the outfit changes by itself (unless pinned). `--rotate-seconds N` overrides it.
    private static let outfitRotationInterval: TimeInterval = 30 * 60
    /// UserDefaults key: [character rawValue: outfit name] of pinned outfits.
    private static let pinnedOutfitKey = "pinnedOutfit"

    private var rotationInterval: TimeInterval { options.rotateSeconds ?? Self.outfitRotationInterval }

    /// Today for the seasonal outfits (`--today` overrides it).
    private var today: Date { options.today ?? Date() }
    private var outfitRNG = SystemRandomNumberGenerator()

    private func pinnedOutfit(for character: Role) -> String? {
        (store.defaults.dictionary(forKey: Self.pinnedOutfitKey) as? [String: String])?[character.rawValue]
    }

    private func setPinnedOutfit(_ outfit: String?, for character: Role) {
        var all = (store.defaults.dictionary(forKey: Self.pinnedOutfitKey) as? [String: String]) ?? [:]
        all[character.rawValue] = outfit
        store.defaults.set(all, forKey: Self.pinnedOutfitKey)
    }

    private var isOutfitPinned: Bool { petCharacter.flatMap(pinnedOutfit(for:)) != nil }

    private func refreshOutfitMenu() {
        let count = petCharacter.map { sprites.regularOutfits(for: $0).count } ?? 0
        statusMenu.setOutfitChangeEnabled(count > 1)
        statusMenu.setOutfitPinned(isOutfitPinned)
        guard let character = petCharacter else { return }
        let all = sprites.outfits(for: character)
        statusMenu.setOutfitChoices(OutfitChoice.list(outfits: all, labels: sprites.labels(for: character), seasons: sprites.seasons(for: character),
                                                      current: outfit, pinned: pinnedOutfit(for: character), on: today,
                                                      trials: sprites.trials(for: character)),
                                    canGoBack: store.outfitHistory(for: character).canGoBack(valid: all, current: outfit))
        wardrobeWindow?.model.reload()   // v0.30: the 造型衣橱 follows every change (rotation, menu, partner-independent)
    }

    /// v0.30: what the rotation, 换个造型 / 随机换一套 and the launch choice pick from (no trial outfits, none the user
    /// marked 「不想自动换到它」 in the 造型衣橱).
    private func rotationPool(for character: Role) -> [String] {
        OutfitRules.rotationPool(sprites.regularOutfits(for: character), excluding: store.outfitRotationExcluded(for: character))
    }

    /// v0.8 "换回上一个": back to the previous outfit (the pin moves along, like 换个造型).
    private func outfitBack() {
        guard let character = petCharacter else { return }
        var h = store.outfitHistory(for: character)
        guard let o = h.pop(valid: sprites.outfits(for: character), current: outfit) else { return }
        store.setOutfitHistory(h, for: character)
        wearOutfit(o, reason: "back", remember: false)
    }

    /// v0.8 选择造型.
    private func chooseOutfit(_ o: String) {
        guard o != outfit else { return }
        wearOutfit(o, reason: "chosen", remember: true)
    }

    /// Switches to `o` (pushing the outfit being left when `remember`), moves a pin, restarts the rotation.
    private func wearOutfit(_ o: String, reason: String, remember: Bool) {
        guard let pet, let character = petCharacter, sprites.outfits(for: character).contains(o) else { return }
        if remember, let old = outfit { rememberOutfit(old, for: character) }
        outfit = o
        NSLog("[lulu] outfit: %@ (%@)", o, reason)
        refreshPresenceLook()
        pet.transitionOutfit(sprites, character: character, outfit: o) { [weak self] in self?.petMoved() }
        if isOutfitPinned { setPinnedOutfit(o, for: character) }
        scheduleOutfitRotation()
        refreshOutfitMenu()
        NSLog("[lulu] outfit menu: %@", statusMenu.outfitMenuDescription)
    }

    private func rememberOutfit(_ o: String, for character: Role) {
        var h = store.outfitHistory(for: character)
        h.push(o)
        store.setOutfitHistory(h, for: character)
    }

    /// (Re)starts the rotation countdown; no-op when pinned or there is nothing to rotate to.
    private func scheduleOutfitRotation() {
        rotationDeferred = false
        blockedTasks.remove(.rotation)
        rotationDue = nil
        defer { housekeeping.setNeedsArm() }
        guard let character = petCharacter, !isOutfitPinned, sprites.outfits(for: character).count > 1 else { return }
        rotationDue = uptime + rotationInterval
    }

    private func rotateOutfit() {
        guard let pet, !isOutfitPinned else { return }
        // Hidden: nothing polls; the change happens shortly after the pet is shown again (applyHidden).
        if windowsHidden {
            rotationDeferred = true
            NSLog("[lulu] outfit: rotation due while hidden, after showing again")
            return
        }
        // Never cut into a react / happy clip or a message being read: wait until idle.
        if pet.isBusy || bubble.isShowingSomething || visits.isActive {
            rotationDue = retryWhenFree(.rotation)
            return
        }
        switchToOtherOutfit(reason: "rotate")
        scheduleOutfitRotation()
    }

    /// "换个造型": also allowed when pinned, in which case the pin moves to the new outfit.
    private func changeOutfit() {
        guard let character = petCharacter, switchToOtherOutfit(reason: "manual") != nil else { return }
        if isOutfitPinned, let outfit { setPinnedOutfit(outfit, for: character) }
        scheduleOutfitRotation()   // next automatic change is a full interval from now
    }

    @discardableResult
    private func switchToOtherOutfit(reason: String) -> String? {
        guard let pet, let character = petCharacter else { return nil }
        // v0.28: the rotation and 换个造型 never pick a trial outfit (those are only in 选择造型 → 试玩造型);
        // v0.30: nor one marked 「不想自动换到它」 in the 造型衣橱.
        guard let o = OutfitRules.next(after: outfit, outfits: rotationPool(for: character),
                                       seasons: sprites.seasons(for: character), on: today, using: &outfitRNG) else { return nil }
        if let old = outfit { rememberOutfit(old, for: character) }   // v0.8 换回上一个
        outfit = o
        defer { refreshOutfitMenu() }
        refreshPresenceLook()
        NSLog("[lulu] outfit: %@ (%@)", o, reason)
        pet.transitionOutfit(sprites, character: character, outfit: o) { [weak self] in self?.petMoved() }
        return o
    }

    private func togglePin() {
        guard let character = petCharacter, let outfit else { return }
        let pin = !isOutfitPinned
        setPinnedOutfit(pin ? outfit : nil, for: character)
        refreshOutfitMenu()
        scheduleOutfitRotation()   // pinned: stops; unpinned: resumes a full interval from now
        NSLog("[lulu] outfit %@: %@; menu: %@", pin ? "pinned" : "unpinned", outfit, statusMenu.pinItemDescription)
    }

    /// Partner bubbles point at the visitor while it is here, else at the home pet; my own (`atHome`) at the home pet.
    private func petMoved() {
        guard let pet else { return }
        let home = bubble.currentItem?.atHome == true
        bubble.follow(home ? pet.spriteScreenRect : (visits.bubbleAnchor ?? pet.spriteScreenRect))
        thinkWindow.follow(pet.spriteScreenRect)
        personalBubble.follow(pet.spriteScreenRect)   // v0.18
    }

    // MARK: Incoming

    /// S8: logs never carry what the two of them wrote — a text is logged as its length only.
    private static func logBody(_ m: Message) -> String {
        m.text.map { "\($0.count) chars" } ?? m.stickerId ?? m.remindRaw ?? ""
    }

    /// A partner message from `pair` (nil = a local / demo item): the partner's character comes to visit and says it
    /// (VisitController). Every pair plays in full; only the current one feeds the 记录 live chat and the thought bubble.
    private func receive(_ m: Message, live: Bool, from pair: String?) {
        let isCurrent = pair != nil && pair == pairs.current?.id
        if let pair {
            NSLog("[lulu] received %@: %@ (id %@, ts %lld, trip %@, %@%@)", m.kind.rawValue, Self.logBody(m), m.id, m.ts,
                  m.trip ?? "-", live ? "live" : "backlog", isCurrent ? "" : ", pair \(Redact.pairId(pair))")
        }
        PairHooks.noteReceived(m, pair: pair, header: bubbleItem(for: m, from: pair).0?.header ?? L("{pair}说：", ["pair": senderName(for: m, from: pair)]))
        if let pair, let o = m.outfit { pairs.runtime(pair)?.lastPartnerOutfit = o }
        if isCurrent, let o = m.outfit { lastPartnerOutfit = o }
        guard pet != nil else { return }
        thinkWindow.dismiss()   // v0.13.3: a real message beats the thought bubble
        checkDNDExpiry(reason: "incoming")
        releaseFocusHold(reason: "incoming")
        if hide.isHidden || dndOn || holdingForFocus {
            // v0.8 勿扰: no visitor, no bubble, no sound — queued like the hidden queue (🍊N), shown as the
            // 诚意清单 when 勿扰 ends. v0.10: our own pomodoro focus holds visitors the same way.
            awayMessages.append((m, pair))
            if dndOn { awayBatchIsDND = true } else if !hide.isHidden { awayBatchIsFocus = true }
            statusMenu.setUnseen(awayMessages.count)
            NSLog("[lulu] %@: queued %@ (%ld waiting), menu bar \"%@\"", dndOn ? "dnd" : hide.isHidden ? "hidden" : "focus", m.kind.rawValue, awayMessages.count, statusMenu.statusTitle)
            return
        }
        if live { noteActivity("partner \(m.kind.rawValue)") }
        // A poke is only meaningful live; backlog pokes replayed after a restart are skipped.
        if m.kind == .poke, nowMs() - m.ts >= Self.stalePokeMs {
            markRead(m, from: pair)
            return
        }
        // v0.10: the partner's receipt (「TA 喝啦」) is a small bubble on the home pet — no visitor runs over.
        // v0.14.4: it may be 马上 / 等会儿 / 终于做到了 (`RemindReply`). Our pet still out at TA's desk: it carries the
        // answer home as the return toast instead of 「送到啦」.
        if Visits.isRemindAck(m), let reply = RemindReply.decode(m) {
            if !live, nowMs() - m.ts >= Self.stalePokeMs {   // a replayed old reply (after a restart) isn't news
                markRead(m, from: pair)
                return
            }
            if visits.homeState != .home {
                visits.homeToastOverride = reply.line
                markRead(m, from: pair)
                NSLog("[lulu] remind reply: carried home on the return toast: %@", reply.line)
                return
            }
            showRemindAck(m, reply: reply, from: pair, live: live)
            return
        }
        // When the user is actively chatting in the「记录」tab, incoming text/sticker updates live in the chat pane
        // without popping a duplicate desktop bubble. Only when they can actually see it: the panel is the key window
        // and there was keyboard / mouse input in the last minute. Otherwise (panel pinned behind other apps, user
        // away) the message takes the normal bubble path and stays unread until acknowledged.
        // Multi-pair: only the pair whose 记录 is being viewed (another pair's message takes the normal path).
        if live, let pair, let compose, compose.isShowingHistoryChat, compose.isKeyWindow,
           HistorySwitcher.liveRead(incoming: pair, viewed: compose.viewedHistoryPair),
           PersonalToolsController.idleSeconds() < Self.liveChatActiveSeconds,
           (m.kind == .text || m.kind == .sticker) {
            pairs.markRead(m, pair: pair)
            sound.play(.bubble)
            return
        }
        // v0.6: our pet may be out delivering (no host to visit) — or both set off at once.
        let action = visits.incomingAction(for: m, fromTripTarget: tripPair == nil || pair == tripPair)
        switch action {
        case .queueForCard:
            tripMessages.append((m, pair))
            NSLog("[lulu] trip: queued %@ for the \"在TA那边的时候\" card (%ld waiting)", m.kind.rawValue, tripMessages.count)
            return
        case .collision, .showVisitor, .holdUntilHome:
            break
        }
        if m.kind == .poke { markRead(m, from: pair) }
        let (item, label) = bubbleItem(for: m, from: pair)
        let event = visitEvent(for: m, bubble: item, label: label, live: live, from: pair)
        if action == .collision {
            visits.collide(with: m, event: event)   // both pets set off at once: the collision dance
        } else {
            visits.partner(event)
        }
    }

    /// Marks `m` read in the pair it came from (nothing for a local / demo item).
    private func markRead(_ m: Message, from pair: String?) {
        if let pair { pairs.markRead(m, pair: pair) }
    }

    /// My seat in `pair` (nil = the current pair).
    private func myRole(in pair: String?) -> Role? {
        pair.map { pairs.runtime($0)?.entry.config.role } ?? role
    }

    /// Who said it: the pair's name (its alias, else the partner's character, as in the 和谁玩 menu), else the current
    /// partner's character. With one unaliased pair both are the same.
    private func senderName(for m: Message, from pair: String?) -> String {
        if let pair, pairs.runtime(pair) != nil { return pairs.displayName(pair) }
        return partnerCharacter(for: m).displayName
    }

    /// Multi-pair: the visitor of `pair` (nil = the current pair): its partner's character and what may be shown with it.
    private func sender(for pair: String?) -> VisitController.Sender? {
        guard let rt = pair.map({ pairs.runtime($0) }) ?? pairs.current else { return nil }
        let cfg = rt.entry.config
        let identity = rt.channel.partnerIdentity
        return .init(pairId: rt.id, character: identity.character,
                     policy: ContentPolicy(myMode: cfg.effectiveMode, partnerMode: identity.mode,
                                           me: cfg.myCharacter, partner: identity.character))
    }

    // MARK: v0.10 remind water / stand

    /// 「喝了 ✓ / 好的 ✓」 (comply) or 「等会儿」: the answer goes back as a receipt (`ackOf`, no trip), and the
    /// tools controller hears about it (it owns the local reminder state).
    private func answerRemind(_ m: Message, kind: ReminderKind, comply: Bool, pair: String?) {
        NSLog("[lulu] remind %@: %@", kind.rawValue, comply ? "complied" : "snoozed (等会儿)")
        // v0.14.4: both answers go back (`RemindReply`): 马上 = the v0.10 receipt + `answer`, 等会儿 = "water.later".
        // Multi-pair: to the pair the reminder came from.
        if let role = myRole(in: pair) {
            transmit(RemindReply(kind: kind, answer: comply ? .now : .later).message(from: role, ackOf: m.id), to: pair)
        }
        if comply {
            NotificationCenter.default.post(name: PersonalToolsNotification.didComply, object: nil, userInfo: ["kind": kind.rawValue])
        } else {
            var info: [String: Any] = ["kind": kind.rawValue, "ackOf": m.id]
            if let pair { info["pair"] = pair }   // the late 「终于做到了」 goes back to this pair (never another)
            NotificationCenter.default.post(name: PersonalToolsNotification.didSnooze, object: nil, userInfo: info)
        }
    }

    /// The partner's receipt: a small bubble on the home pet (「TA 喝啦 💧」), nothing runs, bubble sound.
    private func showRemindAck(_ m: Message, reply: RemindReply, from pair: String?, live: Bool) {
        if live { noteActivity("partner remind reply") }
        NSLog("[lulu] remind reply: %@", reply.line)
        bubble.enqueueAtHome(BubbleItem(header: senderName(for: m, from: pair), content: .text(reply.line),
                                  message: pair == nil ? nil : m, pair: pair, autoHide: 4))
        petMoved()
    }

    /// Our focus round is over (or no longer holds): show what the partner left meanwhile. Called when something
    /// happens that could follow the end of a round (a message arrives, a bubble is read, the pet is clicked,
    /// the pomodoro's end) — no timer of its own.
    func releaseFocusHold(reason: String) {
        // prelaunch-B3: any queued batch (also hidden / 勿扰 ones that ended mid-focus) is released once the focus hold ends.
        guard !awayMessages.isEmpty, !holdingForFocus, !hide.isHidden, !dndOn else { return }
        NSLog("[lulu] focus hold released (%@): %ld message(s) waiting", reason, awayMessages.count)
        DispatchQueue.main.async { [weak self] in self?.playAwayMoment() }
    }

    /// The bubble a partner message from `pair` shows (nil for a poke), and the sticker's label.
    private func bubbleItem(for m: Message, from pair: String?) -> (BubbleItem?, String?) {
        let name = senderName(for: m, from: pair)
        let header = L("{name}说：", ["name": name])
        let source = pair == nil ? nil : m
        // 「TA 回复说：」 and the quoted line, for a reply in words or with a sticker.
        var replyHeader = header
        var quote: String?
        if m.kind == .text || m.kind == .sticker, let replyId = m.replyTo {
            replyHeader = L("{name}回复说：", ["name": name])
            quote = m.replyPreview.map(QuickReply.shownQuote)
            let sourceHistory = pair.flatMap { pairs.runtime($0)?.history } ?? history   // the pair the reply came from
            if quote == nil, let orig = sourceHistory.page(limit: 200).messages.first(where: { $0.id == replyId }) {
                quote = orig.text ?? orig.stickerId.flatMap { stickers.label(for: $0) }.map { L($0) }
            }
            NSLog("[lulu] reply bubble: %@ (quote: %@)", replyHeader, quote ?? "-")
        }
        switch m.kind {
        case .poke:
            return (nil, nil)
        case .text:
            // v0.15.5: a 叫 TA 升级 ping from a newer version of TA gets 「一键更新」 (nothing otherwise).
            if pair != nil, UpgradePing.shouldShowUpdateButton(message: m, mine: AppVersionSource.current) {
                NSLog("[lulu] upgrade ping received: partner on v%@, mine v%@ — 一键更新 button", m.upgradeTo ?? "?", AppVersionSource.current ?? "?")
                return (BubbleItem(header: header, content: .text(UpgradePing.shown(m)), message: source, pair: pair,
                                   buttons: [BubbleButton(title: L("一键更新"), action: { [weak self] in self?.updater.updateTapped() }),
                                             BubbleButton(title: L("知道啦"), action: {})]), nil)
            }
            return (BubbleItem(header: replyHeader, content: .text(UpgradePing.shown(m)), message: source, pair: pair, replyQuote: quote), nil)
        case .sticker:
            let label = m.stickerId.flatMap(stickers.label(for:))   // stays Chinese: it picks the couple clip
            let shown = label.map { L($0) }
            let content: BubbleItem.Content
            if let id = m.stickerId, let url = stickers.url(for: id), FileManager.default.fileExists(atPath: url.path) {
                content = .sticker(url, caption: shown.map { $0.hasSuffix("～") || $0.hasSuffix("!") || $0.hasSuffix("！") ? $0 : $0 + "～" })
            } else {
                content = .text(L("［表情：{stickerId}］", ["stickerId": shown ?? m.stickerFallbackLabel.map { L($0) } ?? m.stickerId ?? "?"]))
            }
            return (BubbleItem(header: replyHeader, content: content, message: source, pair: pair, replyQuote: quote), label)
        case .visit:
            return (BubbleItem(header: header, content: .text(Visits.visitGreeting), message: source, pair: pair, autoHide: Visits.dwell(for: .visit)), nil)
        case .remind:
            // v0.10: 「叫你喝水 / 起来动动」 with 喝了 ✓ / 等会儿. (An unknown `remind` value or a local preview falls through.)
            guard let kind = m.remind, m.ackOf == nil else {
                if pair == nil || m.ackOf != nil { return (nil, nil) }
                return (BubbleItem(header: header, content: .text(Message.unknownKindPlaceholder), message: source, pair: pair), nil)
            }
            guard pair != nil else { return (nil, nil) }
            let rb = Visits.remindBubble(kind: kind, sender: name)
            return (BubbleItem(header: rb.header, content: .text(rb.line), message: source, pair: pair,
                               buttons: [BubbleButton(title: rb.comply, action: { [weak self] in self?.answerRemind(m, kind: kind, comply: true, pair: pair) }),
                                         BubbleButton(title: rb.snooze, action: { [weak self] in self?.answerRemind(m, kind: kind, comply: false, pair: pair) })]), nil)
        case .unknown:
            // Sent by a newer version: kept in history, shown as a hint to upgrade.
            return (BubbleItem(header: header, content: .text(Message.unknownKindPlaceholder), message: source, pair: pair), nil)
        }
    }

    /// The meeting for message `m` (reactions.json pools, keyword pools, sounds, the sender's outfit).
    private func visitEvent(for m: Message, bubble item: BubbleItem?, label: String?, live: Bool, local: Bool = false,
                            from pair: String?) -> VisitController.Event {
        var reaction = reactions.reaction(kind: m.kind, stickerId: m.kind == .remind ? m.remind.map(Visits.remindReactionKey) : m.stickerId)
        if m.kind == .text, let pool = Visits.keywordCouples(text: m.text) {
            reaction = Reaction(couples: pool, visitors: reaction?.visitor ?? [:], sounds: reaction?.sounds ?? [])
        }
        if let forced = options.forceCouple {
            var r = reaction ?? Reaction(couples: [])
            r.couples = [forced]
            reaction = r
        }
        // Meeting sound (VisitController, `SoundEvent.meetingKeys`): reactions.json "sound", else the couple
        // clip's own bound sound (couples.json "sound"), else the built-in sticker sound (angry / cry / happy),
        // else the clip's category sound.
        let stickerSound = [SoundEvent.forSticker(m.stickerId)?.rawValue].compactMap { $0 }
        let sourceChannel = pair.map { pairs.runtime($0)?.channel } ?? channel
        return .init(kind: m.kind, bubble: item, move: Visits.coupleMove(for: m.kind, text: m.text, label: label), live: live,
                     reaction: reaction, sounds: reaction?.sounds ?? [], fallbackSounds: stickerSound,
                     outfit: local ? nil : (m.outfit ?? sourceChannel?.partnerPresence?.outfit), local: local,   // v0.14.2: no outfit on the message → what TA wears now
                     seed: m.ts, intimate: m.kind == .sticker && m.stickerId.flatMap { id in stickers.stickers.first { $0.id == id } }?.intimate == true,
                     sender: local ? nil : sender(for: pair))
    }

    /// No visitor sprites: the v0.1 behaviour, on the home pet.
    private func showOnHomePet(_ e: VisitController.Event) {
        guard let pet else { return }
        pet.playOnce(e.kind == .sticker || e.kind == .visit ? .happy : .react)
        if e.kind == .poke || e.kind == .visit { pet.showHearts() }
        sound.playFirstAvailable(e.kind == .poke ? [SoundEvent.poke.rawValue] : e.sounds + e.fallbackSounds + [SoundEvent.happy.rawValue],
                                 allowIntimate: (e.sender?.policy ?? visits.policy).allowsIntimateAutomatically)
        if let b = e.bubble { bubble.enqueue(b) }
        petMoved()
    }

    private func partnerOnlineChanged(_ online: Bool) {
        NSLog("[lulu] partner %@", online ? "online" : "offline")
        let previous = partnerOnline
        partnerOnline = online
        statusMenu.setPartnerNeverSeen(channel?.partnerNeverSeen ?? false)
        statusMenu.setPartnerOnline(online)
        evaluateUpgradeNudge()
        refreshComposeWeatherCard()   // v0.15.1
        guard previous != online else { return }
        // v0.3: the home pet stays awake whatever the partner's presence (status menu only).
        if online, let pet, !pet.isDozing, !pet.isBusy { pet.playOnce(.happy) }
    }

    // MARK: Outgoing

    /// Queues `message` for `pair` (nil = the current pair; the channel retries until delivered); returns the message as
    /// it went out (its timestamp).
    @discardableResult
    private func transmit(_ message: Message, to pair: String? = nil) -> Message? {
        let target = pair.map { pairs.runtime($0) } ?? pairs.current
        var message = message
        message.character = message.character ?? target?.entry.config.myCharacter   // v0.11: which character I draw (partner's visitor)
        message.outfit = message.outfit ?? outfit   // v0.5: the partner's visitor wears what our pet wears
        guard let m = target?.channel.send(message) else { return nil }
        NSLog("[lulu] sent %@: %@ (ts %lld, trip %@, outfit %@)", m.kind.rawValue, m.text.map { "\($0.count) chars" } ?? m.stickerId ?? m.remindRaw.map { "\($0)\(m.ackOf == nil ? "" : " (receipt)")" } ?? "", m.ts, m.trip ?? "-", m.outfit ?? "-")
        return m
    }

    /// v0.6: every send (❤️ / text / sticker / 去找TA) is a delivery visit — the home pet runs off with it, or
    /// bounces off the edge (partner offline), or meets the partner's pet right here (it is visiting us), or,
    /// already out, just stays longer (VisitController / LuluCore `PetLocation`).
    /// Multi-pair: to `pair` (nil = the current pair); a pair that is gone (removed meanwhile) gets nothing — the send
    /// is dropped, never redirected to the current pair.
    /// `then`: messages that follow `message` in this order (a reply's sticker after its words).
    private func send(_ message: Message, to pair: String? = nil, then: [Message] = []) {
        guard pet != nil, !isSolo else { return }   // v0.11: solo has nobody to send to
        guard let target = pair.map({ pairs.runtime($0) }) ?? pairs.current else { return }
        noteActivity("send")
        if message.kind == .poke, let pet {
            pet.showHearts()
            sound.play(.poke)
        }
        if hide.isHidden {
            // No pet on screen to run: just send it.
            for var m in [message] + then {
                m.trip = Message.tripLocal
                transmit(m, to: target.id)
            }
            return
        }
        // Multi-pair: a visitor from another pair sits on the desk, so our pet cannot run off to this one: just send it.
        if RecipientPicker.sendsDirect(target: target.id, current: pairs.current?.id,
                                       visitorHere: visits.visitorState != .absent, visitorPair: visits.visitorPair) {
            for var m in [message] + then {
                m.trip = Message.tripLocal
                transmit(m, to: target.id)
            }
            let connected = options.demoGoOnline != nil || connection == .connected
            if connected { pet?.showToast(message.replyTo != nil ? L("已回复 ✓") : L("已发送 ✓")) } else { showNotConnectedNotice() }   // as .localMeeting
            NSLog("[lulu] send: direct to pair %d (a visitor from another pair is here)", pairs.all.firstIndex { $0.id == target.id } ?? -1)
            return
        }
        let connected = options.demoGoOnline != nil || connection == .connected
        // Check presence fresh right before the trip, so a partner who just quit is seen as away.
        if connected, options.demoGoOnline == nil, !usingDummyConfig {
            let ch = target.channel
            Task { @MainActor [weak self] in
                let fresh = await ch.refreshPartnerPresence()
                guard let self, self.pairs.runtime(target.id)?.channel === ch else { return }   // prelaunch-A: the channel was replaced meanwhile
                for m in [message] + then {
                    self.dispatchSend(m, connected: connected, reachable: fresh ?? (self.partnerOnline(of: target) == true), target: target,
                                      reply: message.replyTo != nil)
                }
            }
            return
        }
        for m in [message] + then {
            dispatchSend(m, connected: connected, reachable: connected && partnerOnline(of: target) == true, target: target,
                         reply: message.replyTo != nil)
        }
    }

    /// Whether `rt`'s partner is online (the current pair: as the app last heard, `partnerOnlineChanged`).
    private func partnerOnline(of rt: PairsController.PairRuntime) -> Bool? {
        rt.id == pairs.current?.id ? partnerOnline : rt.channel.partnerOnline
    }

    private func dispatchSend(_ message: Message, connected: Bool, reachable: Bool, target: PairsController.PairRuntime, reply: Bool) {
        let isCurrent = target.id == pairs.current?.id
        // v0.8: a partner in 勿扰 still gets everything (stored for them); our pet runs out and comes back.
        var partnerDND: DNDStatus?
        if let m = options.demoPartnerDND {
            partnerDND = DNDStatus(mood: m.rawValue, untilMs: 0)
        } else if connected, options.demoGoOnline == nil, !usingDummyConfig, case .dnd(let d) = target.channel.partnerReach(connected: true) {
            partnerDND = d
        }
        // v0.10: a partner who is in a pomodoro focus round is held like 勿扰 — everything is sent and waits for them.
        var partnerFocusing: Bool
        if let minutes = options.demoPartnerFocus {
            partnerFocusing = minutes > 0
        } else {
            partnerFocusing = connected && !usingDummyConfig
                && Visits.partnerFocusHolds(target.channel.partnerFocus, partnerOnline: partnerOnline(of: target) == true, nowMs: nowMs())
        }
        partnerFocusing = partnerFocusing && partnerDND == nil
        let reachable = reachable && partnerDND == nil && !partnerFocusing
        visits.partnerDND = partnerDND
        visits.partnerFocusHold = partnerFocusing
        visits.partnerNotPaired = target.channel.partnerNeverSeen
        if isCurrent { statusMenu.setPartnerNeverSeen(target.channel.partnerNeverSeen) }
        let (_, label) = bubbleItem(for: message, from: target.id)
        let local = visitEvent(for: message, bubble: nil, label: label, live: true, local: true, from: target.id)
        var sent: Message?
        let action = visits.dispatchSend(kind: message.kind, reachable: reachable, partnerDND: partnerDND != nil || partnerFocusing, local: local) { [weak self] trip in
            guard let self else { return nil }
            var m = message
            m.trip = trip
            if trip == Message.tripDeliver { self.tripPair = target.id }   // our pet sets off to this pair
            if self.usingDummyConfig, m.kind == .visit {
                NSLog("[lulu] visit: (demo database) visit message not sent")
                return nil
            }
            sent = self.transmit(m, to: target.id)
            return sent
        }
        switch action {
        case .localMeeting:
            if connected { pet?.showToast(reply ? L("已回复 ✓") : L("已发送 ✓")) } else { showNotConnectedNotice() }
        case .deliver, .extendAway, .bounce, .coolingDown, .sendOnly:
            // The trip itself tells how it went ("送到啦 ❤️" / "TA 不在…" when the pet is back).
            if sent != nil, !connected, !usingDummyConfig { showNotConnectedNotice() }
        }
    }

    /// The 记录 chat bar's last send, per pair (the 30 s rapid rule).
    private var lastChatSendAt: [String: Date] = [:]

    /// Reply from a received bubble (words, a sticker, or both), to the pair the bubble came from: never a picker, never
    /// a pair switch (another pair than the current one: sent directly, no trip).
    private func sendBubbleReply(_ text: String, sticker: String? = nil, to item: BubbleItem) {
        guard !isSolo, let orig = item.message else { return }
        guard let role = myRole(in: item.pair) else { pet?.showToast(QuickReply.pairGone); return }
        let rawPreview: String?
        switch orig.kind {
        case .text:
            rawPreview = orig.text
        case .sticker:
            let lbl = orig.stickerId.flatMap(stickers.label(for:)) ?? orig.stickerFallbackLabel ?? orig.stickerId
            rawPreview = lbl.map { "［\($0)］" }
        case .remind:
            rawPreview = QuickReply.remindQuote(orig.remind)
        default:
            rawPreview = nil
        }
        let preview = QuickReply.preview(rawPreview)
        let replies = QuickReply.messages(text: text, stickerId: sticker, stickerLabel: sticker.flatMap(stickers.label(for:)),
                                          to: orig.id, preview: preview, from: role)
        guard let first = replies.first else { return }
        NSLog("[lulu] bubble reply: to %@ (quote: %@)%@", orig.id, preview ?? "-", sticker.map { ", sticker \($0)" } ?? "")
        if let pair = item.pair, pair != pairs.current?.id {
            var sent = false
            for var m in replies {
                m.trip = Message.tripLocal
                if transmit(m, to: pair) != nil { sent = true }
            }
            if sent { pet?.showToast(L("已回复 ✓")) }
            return
        }
        send(first, then: Array(replies.dropFirst()))
    }

    /// 「表情」 in the bubble's reply row: the compose panel's sticker grid alone, for the person being answered.
    private var replyStickers: ComposeWindow?

    private func openReplyStickers(for item: BubbleItem) {
        guard let pet, let message = item.message, !isSolo else { return }
        guard myRole(in: item.pair) != nil else { pet.showToast(QuickReply.pairGone); return }
        noteActivity("reply stickers")
        replyStickers?.dismiss()
        let c = ComposeWindow(partnerName: senderName(for: message, from: item.pair), stickers: stickers,
                              policy: sender(for: item.pair)?.policy ?? contentPolicy, stickerPrefs: stickerPrefs, replying: true)
        c.onSendSticker = { [weak self] id in self?.bubble.sendStickerReply(id, to: item) }
        c.onUserClose = { [weak self] in self?.bubble.refocusReply() }
        replyStickers = c
        var anchor = pet.spriteScreenRect.union(visits.bubbleAnchor ?? pet.spriteScreenRect)
        if bubble.isVisible { anchor = anchor.union(NSRect(x: bubble.frame.minX, y: anchor.minY, width: bubble.frame.width, height: 1)) }
        c.present(beside: anchor)
    }

    /// Sends from the live chat bar in the「记录」tab to `pair`, the pair being viewed (never a picker). A pair that is
    /// gone gets nothing: the send is dropped, never redirected. Rapid back-to-back messages to the same pair (within
    /// 30 s) go out directly (`tripLocal`) so the pet doesn't spam-run across the screen on every line.
    private func sendFromChat(_ make: (Role) -> Message, to pair: String?) {
        guard !isSolo else { return }
        guard let target = HistorySwitcher.chatTarget(viewed: pair, ids: pairs.all.map(\.id)), let seat = myRole(in: target) else {
            NSLog("[lulu] chat: the viewed pair is gone, nothing sent")
            return
        }
        let message = make(seat)
        let now = Date()
        let rapid = lastChatSendAt[target].map { now.timeIntervalSince($0) < 30 } ?? false
        lastChatSendAt[target] = now
        if rapid {
            noteActivity("chat send")
            var m = message
            m.trip = Message.tripLocal
            transmit(m, to: target)
            if message.kind == .poke {
                pet?.showHearts()
                sound.play(.poke)
            } else {
                pet?.playOnce(.happy)
            }
            return
        }
        send(message, to: target)
    }

    /// Single click on a pet: a cute local reaction only. Nothing is sent (too easy to trigger by accident);
    /// hearts go out via the compose panel's「❤️ 发送爱心」.
    private var lastClickClip: String?
    private var clickRNG = SystemRandomNumberGenerator()

    private func petClicked(_ w: PetWindow) {
        guard !w.isBusy else { return }
        // v0.9: now and then a funny extra clip (reactions.json "click" pool) instead of the plain react clip.
        let who: Role? = w === pet ? petCharacter : Role(rawValue: visits.visitorCharacter.rawValue)   // v0.11: characters, not seats
        let funny = who.map { reactions.clickClips(for: $0).filter(w.hasNamed) } ?? []
        if Double.random(in: 0..<1) < ReactionTable.clickChance,
           let name = PoolPick.pick(funny, last: lastClickClip, using: &clickRNG), w.playNamed(name) {
            lastClickClip = name
            NSLog("[lulu] click: local reaction (nothing sent), funny clip %@", name)
        } else {
            NSLog("[lulu] click: local reaction (nothing sent)")
            w.playOnce(.react)
        }
        w.showHearts()
        sound.play(.click)
    }

    /// 「❤️ 发送爱心」: sends a poke (wire kind "poke", unchanged). `explicit` (the button, hooks): with 2+ pairs the
    /// picker asks who; automatic callers (demo, `--autotest`) pass false and send to the current pair.
    private func sendHeart(explicit: Bool = true) {
        guard explicit else {
            guard let role, !isSolo else { return }
            send(.poke(from: role))
            return
        }
        sendExplicit(.heart) { .poke(from: $0) }
    }

    /// 传话 text: Esc in the picker reopens compose with the text still in the field.
    private func composeSendText(_ text: String) {
        sendExplicit(.text, draft: text) { .text(text, from: $0) }
    }

    private func composeSendSticker(_ id: String) {
        let label = stickers.label(for: id)
        sendExplicit(.sticker(id)) { .sticker(id, from: $0, label: label) }
    }

    /// 「💧 叫 TA 喝水」/「🧍 叫 TA 起来动动」.
    private func sendRemind(_ kind: ReminderKind) {
        sendExplicit(.remind(kind)) { .remind(kind, from: $0) }
    }

    // MARK: Multi-pair phase 2: the recipient picker (rules in LuluCore RecipientPicker)

    private var picker: RecipientPickerWindow?

    /// One per pair, in list order: the partner's pet in its current outfit (published presence, else the last
    /// message's, else the character's preferred one), online, and whether the pair is a couple (the row's tag).
    private func recipientCandidates() -> [RecipientCandidate] {
        pairs.all.map { rt in
            let character = rt.channel.partnerIdentity.character
            let theirs = Role(rawValue: character.rawValue)!
            let outfit = ThinkOutfit.pick(published: rt.channel.partnerPresence?.outfit, lastMessage: rt.lastPartnerOutfit,
                                          available: sprites.outfits(for: theirs), preferred: sprites.preferredOutfit(for: theirs))
            return RecipientCandidate(id: rt.id, name: pairs.displayName(rt.id), character: character, outfit: outfit,
                                      online: rt.channel.partnerOnline, couple: sender(for: rt.id)?.policy.mode == .couple)
        }
    }

    /// Asks who gets `item`: `then` runs once, with the picked pair's id or nil (cancelled), and the 传话 `draft`
    /// unless a compose opened meanwhile took it over (`openCompose`).
    private func pickRecipient(_ item: SendItem, draft: String?, then: @escaping (_ id: String?, _ draft: String?) -> Void) {
        // An older picker still open: cancelled. Its 传话 text moves to this one (Esc here gives it back to compose), so
        // no deferred compose reopen fires and closes this picker.
        let inherited = picker?.draft
        picker?.draft = nil
        picker?.model.cancel()
        let cur = pairs.current?.id
        let rows = RecipientPicker.rows(recipientCandidates(), current: cur, item: item)
        let preselected = rows.firstIndex { $0.id == RecipientPicker.initialSelection(rows) } ?? -1
        NSLog("[lulu] picker: %@, %ld rows, preselected %ld", item.logName, rows.count, preselected)
        var window: RecipientPickerWindow?
        let finish: (String?) -> Void = { [weak self] id in
            if let self, let w = window, self.picker === w { self.picker = nil }
            let draft = window?.draft
            window?.close()
            window = nil
            then(id, draft)
        }
        let model = RecipientPickerModel(title: RecipientPicker.title(for: item), rows: rows, thumbs: outfitThumbs,
                                         onPick: { finish($0) }, onCancel: { finish(nil) })
        let w = RecipientPickerWindow(model: model, item: item)
        w.draft = draft ?? inherited
        window = w
        picker = w
        // Async: the compose panel that asked finishes closing first.
        DispatchQueue.main.async { [weak self] in
            guard let self, !model.finished else { return }
            let center = NSScreen.main.map { NSRect(x: $0.frame.midX, y: $0.frame.midY, width: 1, height: 1) } ?? .zero
            w.present(beside: self.pet?.spriteScreenRect ?? center)
        }
    }

    /// An explicit send (compose, menu): with two pairs or more the picker asks who gets it; with one, exactly
    /// today's send to the current pair. `draft` (传话 text): a cancelled picker reopens compose with it.
    private func sendExplicit(_ item: SendItem, draft: String? = nil, make: @escaping (Role) -> Message) {
        guard !isSolo else { return }
        guard RecipientPicker.needsPicker(pairCount: pairs.all.count) else {
            guard let role else { return }
            send(make(role))
            return
        }
        pickRecipient(item, draft: draft) { [weak self] id, draft in
            guard let self else { return }
            guard let id else {
                NSLog("[lulu] picker: cancelled")
                // Next turn: a cancel can come from inside another window's focus change (resignKey), which must
                // finish before compose opens and takes the focus.
                if let draft { DispatchQueue.main.async { [weak self] in self?.openCompose(draft: draft) } }
                return
            }
            guard self.pairs.runtime(id) != nil, let role = self.myRole(in: id) else {
                NSLog("[lulu] picker: the picked pair is gone, nothing sent")
                return
            }
            self.send(make(role), to: id)
        }
    }

    /// "去找TA 🏃" (compose panel / menu): a `visit` message, delivered like everything else (10 s cooldown).
    /// `explicit` (compose, menu, hooks): with 2+ pairs the picker asks whom to visit; automatic callers (demo,
    /// `--autovisit`, `--auto-send visit`) pass false and visit the current pair.
    private func goVisit(explicit: Bool = true) {
        guard let role, !isSolo else { return }
        if hide.isHidden {
            showPetAgain(reason: "go visit")
            return   // the pet first has to be back on screen; "去找TA" again from there
        }
        compose?.closeAfterAction()   // stays open while it holds unsaved 设置 edits
        guard explicit else {
            send(.visit(from: role))
            return
        }
        sendExplicit(.visit) { .visit(from: $0) }
    }

    private lazy var pendingAutoSendTs = options.autoSendTs

    /// `--auto-send`: the same path as the buttons.
    private func autoSendNow(_ kind: Message.Kind, arg: String?) {
        guard let role else { return }
        var m: Message
        switch kind {
        case .text: m = .text(arg ?? "自动测试 你好", from: role)  // i18n-ignore: test / demo sample text
        case .sticker: m = .sticker(arg ?? "hug", from: role)
        case .remind: m = .remind(arg.flatMap(ReminderKind.init(rawValue:)) ?? .water, from: role)
        default: m = Message(from: role, kind: kind, ts: nowMs())
        }
        if let ts = pendingAutoSendTs {
            m.ts = ts
            pendingAutoSendTs = nil
        }
        if kind == .visit { goVisit(explicit: false) } else { send(m) }
    }

    /// v0.11 一个人: double-click opens just the sticker grid; tapping one makes the own pet act it out (nothing is sent).
    /// `tab` / `settingsPage`: as `openCompose`.
    private func openSoloCompose(tab: ComposeWindow.Tab = .compose, settingsPage: SettingsPage? = nil) {
        guard let role, let pet else { return }
        noteActivity("compose")
        let kept = compose?.detachSettings()   // the open panel's 设置 (and an unsaved draft) moves to the new one
        compose?.dismiss()
        notice.dismiss()
        DispatchQueue.main.async { [weak self] in self?.refreshWeather(force: false) }   // v0.12: after the panel is up (it is a reason to refresh)
        let c = ComposeWindow(partnerName: myName, stickers: stickers, tab: tab, policy: contentPolicy, solo: true, tools: tools.panel,
                              weather: composeWeatherCard(), stickerPrefs: stickerPrefs)
        c.onOpenSettings = { [weak self] in self?.openSettings() }
        c.onOpenToolsSettings = { [weak self] in self?.tools.onOpenSettings?() }
        c.onOpenStickerSettings = { [weak self] in self?.openStickerSettings() }
        c.onSendSticker = { [weak self] id in self?.playSoloSticker(id, seat: role) }
        hostSettings(in: c, kept: kept, tab: tab, settingsPage: settingsPage)
        c.present(beside: pet.spriteScreenRect)
    }

    /// The sticker plays on the own pet through the same reaction path as a received one (pet clip, sound, the
    /// sticker bubble), but nothing is transmitted, recorded or marked read.
    private func playSoloSticker(_ id: String, seat: Role) {
        guard !hide.isHidden else { return }
        let m = Message.sticker(id, from: seat)
        let label = stickers.label(for: id)
        let (item, _) = bubbleItem(for: m, from: nil)
        var shown = item
        shown?.header = myName
        shown?.autoHide = 4
        let e = visitEvent(for: m, bubble: shown, label: label, live: true, local: true, from: nil)
        NSLog("[lulu] solo sticker: %@ on the own pet (nothing sent)", id)
        showOnHomePet(e)
    }

    /// `draft`: the text the 传话 field starts with (a text send whose picker was cancelled). `historyPair`: the pair
    /// whose 记录 is shown (nil or gone = the current pair; another pair is only read, the current pair stays). `tab` 设置 opens on
    /// `settingsPage` (nil = the page of the Settings it keeps, else 通用). Every rebuild (⌃⌥M, double-click, Dock, the
    /// picker's Esc, a pair switch) keeps the open panel's 设置 session: an unsaved draft is never dropped.
    private func openCompose(tab: ComposeWindow.Tab = .compose, draft: String = "", historyPair: String? = nil, settingsPage: SettingsPage? = nil) {
        if isSolo { openSoloCompose(tab: tab, settingsPage: settingsPage); return }
        guard let role, let pet else { return }
        var draft = draft
        if let p = picker {   // ⌃⌥M / double-click / Dock while a picker asks: it is cancelled, its 传话 text moves here
            draft = RecipientPicker.composeDraft(requested: draft, pickerDraft: p.draft)
            p.draft = nil
            p.model.cancel()
        }
        noteActivity("compose")
        let kept = compose?.detachSettings()   // the open panel's 设置 (and an unsaved draft) moves to the new one
        compose?.dismiss()
        notice.dismiss()
        DispatchQueue.main.async { [weak self] in self?.refreshWeather(force: false) }   // v0.12: after the panel is up (it is a reason to refresh); cached shown at once
        var partnerFocusNote: String?
        if let f = channel?.partnerFocus, Visits.partnerFocusHolds(f, partnerOnline: partnerOnline == true, nowMs: nowMs()) {
            partnerFocusNote = Visits.partnerFocusLine(name: partnerName, focus: f, nowMs: nowMs())
        } else if let minutes = options.demoPartnerFocus, minutes > 0 {
            partnerFocusNote = Visits.partnerFocusLine(name: partnerName, focus: FocusStatus(until: nowMs() + Int64(minutes * 60_000)), nowMs: nowMs())
        }
        let c = ComposeWindow(partnerName: partnerName, stickers: stickers, partnerFocusNote: partnerFocusNote,
                              statusNote: composeStatusNote,
                              partnerApp: partnerOnline == true ? channel?.partnerPresence?.app.flatMap { AppVersion($0)?.description } : nil,
                              historyRows: pairs.menuRows,
                              historyPair: HistorySwitcher.initial(requested: historyPair, current: pairs.current?.id, ids: pairs.all.map(\.id)),
                              historyFor: { [weak self] pair in self?.historySource(for: pair) }, tab: tab,
                              policy: contentPolicy, tools: tools.panel, weather: composeWeatherCard(), stickerPrefs: stickerPrefs,
                              draft: draft)
        c.onOpenSettings = { [weak self] in self?.openSettings() }
        c.onOpenToolsSettings = { [weak self] in self?.tools.onOpenSettings?() }
        c.onOpenStickerSettings = { [weak self] in self?.openStickerSettings() }
        c.onHistorySeen = { [weak self, weak c] in
            guard let self, let c else { return }
            self.readViewedHistory()   // looking at a pair's 记录 reads it (any pair)
            guard c.viewedHistoryPair == self.pairs.current?.id else { return }   // the away card is only on the current pair's 记录
            if self.unseenAway != nil { NSLog("[lulu] history tab: \"你不在的时候\" batch seen") }
            self.unseenAway = nil
        }
        c.onHistoryViewChanged = { [weak self] pair in self?.logHistoryView(pair) }
        c.onSendText = { [weak self] text in self?.composeSendText(text) }
        c.onSendSticker = { [weak self] id in self?.composeSendSticker(id) }
        c.onSendChatText = { [weak self] text, pair in self?.sendFromChat({ .text(text, from: $0) }, to: pair) }
        c.onSendChatSticker = { [weak self] id, pair in
            let label = self?.stickers.label(for: id)
            self?.sendFromChat({ .sticker(id, from: $0, label: label) }, to: pair)
        }
        c.onSendChatHeart = { [weak self] pair in self?.sendFromChat({ .poke(from: $0) }, to: pair) }
        c.onGoVisit = { [weak self] in self?.goVisit() }
        c.onPeek = { [weak self] in self?.peekAtPartner() }   // v0.14.3
        c.onSendHeart = { [weak self] in self?.sendHeart() }
        c.onSendRemind = { [weak self] kind in self?.sendRemind(kind) }
        hostSettings(in: c, kept: kept, tab: tab, settingsPage: settingsPage)
        // Keep clear of an open bubble so the message being answered stays readable.
        var anchor = pet.spriteScreenRect
        if bubble.isVisible { anchor = anchor.union(NSRect(x: bubble.frame.minX, y: anchor.minY, width: bubble.frame.width, height: 1)) }
        c.present(beside: anchor)
        if c.currentTab == .history { logHistoryView(c.viewedHistoryPair) }
    }

    /// The 「记录」 tab's records of `pair` (nil = the current pair's; nil result = the pair is gone). The away card is
    /// only on the current pair's.
    private func historySource(for pair: String?) -> ComposeWindow.HistorySource? {
        let rt = pair.map { pairs.runtime($0) } ?? pairs.current
        if pair != nil, rt == nil { return nil }
        guard let me = rt.map({ $0.entry.config.role }) ?? role else { return nil }
        let isCurrent = rt == nil || rt?.id == pairs.current?.id
        return .init(store: rt?.history ?? history, me: me, away: isCurrent ? unseenAway : nil, dndSpans: store.dndLog,
                     awayTitle: unseenAwayTitle, awaySincerity: unseenAwayTitle.hasPrefix("🔕"),
                     unsent: { [weak self] in self?.unsentIds(for: pair) ?? [] },
                     helper: { [weak self] in self?.unsentHelper },
                     onResend: { [weak self] id in self?.resendUnsent(id, pair: pair) })
    }

    /// Looking at 记录 is reading it (`HistorySwitcher.readOnView`): while the panel is open on 「记录」, the pair it
    /// shows has every unread message read, as acknowledging each bubble would (its cursor moves; 和谁玩 / the switcher
    /// follow), and its messages still queued for later (勿扰 / hidden / focus batch → 🍊N, the trip card) are taken out:
    /// they were just read here. A bubble already on screen stays until it is dismissed (that read changes nothing more).
    private func readViewedHistory() {
        guard let c = compose, let pair = HistorySwitcher.readOnView(showingHistory: c.isShowingHistoryChat, viewed: c.viewedHistoryPair,
                                                                     ids: pairs.all.map(\.id)) else { return }
        let queued = awayMessages.count + tripMessages.count
        awayMessages.removeAll { $0.pair == pair }
        tripMessages.removeAll { $0.pair == pair }
        let dropped = queued - awayMessages.count - tripMessages.count
        if dropped > 0 {
            if awayMessages.isEmpty { awayBatchIsDND = false; awayBatchIsFocus = false }
            statusMenu.setUnseen(awayMessages.count)
        }
        let n = pairs.readAll(pair: pair)
        guard n > 0 || dropped > 0 else { return }
        NSLog("[lulu] history: pair %ld read on view (%ld unread, %ld queued)", pairs.all.firstIndex { $0.id == pair } ?? -1, n, dropped)
    }

    /// 2+ pairs: which pair 记录 shows (an index, never an id). Nothing with one pair.
    private func logHistoryView(_ pair: String?) {
        guard HistorySwitcher.shows(pairCount: pairs.all.count), let i = pairs.all.firstIndex(where: { $0.id == pair }) else { return }
        NSLog("[lulu] history: viewing pair %ld (%ld pairs)", i, pairs.all.count)
    }

    /// A card's 「看看」: 记录 on the one pair its messages came from, else `fallback` (nil = the current pair).
    private func openCardHistory(_ batchPairs: [PairSource], fallback: String? = nil) {
        openCompose(tab: .history, historyPair: HistorySwitcher.cardPair(batchPairs, current: fallback ?? pairs.current?.id))
    }

    // MARK: Settings

    /// 🍊 设置… and every "open Settings on page X" entry. With the pet on screen Settings is the panel's 「设置」 tab: an
    /// open panel switches to it in place, else a panel opens on it. Otherwise (no pet: incomplete config, hidden pet;
    /// `force`: hidden self-tests) the standalone window. `page`: the page to show (nil = an open Settings keeps its
    /// page, a new one opens on 通用 or a `--demo-settings-*` page).
    private func openSettings(page: SettingsPage? = nil, force: Bool = false) {
        warmUpCitySearch()   // v0.13.1
        // Welcome closed without finishing (no mode, no usable config): 设置 would be a raw form, so the way back is
        // Welcome again (menu-bar 🍊 / Dock icon / 去设置).
        if !force, config == nil, store.load()?.mode == nil { openWelcome(); return }
        if ComposeLayout.settingsInPanel(force: force, petOnScreen: pet != nil && role != nil && !hide.isHidden) {
            if let c = compose, c.isVisible {
                // nil page: the panel's Settings keeps its page, a window handed over keeps the window's
                c.showSettings(page: page ?? c.settingsSession?.page ?? windowSettingsPage ?? .demoInitial)
            } else {
                openCompose(tab: .settings, settingsPage: page)
            }
            return
        }
        moveSettingsToWindow()   // forced while the panel holds 设置: the same Settings moves over
        if let settingsWindow, settingsWindow.isVisible {
            if let page { settingsWindow.session.show(page: page) }
            settingsWindow.show()
            return
        }
        let parked = takeParkedSettings()   // 🍊 设置… while fullscreen hides the pet: the parked draft, not a second Settings
        if let parked, let page { parked.show(page: page) }
        let w = SettingsWindow(session: parked ?? makeSettingsSession(page: page ?? .demoInitial))
        settingsWindow = w
        w.show()
    }

    private func takeParkedSettings() -> SettingsSession? {
        defer { parkedSettings = nil }
        return parkedSettings
    }

    /// A new Settings (draft, prefs and page) for the current pair. `maxGeneralHeight`: the 通用 page's scroll cap (nil =
    /// the window's default). 保存 saves, then closes whichever host shows it by then (the panel or the window).
    private func makeSettingsSession(page: SettingsPage, maxGeneralHeight: CGFloat? = nil) -> SettingsSession {
        let s = SettingsSession(initial: config ?? store.load(), defaultRole: options.role ?? .lulu, warning: settingsWarning,
                                prefs: settingsPrefs(), page: page, maxGeneralHeight: maxGeneralHeight)
        s.onSave = { [weak self, weak s] cfg in
            guard let self else { return false }
            guard self.saveGeneral(cfg) else { return false }   // refused (said so): Settings stays open with the edits
            guard let s else { return true }
            if let c = self.compose, c.settingsSession === s { c.dismiss() }
            if let w = self.settingsWindow, w.session === s { w.close() }
            return true
        }
        settingsBuiltFor = (pairs.current?.id, pairs.state.items.count)
        return s
    }

    /// A new panel `c`: its 「设置」 tab builds Settings on demand, keeps the old panel's session (`kept`), and opens on
    /// `tab` (设置 on `settingsPage`, else the kept session's page).
    private func hostSettings(in c: ComposeWindow, kept: SettingsSession?, tab: ComposeWindow.Tab, settingsPage: SettingsPage?) {
        c.makeSettings = { [unowned self, weak c] page in   // the app delegate outlives every panel
            // Never both: a Settings window still open (the pet was hidden meanwhile) moves into the panel, draft kept.
            if let w = self.settingsWindow, w.isVisible {
                self.settingsWindow = nil
                let s = w.handOff()
                s.show(page: page)
                NSLog("[lulu] settings: the window's Settings moved into the panel")
                return s
            }
            return self.makeSettingsSession(page: page, maxGeneralHeight: c?.settingsMaxHeight)
        }
        var kept = kept
        if let parked = takeParkedSettings() {   // the panel takes a parked draft back (a held session is newer)
            if kept == nil { kept = parked } else { parked.close() }
        }
        if let kept { c.adoptSettings(kept) }
        composeSerial += 1
        compose = c
        if tab == .settings { c.showSettings(page: settingsPage ?? kept?.page ?? windowSettingsPage ?? .demoInitial) }
    }

    /// The page of a Settings window on screen (a panel's 设置 takes it over on that page).
    private var windowSettingsPage: SettingsPage? { settingsWindow?.isVisible == true ? settingsWindow?.session.page : nil }

    /// Closes Settings wherever it is (the window; the panel when it holds a 设置 session): 解除 / 删除中转数据, the hook.
    private func closeSettings() {
        settingsWindow?.close()
        settingsWindow = nil
        takeParkedSettings()?.close()
        if let c = compose, c.isVisible, c.settingsSession != nil { c.dismiss() }
    }

    /// Fullscreen auto-hide: a window here would activate the app and pull the user out of fullscreen. A clean 设置
    /// closes with the panel; unsaved edits are parked (in memory only). Nothing reopens by itself when the pet is back:
    /// the next panel (double-click, ⌃⌥M, 🍊 设置…) adopts them (`hostSettings`), its 「设置」 pill showing the dot.
    private func parkSettings() {
        guard let c = compose, c.isVisible, c.settingsSession?.isDirty == true, let s = c.detachSettings() else { return }
        s.close()   // a shortcut being recorded is cancelled (the hotkeys come back)
        parkedSettings = s
        NSLog("[lulu] settings: unsaved edits parked while fullscreen hides the pet")
    }

    /// 隐藏 (manual) while the panel shows 设置 or holds unsaved 设置 edits: the same Settings (draft and page) goes on in
    /// the standalone window. A clean session the user left is just closed with the panel.
    private func moveSettingsToWindow() {
        guard let c = compose, c.isVisible, let held = c.settingsSession, c.currentTab == .settings || held.isDirty,
              let s = c.detachSettings() else { return }
        settingsWindow?.close()
        let w = SettingsWindow(session: s)
        settingsWindow = w
        w.show()
        NSLog("[lulu] settings: moved from the panel to the window%@", s.isDirty ? " (unsaved edits kept)" : "")
    }

    private func settingsPrefs() -> SettingsWindow.Prefs {
        let pairCount = pairs.state.items.count
        return SettingsWindow.Prefs(
            shortcuts: storedShortcuts,
            autoHideFullscreen: store.autoHideInFullscreen,
            alwaysOnTopFullscreen: store.alwaysOnTopFullscreen,
            setShortcut: { [weak self] action, shortcut in self?.setShortcut(shortcut, for: action) },
            recording: { [weak self] on in
                if on { HotkeyCenter.shared.suspend(); NSLog("[lulu] hotkey: recording, hotkeys released") } else { self?.registerHotkeys() }
            },
            setAutoHide: { [weak self] on in
                self?.store.autoHideInFullscreen = on
                self?.setAutoHideFullscreen(on)
            },
            setAlwaysOnTopFullscreen: { [weak self] on in
                self?.setAlwaysOnTopFullscreen(on)
            },
            showInDock: store.showInDock,
            setShowInDock: { [weak self] on in
                self?.store.showInDock = on
                DockPresence.shared.always = on
            },
            soundEnabled: sound.enabled, soundVolume: sound.volume, bgmEnabled: sound.bgmEnabled,
            setSoundEnabled: { [weak self] on in self?.setSoundEnabled(on) },
            setSoundVolume: { [weak self] v in self?.setSoundVolume(v) },
            setBGM: { [weak self] on in self?.setBGM(on) },
            previewSound: { [weak self] in self?.sound.preview() },
            tools: tools.settingsAccess,
            applyMode: { [weak self] cfg in self?.applyModeChange(cfg) ?? false },   // v0.11
            confirmSeatMove: { [weak self] character in self?.confirmSeatMove(to: character) ?? true },
            city: CityAccess(model: cityModel, set: { [weak self] in self?.setMyPlace($0) }, search: citySearch, partnerPlace: weather.partnerPlace,
                             setAuto: { [weak self] in self?.setAutoLocation($0) },
                             openLocationSettings: { [weak self] in self?.openLocationSettings() }),   // v0.12 / v0.14.1
            stickers: StickerSettingsAccess(model: stickerPrefs, choices: stickerPrefs.adopt(ComposeWindow.choices(stickers, policy: contentPolicy))),   // v0.15.2
            storage: makeStorageAccess(),
            group: groups.settings,
            openFeedback: { [weak self] in self?.openFeedback() },   // v0.29
            openWardrobe: { [weak self] in self?.openWardrobe() },   // v0.30 造型衣橱
            // With two or more pairs the 「配对」 page's 解除 covers it (and promotes the next pair).
            deleteHostedData: (config ?? store.load())?.isHosted == true && config?.effectiveMode != .solo && pairCount < 2
                ? { [weak self] in self?.deleteHostedData() } : nil,
            pairs: pairsModel,
            soloAllowed: pairCount <= 1,
            setCharacter: pairCount == 0 ? nil : { [weak self] c in self?.setProfileCharacter(c) ?? false })
    }

    private var settingsWarning: String? {
        if case .misconfigured(let reason)? = connection { return reason }
        return nil
    }

    /// Multi-pair: the open Settings (panel or window) follows the current pair and the number of pairs. Its 通用 page edits the
    /// current pair, so another current pair (switched, removed, or the first one added) starts it again from that
    /// pair; crossing two pairs changes 一个人 and 删除中转数据. A change the 通用 page made itself (一个人 → no pair)
    /// leaves it alone.
    private func refreshSettingsForPairs() {
        guard let s = openSettingsSession ?? parkedSettings, let built = settingsBuiltFor else { return }
        let now = (current: pairs.current?.id, count: pairs.state.items.count)
        settingsBuiltFor = now
        let otherPair = now.current != nil && now.current != built.current
        guard otherPair || (built.count >= 2) != (now.count >= 2) else { return }
        // Not inside the button / picker action that got here: the Settings content is replaced.
        DispatchQueue.main.async { [weak self, weak s] in
            guard let self, let s, (self.openSettingsSession ?? self.parkedSettings) === s else { return }
            s.reload(initial: self.config ?? self.store.load(), warning: self.settingsWarning, prefs: self.settingsPrefs())
        }
    }

    // MARK: v0.7 size (menu 大小 / resize handle)

    /// Menu 大小 (or `--demo-scale`): saves it and resizes the home pet (now, or once it is back home)
    /// and the visitor.
    private func setPetScale(_ s: Double, source: String) {
        let v = PetScale.normalized(s)
        petScale = v
        store.petScale = v
        if let pet, visits.hostCanResize {
            pendingHostScale = nil
            pet.setPetScale(CGFloat(v))
            pet.avoidNeighbors(reason: "resize", yieldToOlder: false)
        } else {
            pendingHostScale = v
            NSLog("[lulu] pet scale: home pet busy (%@), resized when it is back", visits.homeState.rawValue)
        }
        visits.setPetScale(CGFloat(v))
        refreshScaleMenu()
        petMoved()
        NSLog("[lulu] pet scale → %.2f (%@); menu: %@", v, source, statusMenu.sizeMenuDescription)
        if let pet { NSLog("[lulu] pet scale %.2f: pet frame %@, sprite %@", v, NSStringFromRect(pet.frame), NSStringFromRect(pet.visibleSpriteScreenRect)) }
    }

    /// The handle was released: the home pet is already at `s`.
    private func scaleChosenByHandle(_ s: Double) {
        petScale = s
        store.petScale = s
        pendingHostScale = nil
        visits.setPetScale(CGFloat(s))
        refreshScaleMenu()
        petMoved()
        NSLog("[lulu] pet scale → %.2f (handle); menu: %@", s, statusMenu.sizeMenuDescription)
    }

    private func applyPendingHostScale() {
        guard let s = pendingHostScale, let pet, visits.hostCanResize else { return }
        pendingHostScale = nil
        pet.setPetScale(CGFloat(s))
        NSLog("[lulu] pet scale: applied %.2f now that the pet is home; frame %@", s, NSStringFromRect(pet.frame))
    }

    private func refreshScaleMenu() {
        statusMenu.setScale(petScale, petName: config == nil ? (options.role ?? .lulu).displayName : myName)
    }

    // MARK: v0.5 sound settings (menu 声音 / Settings)

    private func setSoundEnabled(_ on: Bool) {
        store.soundEnabled = on
        sound.setEnabled(on)
        refreshSoundMenu()
    }

    private func setSoundVolume(_ v: Float) {
        store.soundVolume = v
        sound.setVolume(v)
        refreshSoundMenu()
    }

    private func setBGM(_ on: Bool) {
        store.bgmEnabled = on
        sound.setBGMEnabled(on)
        refreshSoundMenu()
    }

    private func refreshSoundMenu() {
        statusMenu.setSound(enabled: sound.enabled, volume: sound.volume, bgm: sound.bgmEnabled)
        openSettingsSession?.refreshSound(enabled: sound.enabled, volume: sound.volume, bgm: sound.bgmEnabled)
    }

    // MARK: v0.4 shortcuts

    /// v0.7: toggle / compose / quit as saved (`hotkeyToggle` / `hotkeyCompose` / `hotkeyQuit`).
    private var storedShortcuts: ShortcutSet {
        ShortcutSet(toggle: store.toggleShortcut, compose: store.composeShortcut, quit: store.quitShortcut)
    }

    private func storeShortcut(_ s: Shortcut, for action: HotkeyCenter.Action) {
        switch action {
        case .toggle: store.toggleShortcut = s
        case .compose: store.composeShortcut = s
        case .quit: store.quitShortcut = s
        }
    }

    private func registerHotkeys() {
        let all = storedShortcuts
        for action in HotkeyCenter.Action.allCases {
            HotkeyCenter.shared.register(action, all[action]) { [weak self] in self?.hotkeyPressed(action) }
        }
        statusMenu.setShortcuts(all)
    }

    /// From Settings: registers `shortcut` (old one stays if it fails) and saves it. Returns an error text.
    private func setShortcut(_ shortcut: Shortcut, for action: HotkeyCenter.Action) -> String? {
        let old = storedShortcuts[action]
        if let error = HotkeyCenter.shared.register(action, shortcut, handler: { [weak self] in self?.hotkeyPressed(action) }) {
            HotkeyCenter.shared.register(action, old) { [weak self] in self?.hotkeyPressed(action) }
            return error
        }
        storeShortcut(shortcut, for: action)
        statusMenu.setShortcuts(storedShortcuts)
        return nil
    }

    private func hotkeyPressed(_ action: HotkeyCenter.Action) {
        switch action {
        case .toggle:
            if hide.isHidden { showPetAgain(reason: "hotkey") } else { hidePet(.untilReopened) }
        case .compose:
            composeShortcut()
        case .quit:
            // Same path as 🍊 → 退出: applicationWillTerminate signs presence off.
            NSLog("[lulu] quit (hotkey)")
            NSApp.terminate(nil)
        }
    }

    /// ⌃⌥M / menu「传话…」: un-hides the pet first (the panel opens beside it).
    private func composeShortcut() {
        if hide.isHidden { showPetAgain(reason: "compose") }
        openCompose()
    }

    // MARK: v0.4 hide / show

    private var wallClock: TimeInterval { Date().timeIntervalSince1970 }

    /// `startedAgo` (testing only): pretend the hide began that many seconds ago.
    private func hidePet(_ option: HideOption, startedAgo: TimeInterval = 0) {
        hide.hide(option, now: wallClock - startedAgo)
        hideUntilDate = option.duration.map { Date().addingTimeInterval($0 - startedAgo) }
        NSLog("[lulu] hide: %@", option.title)
        // v0.8.1: the end is a wall-clock deadline of the housekeeping timer (re-armed after wake / clock
        // change, so a Mac that slept through the time still brings the pet back) — no 2 s poller.
        applyHidden()
    }

    /// Housekeeping: a timed hide's end came.
    private func hideTimeUp() {
        guard hide.expire(now: wallClock) else { return }
        NSLog("[lulu] hide: time is up")
        hideUntilDate = nil
        applyHidden()
    }

    /// Menu「显示」/ ⌃⌥L / ⌃⌥M: ends a manual hide; in a fullscreen space it shows the pet over it.
    private func showPetAgain(reason: String) {
        NSLog("[lulu] show (%@)", reason)
        hide.showManually()
        hideUntilDate = nil
        if hide.fullscreen {
            fullscreenOverride = true
            hide.fullscreen = false
            NSLog("[lulu] fullscreen: shown on request until fullscreen ends")
        }
        applyHidden()
    }

    private func setAutoHideFullscreen(_ on: Bool) {
        NSLog("[lulu] fullscreen auto-hide: %@", on ? "on" : "off")
        if on {
            fullscreenWatcher.start()
        } else {
            fullscreenWatcher.stop()
            hide.fullscreen = false
            applyHidden()
        }
    }

    private func setAlwaysOnTopFullscreen(_ on: Bool) {
        store.alwaysOnTopFullscreen = on
        LuluWindowLevel.alwaysOnTopFullscreen = on
        NSLog("[lulu] always on top above fullscreen: %@", on ? "on" : "off")
        if on, store.autoHideInFullscreen {
            store.autoHideInFullscreen = false
            setAutoHideFullscreen(false)
        }
        refreshOverlayWindowLevels()
    }

    private func refreshOverlayWindowLevels() {
        pet?.setLuluLevel(.floating)
        visits.refreshWindowLevel()
        bubble.setLuluLevel(.floating)
        personalBubble.setLuluLevel(.floating)
        thinkWindow.setLuluLevel(.floating)
        notice.setLuluLevel(.floating)
        groupNotice.setLuluLevel(.floating)
        compose?.setLuluLevel(.floating)
    }

    private func makeStorageAccess() -> SettingsWindow.StorageAccess {
        // This profile's own log (main.swift: LuluPet[-<profile>].log) and its rotated copy; other profiles' logs
        // are not ours to count or clear.
        let logDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/LuluPet")
        let logFile = logDir.appendingPathComponent(options.profile.map { "LuluPet-\($0).log" } ?? "LuluPet.log")
        let logFiles = [logFile, logFile.appendingPathExtension("1")]
        func size(_ u: URL) -> Int64? { (try? FileManager.default.attributesOfItem(atPath: u.path))?[.size] as? Int64 }
        return SettingsWindow.StorageAccess(
            isHosted: { [weak self] in self?.config?.isHosted == true },
            isPaired: { [weak self] in
                guard let self else { return false }
                return !self.isSolo && self.channel != nil
            },
            localStats: { [weak self] in
                let sizes = logFiles.compactMap(size)
                return SettingsWindow.LocalCacheStats(
                    logBytes: sizes.reduce(0, +),
                    logFileCount: sizes.count,
                    historyBytes: self?.history.fileSizeBytes ?? 0,
                    historyCount: self?.history.count ?? 0
                )
            },
            clearLogs: {
                // The current log is emptied in place, not deleted: stderr is open on it in append mode (main.swift),
                // so logging simply continues at the start of the same file. The rotated copy is removed.
                var freed: Int64 = 0
                if let sz = size(logFile), let h = try? FileHandle(forWritingTo: logFile) {
                    if (try? h.truncate(atOffset: 0)) != nil { freed += sz }
                    try? h.close()
                }
                if let sz = size(logFiles[1]), (try? FileManager.default.removeItem(at: logFiles[1])) != nil { freed += sz }
                NSLog("[lulu] storage: log cleared (%lld bytes freed)", freed)
                return freed
            },
            pruneLocalHistory: { [weak self] days in
                guard let self else { return 0 }
                let cutoff = nowMs() - Int64(max(1, days)) * 86_400_000
                return self.history.prune(olderThan: cutoff)
            },
            fetchCloudStats: { [weak self] in
                guard let ch = self?.channel else { throw FirebaseError.badURL }
                return try await ch.fetchCloudStorageStats()
            },
            pruneCloudReceipts: { [weak self] days in
                guard let ch = self?.channel else { throw FirebaseError.badURL }
                let r = try await ch.pruneCloudReceipts(olderThanDays: days)
                NSLog("[lulu] storage: cloud receipts removed: %ld%@", r.deleted, r.cursorMissing ? " (a read cursor is missing)" : "")
                return r
            }
        )
    }

    private func fullscreenChanged(_ fs: Bool) {
        if !fs { fullscreenOverride = false }
        hide.fullscreen = fs && !fullscreenOverride
        applyHidden()
    }

    /// Takes the pet (and its bubble / notice / visitor) off screen or brings it back.
    private func applyHidden() {
        let hidden = hide.isHidden
        statusMenu.setHidden(hidden, petName: config == nil ? Role.lulu.displayName : myName, until: hide.manual ? hideUntilDate : nil)
        housekeeping.setNeedsArm()   // hide end, fidgets (none while hidden)
        guard hidden != windowsHidden else { return }
        windowsHidden = hidden
        refreshPresenceLook()
        if hidden { thinkWindow.dismiss() }
        notice.suppressed = hidden
        groupNotice.suppressed = hidden
        if hidden { groupNotice.dismiss() }
        sound.setHidden(hidden)
        if hidden {
            // Before the panel goes: 隐藏 moves 设置 (and an unsaved draft) to the window; fullscreen never pops a window.
            if hide.manual { moveSettingsToWindow() } else { parkSettings() }
            compose?.dismiss()
            let waiting = visits.resetKeepingBubbles()
            tripPair = nil   // the pet is home again
            moveTripMessagesToAwayBatch()
            waiting.forEach(bubble.enqueue)
            bubble.suspend()
            personalBubble.suspend()   // v0.18
            notice.dismiss()
            pet?.orderOut(nil)
            NSLog("[lulu] hidden (%@)%@", hide.manual ? "manual" : "fullscreen",
                  waiting.isEmpty ? "" : ", kept \(waiting.count) waiting bubble(s)")
        } else {
            guard let pet else { return }
            pet.orderFrontRegardless()
            pet.didAppear()
            petMoved()
            if !dndOn { bubble.resume() }
            personalBubble.resume()   // v0.18
            if rotationDeferred {
                rotationDeferred = false
                rotationDue = uptime + IdleRules.retry
            }
            NSLog("[lulu] shown again (%ld message(s) arrived meanwhile)", awayMessages.count)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.playAwayMoment() }
            tools.unblocked()   // v0.10: postponed pomodoro bubbles / due reminders
            showUpgradeCardIfFree()   // v0.13
        }
    }

    /// "你不在的时候…": the visitor runs in with a summary card, the queued bubbles follow (at most 3;
    /// more collapse into the card, whose「看看」opens the history).
    private func playAwayMoment() {
        guard !hide.isHidden, !dndOn, !holdingForFocus, role != nil, !awayMessages.isEmpty else { return }
        let batch = awayMessages
        awayMessages = []
        let sincerity = awayBatchIsDND   // v0.8: 勿扰 ended → 诚意清单
        awayBatchIsDND = false
        let focusBatch = awayBatchIsFocus && !sincerity   // v0.10: our focus round ended
        awayBatchIsFocus = false
        statusMenu.setUnseen(0)
        // `me: nil`: every message here is a partner's; in a friend pair my seat may be the other pair's partner seat.
        guard let summary = AwaySummary.build(batch.map(\.message), me: nil, stickerLabel: stickers.label(for:)) else { return }
        unseenAway = summary
        unseenAwayTitle = sincerity ? L("🔕 你勿扰的时候") : focusBatch ? L("🍅 你专注的时候") : L("🍊 你不在的时候")
        let followers = batch.filter { $0.message.kind == .text || $0.message.kind == .sticker }
        let collapse = followers.count > 3
        let absorbed = batch.filter { collapse || !($0.message.kind == .text || $0.message.kind == .sticker) }
        let card = BubbleItem(header: sincerity ? DND.cardTitle(count: batch.count) : focusBatch ? Visits.focusCardTitle
                                  : AwaySummary.title(senders: awaySenders(batch)),
                              content: .card(lines: sincerity ? summary.sincerityLines : summary.lines,
                                             preview: collapse ? summary.latestText : nil, button: L("看看")),
                              message: nil,
                              alsoRead: Self.readable(absorbed),
                              action: { [weak self] in self?.openCardHistory(batch.map(\.pair)) })
        NSLog("[lulu] away moment%@: %ld message(s): %@; %@", sincerity ? " (诚意清单)" : "", batch.count,
              (sincerity ? summary.sincerityLines : summary.lines).joined(separator: " / "),
              collapse ? "\(followers.count) bubbles collapsed into the card" : "\(followers.count) bubble(s) follow")
        noteActivity("away moment")
        sound.beginAwayOnly()   // only the card's sound, not one per replayed message
        visits.partner(.init(kind: .visit, bubble: card, move: Visits.coupleMove(for: .visit, text: nil, label: nil), live: true,
                             reaction: reactions.reaction(kind: .visit, stickerId: nil), sender: sender(for: nil)))
        if !collapse {
            for f in followers { receive(f.message, live: false, from: f.pair) }
        }
    }

    /// The names for the away card's header: none while every message is the current pair's, else each pair's name in
    /// arrival order.
    private func awaySenders(_ batch: [(message: Message, pair: PairSource)]) -> [String] {
        let current = pairs.current?.id
        guard batch.contains(where: { $0.pair != nil && $0.pair != current }) else { return [] }
        var seen = Set<String>()
        return batch.compactMap(\.pair).filter { seen.insert($0).inserted && pairs.runtime($0) != nil }.map(pairs.displayName)
    }

    /// The messages a card stands for that can be marked read, with their pairs.
    private static func readable(_ batch: [(message: Message, pair: PairSource)]) -> [(Message, String)] {
        batch.compactMap { m in m.pair.map { (m.message, $0) } }
    }

    /// v0.6 "在TA那边的时候，TA说：": what the partner sent while our pet was at theirs, shown on the home pet
    /// once it is back (the card, then at most 3 text / sticker bubbles; more collapse into the card).
    /// `tripPair`: the pair our pet was at (the card's 「看看」 shows its 记录 when the messages are mixed).
    private func playTripCard(tripPair trip: String?) {
        guard !hide.isHidden, !dndOn, role != nil, !tripMessages.isEmpty else { return }
        let batch = tripMessages
        tripMessages = []
        // Single custom reply that arrived while our pet was returning: show it directly on the home pet
        // instead of wrapping it inside a generic summary card.
        if batch.count == 1, batch[0].message.kind == .text || batch[0].message.kind == .sticker, batch[0].message.replyTo != nil,
           let item = bubbleItem(for: batch[0].message, from: batch[0].pair).0 {
            noteActivity("trip reply")
            bubble.enqueueAtHome(item)
            petMoved()
            return
        }
        guard let summary = AwaySummary.build(batch.map(\.message), me: nil, stickerLabel: stickers.label(for:)) else { return }
        let followers = batch.filter { $0.message.kind == .text || $0.message.kind == .sticker }
        let collapse = followers.count > 3
        let absorbed = batch.filter { collapse || !($0.message.kind == .text || $0.message.kind == .sticker) }
        let card = BubbleItem(header: Visits.tripCardTitle,
                              content: .card(lines: summary.lines, preview: collapse ? summary.latestText : nil, button: L("看看")),
                              message: nil,
                              alsoRead: Self.readable(absorbed),
                              action: { [weak self] in self?.openCardHistory(batch.map(\.pair), fallback: trip) })
        NSLog("[lulu] trip card: %ld message(s): %@; %@", batch.count, summary.lines.joined(separator: " / "),
              collapse ? "\(followers.count) bubbles collapsed into the card" : "\(followers.count) bubble(s) follow")
        noteActivity("trip card")
        sound.beginAwayOnly()   // only the card's sound, not one per replayed message
        bubble.enqueue(card)
        if !collapse {
            for f in followers { if let item = bubbleItem(for: f.message, from: f.pair).0 { bubble.enqueue(item) } }
        }
        petMoved()
    }

    // MARK: v0.8 勿扰模式

    /// 开启 (or a new end time while on).
    private func startDND(_ d: DNDDuration, source: String) {
        let wasOn = dndOn
        dnd.turnOn(d, now: wallClock)
        store.dnd = dnd
        NSLog("[lulu] dnd: on (%@, %@) — %@", d.title, source, dnd.statusLine())
        if !wasOn {
            // Whatever the partner's pet is doing here is put away like when hiding; its bubbles wait.
            if visits.visitorState != .absent, visits.homeState == .home {
                visits.resetKeepingBubbles().forEach(bubble.enqueue)
            }
            moveTripMessagesToAwayBatch()
            if !awayMessages.isEmpty { awayBatchIsDND = true }
            bubble.suspend()
        }
        applyDND()
    }

    private func setDNDMood(_ m: DNDMood) {
        dnd.mood = m
        store.dnd = dnd
        NSLog("[lulu] dnd: mood %@", m.title)
        applyDND()
    }

    /// 关闭勿扰 (menu) or its time is up: back to normal, then the 诚意清单 (if anything came in).
    private func endDND(reason: String) {
        guard dnd.until != nil else { return }
        let span = dnd.turnOff(now: wallClock)   // a timed one ends at its end time
        store.dnd = dnd
        if let span { store.dndLog = DNDSpan.appending(span, to: store.dndLog) }
        NSLog("[lulu] dnd: off (%@)%@, %ld message(s) waiting", reason, span.map { ", logged \"\($0.label())\"" } ?? "", awayMessages.count)
        applyDND()
        noteActivity("dnd off")
        if !hide.isHidden {
            bubble.resume()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.playAwayMoment() }
        }
    }

    /// Ends a timed 勿扰 that is over (timer, wake from sleep, launch, menu, incoming message).
    private func checkDNDExpiry(reason: String) {
        guard let until = dnd.until, until > 0, wallClock >= until else { return }
        if pet == nil {
            // At launch: just record it (nothing to show yet).
            if let span = dnd.expire(now: wallClock) { store.dndLog = DNDSpan.appending(span, to: store.dndLog) }
            store.dnd = dnd
            NSLog("[lulu] dnd: expired while away (%@)", reason)
            return
        }
        endDND(reason: "time up")
    }

    /// Menu, status line, mood sign, quiet pose, badge and the presence field follow `dnd`.
    private func applyDND() {
        housekeeping.setNeedsArm()   // 勿扰 end; fidgets (none in the quiet pose)
        let on = dndOn
        statusMenu.setDND(dnd)
        let status = dnd.status(now: wallClock)
        pairs.forEachChannel { $0.dnd = status }
        pet?.setMoodSign(on ? dnd.mood.sign : nil)
        applyRestPose()
        statusMenu.setUnseen(awayMessages.count)
        if !on { tools.unblocked(); showUpgradeCardIfFree() }   // v0.10: postponed pomodoro bubbles / due reminders; v0.13 upgrade card
    }

    /// Our pet was out: what the partner said meanwhile joins the queued batch instead of the trip card.
    private func moveTripMessagesToAwayBatch() {
        guard !tripMessages.isEmpty else { return }
        awayMessages = tripMessages + awayMessages
        tripMessages = []
        statusMenu.setUnseen(awayMessages.count)
    }

    // MARK: v0.8 省电

    private func visibilityChanged(_ unseen: Bool, why: String) {
        SpritePlayer.setPaused(unseen)
        housekeeping.setNeedsArm()   // no fidgets while nothing can be seen
        pet?.hoverPaused = unseen
        NSLog("[lulu] energy: %@ → %@", why, unseen ? "animations paused" : "animations resumed")
    }

    /// Battery-aware timings (`PowerProfile`); `--presence-fast` keeps its test timings.
    private func applyPower() {
        let p = PowerProfile.current(onBattery: power.onBattery)
        if !options.presenceFast {
            pairs.forEachChannel {
                $0.heartbeatInterval = p.heartbeat
                $0.presencePollInterval = p.presencePoll
            }
        }
        pet?.hoverInterval = p.hoverInterval
        fullscreenWatcher.pollInterval = p.fullscreenPoll
        NSLog("[lulu] energy: %@ → heartbeat %.0f s, presence poll %.0f s (one shared wake-up); hover & full screen event-driven",
              power.onBattery ? (options.batteryMode ? "battery (--battery-mode)" : "on battery / low power") : "on AC",
              p.heartbeat, p.presencePoll)
    }

    // MARK: Demo

    private func runV04Demos() {
        if options.demoHistory { seedDemoHistory() }
        if let option = options.demoHide {
            let ago = options.demoHideRemaining.map { (option.duration ?? 0) - $0 } ?? 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in self?.hidePet(option, startedAgo: ago) }
        }
        if options.demoHiddenMessages > 0, let role {
            let from = role.partner
            let samples: [Message] = [
                .poke(from: from), .sticker("hug", from: from), .text("下班了吗？今天好想你呀～", from: from),  // i18n-ignore: test / demo sample text
                .poke(from: from), .visit(from: from), .sticker("kiss", from: from), .text("晚上一起吃火锅吧 🍲", from: from),  // i18n-ignore: test / demo sample text
                .sticker("hug", from: from), .text("到家了给我说一声哦", from: from),  // i18n-ignore: test / demo sample text
            ]
            for i in 0..<options.demoHiddenMessages {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2 + Double(i) * 0.15) { [weak self] in
                    var m = samples[i % samples.count]
                    m.id = UUID().uuidString
                    m.ts = nowMs()
                    self?.receive(m, live: true, from: nil)
                }
            }
        }
        if let t = options.demoUnhideAfter {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.showPetAgain(reason: "demo") }
        }
        if options.demoOpenHistory {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.openCompose(tab: .history) }
        }
        if let t = options.demoMoreStickersAt {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.compose?.setMoreStickers(expanded: true) }
        }
        if let q = options.demoStickerQuery {
            // "bb" = all at once at 1.2 s (snapshots); "fp@4.2" = typed letter by letter from 4.2 s (recordings).
            if let at = q.lastIndex(of: "@"), let t0 = TimeInterval(q[q.index(after: at)...]) {
                let text = String(q[..<at])
                for n in 1...max(1, text.count) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + t0 + Double(n - 1) * 0.3) { [weak self] in
                        self?.compose?.setStickerQuery(String(text.prefix(n)))
                    }
                }
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in self?.compose?.setStickerQuery(q) }
            }
        }
        if let t = options.demoOpenHistoryAt {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.openCompose(tab: .history) }
        }
        for (action, t) in options.demoHotkeys {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) {
                NSLog("[lulu] demo: simulated hotkey %@", action.name)
                HotkeyCenter.shared.fire(action)
            }
        }
        for (t, text) in options.demoBubbleReply {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] demo: inline reply to the bubble (%@)", self?.bubble.debugDescription_ ?? "")
                self?.bubble.demoSubmitReply(text)
            }
        }
        for (t, text) in options.demoChatSend {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self, self.role != nil else { return }
                NSLog("[lulu] demo: 记录 chat send")
                self.sendFromChat({ .text(text, from: $0) }, to: self.compose?.viewedHistoryPair ?? self.pairs.current?.id)
            }
        }
        if let t = options.demoPruneReceipts {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let access = self?.makeStorageAccess() else { return }
                Task { @MainActor in
                    do { _ = try await access.pruneCloudReceipts(30) } catch { NSLog("[lulu] demo: receipt cleanup failed: %@", String(describing: error)) }
                }
            }
        }
        for t in options.demoAck {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] demo: pressing 收到 (%@)", self?.bubble.debugDescription_ ?? "")
                self?.bubble.pressAck()
            }
        }
        for (comply, t) in options.demoRemindReply {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] demo: pressing %@ on the remind bubble (%@)", comply ? "comply" : "snooze", self?.bubble.debugDescription_ ?? "")
                self?.bubble.pressToolButton(comply ? 0 : 1)
            }
        }
        if let t = options.demoPressCard {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] demo: pressing the card button (%@)", self?.bubble.debugDescription_ ?? "")
                self?.bubble.pressButton()
            }
        }
        if let t = options.demoMenu {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.popUpMenuForSnapshot() }
        }
        if let (mood, t) = options.demoDND {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self else { return }
                self.setDNDMood(mood)
                self.startDND(self.options.demoDNDFor, source: "demo")
            }
        }
        for (step, t) in options.demoOutfitSteps {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self else { return }
                NSLog("[lulu] demo: outfit %@", step)
                if step == "change" { self.changeOutfit() } else if step == "back" { self.outfitBack() } else if step == "pin" { self.togglePin() }
                else if step.hasPrefix("choose:") { self.chooseOutfit(String(step.dropFirst(7))) }
                else if step == "happy" { self.pet?.playOnce(.happy) }   // v0.28 outfit review recordings
                NSLog("[lulu] outfit menu: %@ (pinned %@)", self.statusMenu.outfitMenuDescription, self.petCharacter.flatMap(self.pinnedOutfit(for:)) ?? "-")
            }
        }
        if let t = options.demoDNDOff {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.endDND(reason: "demo") }
        }
    }

    private func runV05Demos() {
        for t in options.demoClicks {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self, let pet = self.pet else { return }
                NSLog("[lulu] demo: click on the home pet")
                self.petClicked(pet)
            }
        }
        for d in options.demoPeek {
            DispatchQueue.main.asyncAfter(deadline: .now() + d.at) { [weak self] in
                self?.peekDemoState = d.state
                self?.peekAtPartner()
            }
        }
        for (kind, t) in options.demoThink {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.demoThink(kind) }
        }
        for t in options.demoFidgets {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.fidgetNow() }
        }
        for t in options.demoOutfitChanges {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.changeOutfit() }
        }
        if let (delta, t) = options.demoResizeDrag {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                guard let self, let pet = self.pet else { return }
                NSLog("[lulu] demo: dragging the resize handle by (%.0f, %.0f) from scale %.2f, frame %@, handle %@",
                      delta.dx, delta.dy, Double(pet.petScale), NSStringFromRect(pet.frame), NSStringFromRect(pet.handleScreenRect))
                pet.simulateResizeDrag(to: delta) {
                    NSLog("[lulu] demo: resize done: scale %.2f (saved %.2f), frame %@", Double(pet.petScale), self.store.petScale, NSStringFromRect(pet.frame))
                }
            }
        }
        for (v, t) in options.demoScale {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.setPetScale(v, source: "demo menu") }
        }
        for t in options.demoSend {
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                NSLog("[lulu] demo: 发送爱心")
                self?.sendHeart(explicit: false)
            }
        }
    }

    /// `--demo-menu`: opens the status menu (and maybe the 隐藏 submenu) next to the pet; the snapshot
    /// timers keep running while the menu tracks (common run loop modes).
    private func popUpMenuForSnapshot() {
        guard let pet else { return }
        // The 隐藏 submenu can't be opened programmatically while tracking: `--demo-menu-submenu` pops
        // it up on its own instead (the snapshot tool places it beside the main menu).
        let menu = options.demoMenuTools == "pomodoro" ? statusMenu.pomodoroItem.submenu ?? statusMenu.menu
            : options.demoMenuTools == "reminders" ? statusMenu.remindItem.submenu ?? statusMenu.menu
            : options.demoMenuOutfits ? statusMenu.chooseOutfitItem.submenu ?? statusMenu.menu
            : options.demoMenuDND ? statusMenu.dndItem.submenu ?? statusMenu.menu
            : options.demoMenuSize ? statusMenu.sizeItem.submenu ?? statusMenu.menu
            : options.demoMenuSound ? statusMenu.soundItem.submenu ?? statusMenu.menu
            : options.demoMenuSubmenu ? statusMenu.menu.items.first { $0.submenu != nil && !$0.isHidden }?.submenu ?? statusMenu.menu
                                      : statusMenu.menu
        if let dir = options.snapshotDir {
            // Menus aren't NSApp windows and the main thread is busy tracking: capture our own menu
            // windows from the window server on a background queue (no Screen Recording permission is
            // needed for a process's own windows).
            let url = URL(fileURLWithPath: dir).appendingPathComponent("menu")
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) { DebugSnapshot.captureOwnMenus(into: url) }
        }
        let r = pet.spriteScreenRect
        NSLog("[lulu] demo: status line \"%@\"; 勿扰模式: %@", statusMenu.statusLineTitle, statusMenu.dndMenuDescription)
        NSLog("[lulu] demo: 小工具: %@", statusMenu.toolsMenuDescription)
        NSLog("[lulu] demo: menu items: %@", statusMenu.menu.items.filter { !$0.isHidden && !$0.isSeparatorItem }.map(\.title).joined(separator: " | "))
        NSLog("[lulu] demo: popping up the %@", menu === statusMenu.menu ? "status menu" : options.demoMenuDND ? "勿扰模式 submenu" : options.demoMenuSize ? "大小 submenu" : options.demoMenuSound ? "声音 submenu" : "隐藏 submenu")
        menu.popUp(positioning: nil, at: NSPoint(x: r.minX - 260, y: r.maxY + 320), in: nil)
    }

    /// `--demo-history`: ~40 varied messages over the last 3 days, only into an empty history (a test profile).
    private func seedDemoHistory() {
        guard let role else { return }
        guard history.count == 0 else {
            NSLog("[lulu] demo history: profile already has %ld messages, not seeding", history.count)
            return
        }
        let me = role, ta = role.partner
        let cal = Calendar.current
        let today = cal.startOfDay(for: Date())
        func at(_ dayOffset: Int, _ h: Int, _ m: Int) -> Int64 {
            let d = cal.date(byAdding: .day, value: -dayOffset, to: today)!.addingTimeInterval(TimeInterval(h * 3600 + m * 60))
            return Int64(min(d.timeIntervalSince1970, Date().timeIntervalSince1970 - 60) * 1000)
        }
        typealias S = (Int, Int, Int, Role, Message.Kind, String?)
        let script: [S] = [
            (2, 8, 5, ta, .sticker, "morning"), (2, 8, 7, me, .text, "早呀～今天也要元气满满"), (2, 8, 8, me, .poke, nil),  // i18n-ignore: test / demo sample text
            (2, 12, 30, ta, .text, "中午吃什么呀"), (2, 12, 31, me, .sticker, "eat"), (2, 12, 33, ta, .text, "我要喝奶茶！"),  // i18n-ignore: test / demo sample text
            (2, 12, 34, ta, .sticker, "milktea"), (2, 18, 2, me, .visit, nil), (2, 18, 3, ta, .sticker, "hug"),
            (2, 21, 40, ta, .text, "今天有点累，但是看到你就开心啦"), (2, 21, 41, me, .sticker, "nuzzle"), (2, 23, 10, ta, .sticker, "night"),  // i18n-ignore: test / demo sample text
            (2, 23, 11, me, .text, "晚安，做个好梦 🌙"),  // i18n-ignore: test / demo sample text
            (1, 7, 50, me, .sticker, "morning"), (1, 9, 15, ta, .poke, nil), (1, 9, 16, ta, .text, "开会好无聊…"),  // i18n-ignore: test / demo sample text
            (1, 9, 17, me, .sticker, "goodgirl"), (1, 11, 0, ta, .visit, nil), (1, 11, 1, me, .text, "被你抓到了 hhh"),  // i18n-ignore: test / demo sample text
            (1, 13, 20, ta, .unknown("voice"), nil), (1, 15, 45, me, .text, "下午茶要不要一起？我请客"), (1, 15, 46, ta, .sticker, "celebrate"),  // i18n-ignore: test / demo sample text
            (1, 19, 30, ta, .text, "到家了吗"), (1, 19, 32, me, .text, "刚到～今天地铁好挤"), (1, 19, 33, ta, .sticker, "hug"),  // i18n-ignore: test / demo sample text
            (1, 22, 5, me, .poke, nil), (1, 22, 6, ta, .poke, nil), (1, 23, 0, ta, .sticker, "sleeptogether"),
            (0, 8, 20, ta, .sticker, "hi"), (0, 8, 21, me, .text, "早安宝贝"), (0, 9, 0, ta, .text, "今天降温了，记得多穿点哦"),  // i18n-ignore: test / demo sample text
            (0, 9, 2, me, .sticker, "heart"), (0, 10, 30, me, .visit, nil), (0, 10, 31, ta, .sticker, "shy"),
            (0, 11, 45, ta, .text, "周末去看电影好不好？"), (0, 11, 46, me, .text, "好呀好呀！你挑片子"), (0, 11, 47, ta, .sticker, "dance"),  // i18n-ignore: test / demo sample text
            (0, 12, 10, ta, .poke, nil), (0, 12, 11, me, .sticker, "kiss"), (0, 12, 15, ta, .text, "想你啦"),  // i18n-ignore: test / demo sample text
        ]
        let msgs = script.enumerated().map { i, e -> Message in
            Message(id: String(format: "-demo%03d", i), from: e.3, kind: e.4,
                    text: e.4 == .text ? e.5 : nil, stickerId: e.4 == .sticker ? e.5 : nil, ts: at(e.0, e.1, e.2) + Int64(i))
        }
        NSLog("[lulu] demo history: seeded %ld messages", history.merge(msgs))
    }

    private func runAutotest() {
        guard let role else { return }
        sendHeart(explicit: false)
        send(.text("自动测试 你好", from: role))  // i18n-ignore: test / demo sample text
        send(.sticker("hug", from: role))
    }

    /// `--demo-visit` / `--demo-merge`: the partner visits locally (no network).
    private func runDemoVisit() {
        guard let role else { return }
        let from = role.partner
        let kind = options.demoVisitKind ?? (options.demoMerge ? .visit : .text)
        let ids = (options.demoVisitSticker ?? "").split(separator: ",").map(String.init)
        for (i, id) in (ids.isEmpty ? [""] : ids).enumerated() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0 + Double(i) * options.demoVisitEvery) { [weak self] in
                self?.demoPartnerMessage(kind: kind, from: from, stickerId: id.isEmpty ? nil : id)
            }
        }
    }

    private func demoPartnerMessage(kind: Message.Kind, from: Role, stickerId: String?) {
        var m: Message
        switch kind {
        case .sticker: m = Message(from: from, kind: .sticker, stickerId: stickerId ?? stickers.stickers.first?.id ?? "hug", ts: nowMs())
        case .text: m = Message(from: from, kind: .text, text: options.demoVisitText ?? "我来串门啦～今天也好想你呀 🍊", ts: nowMs())  // i18n-ignore: test / demo sample text
        default: m = Message(from: from, kind: kind, ts: nowMs())
        }
        m.outfit = options.demoVisitOutfit
        NSLog("[lulu] demo: partner %@ %@ (%@)", kind.rawValue, m.stickerId ?? "", from.rawValue)
        receive(m, live: true, from: nil)
        if options.demoMerge { demoMergeWhenStaying() }
    }

    /// Waits for the visitor to settle, then drags the home pet onto it (as a user would).
    private func demoMergeWhenStaying(attempt: Int = 0) {
        guard attempt < 100 else { return }
        guard visits.visitorState == .staying, let pet, let visitor = visits.visitorWindow else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.demoMergeWhenStaying(attempt: attempt + 1) }
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            guard let self else { return }
            let origin = pet.frame.origin
            pet.setFrameOrigin(NSPoint(x: visitor.frame.midX - pet.frame.width / 2 + 20, y: origin.y))
            self.petMoved()
            NSLog("[lulu] demo: dropped home pet at %@ (from %@)", NSStringFromPoint(pet.frame.origin), NSStringFromPoint(origin))
            if !self.visits.homeDragEnded(from: origin) { pet.setFrameOrigin(origin) }
        }
    }

    private func runDemoBubbles(text: Bool) {
        guard let role else { return }
        let from = role.partner
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            if text {
                self?.receive(Message(from: from, kind: .text, text: "今天也好想你呀～下班早点回家，一起吃火锅好不好？🍲", ts: nowMs()), live: true, from: nil)  // i18n-ignore: test / demo sample text
            }
            if let id = self?.stickers.stickers.first?.id {
                self?.receive(Message(from: from, kind: .sticker, stickerId: id, ts: nowMs()), live: true, from: nil)
            }
        }
    }
}

// MARK: Multi-pair test hooks (`PairHooks`, --demo-hooks --pair-control F): the same paths the windows and menus use.

extension AppDelegate: PairHooksHost {
    var hookPairs: PairsController { pairs }
    var hookProfileCharacter: PetCharacter { store.profileCharacter ?? config?.myCharacter ?? PetCharacter(options.role ?? .lulu) }

    func hookAdd(_ cfg: AppConfig, alias: String?) -> PairsError? {   // the 添加配对 window's onFinish
        if case .failure(let e) = addPair(cfg, alias: alias) { return e }
        return nil
    }

    func hookSetAlias(_ alias: String?, for id: String) { setPairAlias(alias, for: id) }

    func hookRemove(_ id: String, wipe: Bool, relay: Bool) {   // the 解除 dialog's answer
        performPairRemoval(id, wipeLocal: wipe, relay: relay, interactive: false)
    }

    func hookSend(_ make: (Role) -> Message) -> Bool {
        guard let role, pet != nil, !isSolo else { return false }
        send(make(role))
        return true
    }

    func hookSendTo(pair: String, _ make: (Role) -> Message) -> Bool {
        guard let role = myRole(in: pair), pet != nil, !isSolo else { return false }
        send(make(role), to: pair)
        return true
    }

    func hookExplicit(_ send: ExplicitSend) -> Bool {
        guard role != nil, pet != nil, !isSolo else { return false }
        switch send {
        case .text(let t): composeSendText(t)
        case .sticker(let id): composeSendSticker(id)
        case .heart: sendHeart()
        case .remind(let k): sendRemind(k)
        case .visit: goVisit()
        }
        return true
    }

    var hookPicker: RecipientPickerWindow? { picker }

    func hookComposeShortcut() { composeShortcut() }

    func hookReply(pair: String?, text: String) -> Bool {
        guard let item = bubble.queuedItems.last(where: { $0.message != nil && $0.pair != nil && (pair == nil || $0.pair == pair) }) else { return false }
        sendBubbleReply(text, to: item)
        return true
    }

    func hookAck() -> Int {
        var n = 0
        while bubble.isShowingSomething, n < 100 {
            bubble.dismissCurrent()
            n += 1
        }
        return n
    }

    func hookWelcomeSolo(_ cfg: AppConfig) -> Bool {
        guard let w = welcome, let finish = w.onFinish else { return false }
        finish(cfg, nil)
        w.close()
        return true
    }

    func hookEyedropDone() {
        eyedrops.markDone(EyeDrops.slotId(day: EyeDrops.dayKey(nowMs(), tz: .current), time: "08:00"))
    }

    func hookStateExtras(index: (String?) -> Int?) -> [String: Any] {
        let eyedropsTarget: String
        if let t = eyedrops.syncTarget {
            eyedropsTarget = pairs.primary.map { EyeDropsController.syncKey(for: $0.entry.config) == t } == true ? "primary" : "other"
        } else {
            eyedropsTarget = "none"
        }
        // nil visitorPair = the current pair's visitor
        let visitorPair: Any = visits.visitorState == .absent ? NSNull() : index(visits.visitorPair ?? pairs.current?.id) ?? NSNull()
        let rows = (hookPairsSubmenu?.items ?? []).filter { $0.representedObject is String }.map { ($0.state == .on ? "✓ " : "") + $0.title }
        return [
            "launch": !pairs.state.items.isEmpty ? "paired" : soloConfig != nil ? "solo" : "welcome",
            "character": hookProfileCharacter.rawValue,
            "menuRows": rows,
            "configMatchesPrimary": pairs.primary.map { store.load() == $0.entry.config } ?? false,
            "eyedropsTarget": eyedropsTarget,
            "home": visits.homeState.rawValue,
            "visitor": visits.visitorState.rawValue,
            "tripPair": index(tripPair) ?? NSNull(),
            "bubbles": bubble.queuedItems.map { ["pair": index($0.pair) ?? NSNull(), "header": $0.header] as [String: Any] },
            "outfit": outfit ?? NSNull(),
            "visitorPair": visitorPair,
            "compose": composeHookState(index: index),
            "settingsWindow": settingsWindow?.isVisible == true,
            "settingsWindowDirty": settingsWindow?.isVisible == true && settingsWindow?.session.isDirty == true,
            "settingsParked": parkedSettings != nil,
            "hotkeysRegistered": HotkeyCenter.shared.hasRegistered,
            "seatConfirmAsks": seatConfirmAsks,
            "waitingVisitors": visits.waitingPairs.map { index($0) ?? NSNull() as Any },
            "awayQueued": awayMessages.count + tripMessages.count,
            "versionLine": statusMenu.versionLineTitle ?? NSNull(),   // 叫 TA 升级 / 停用旧版本 lines
            "cutoffNotices": cutoffShown.count,
        ]
    }

    /// open, serial (panels built so far: a rebuilt panel has a higher one), draft, tab, settingsPage (the 设置 tab's
    /// page, else null), settingsDirty (its draft has unsaved edits), size ([w, h] of the panel) and fits (its frame is
    /// the content's fitting size within a point, which rounds half points: the panel followed its content), viewed
    /// (the pair 记录 shows), switcher (its bar: [{i, unread, selected}], [] with one pair) and chatTo (where the 记录
    /// chat bar sends; null = dropped). Pairs by index.
    private func composeHookState(index: (String?) -> Int?) -> [String: Any] {
        guard let c = compose, c.isVisible else {
            return ["open": false, "serial": composeSerial, "draft": "", "tab": NSNull(), "settingsPage": NSNull(),
                    "viewed": NSNull(), "switcher": [Any](), "chatTo": NSNull()]
        }
        let tab: String = switch c.currentTab {
        case .compose: "compose"
        case .history: "history"
        case .tools: "tools"
        case .settings: "settings"
        }
        let fit = c.contentView?.fittingSize
        return ["open": true, "serial": composeSerial, "draft": c.draft, "tab": tab,
                "settingsPage": c.currentTab == .settings ? c.settingsSession?.page.logName ?? NSNull() : NSNull(),
                "settingsDirty": c.settingsSession?.isDirty ?? false,
                "titleWhole": c.headerTitleWhole, "titleWidths": c.headerTitleWidths,
                "size": [Double(c.frame.width), Double(c.frame.height)],
                "fits": fit.map { abs($0.width - c.frame.width) < 1 && abs($0.height - c.frame.height) < 1 } ?? false,
                "viewed": index(c.viewedHistoryPair) ?? NSNull(),
                "switcher": c.historySwitcherRows.map { ["i": index($0.id) ?? NSNull(), "unread": $0.unread, "selected": $0.id == c.viewedHistoryPair] as [String: Any] },
                "chatTo": index(HistorySwitcher.chatTarget(viewed: c.viewedHistoryPair, ids: pairs.all.map(\.id))) ?? NSNull()]
    }

    func hookOpenHistory(pair: String?) -> Bool {
        openCompose(tab: .history, historyPair: pair)
        guard let c = compose, c.isVisible, c.currentTab == .history else { return false }
        return pair == nil || c.viewedHistoryPair == pair
    }

    func hookPickHistory(pair: String) -> Bool {
        guard let c = compose, c.isVisible else { return false }
        c.showHistory(pair: pair)
        return c.currentTab == .history && c.viewedHistoryPair == pair
    }

    func hookChatText(_ text: String) -> Bool {
        guard let c = compose, c.isVisible, c.currentTab == .history else { return false }
        c.sendChatText(text)
        return true
    }

    func hookHistoryCard(pairs batch: [String]) -> Bool {
        openCardHistory(batch)
        return compose?.isVisible == true && compose?.currentTab == .history
    }

    func hookPanelTab(_ tab: ComposeWindow.Tab, page: SettingsPage?) -> Bool {
        if compose?.isVisible != true { openCompose() }
        guard let c = compose, c.isVisible else { return false }
        if tab == .settings { c.showSettings(page: page ?? .general) } else { c.select(tab) }
        return c.currentTab == tab
    }

    func hookPanelClose() { compose?.dismiss() }
    var hookComposePanel: NSWindow? { compose?.isVisible == true ? compose : nil }

    func hookPanelAction(_ action: String, text: String) -> Bool {
        guard let c = compose, c.isVisible else { return false }
        switch action {
        case "edit", "save":
            guard let s = c.settingsSession else { return false }
            if action == "edit", text.hasPrefix("taken ") {   // the code of pair i (by index; never printed)
                guard let i = Int(text.dropFirst(6)), pairs.all.indices.contains(i) else { return false }
                s.demoUsePairCode(of: pairs.all[i].entry.config)
            } else if action == "edit" { s.demoEditDraft() } else { s.demoSave() }
        case "outside": c.outsideClick()
        case "send": c.sendFromField(text)
        default: return false
        }
        return true
    }

    func hookOpenSettings(page: SettingsPage) -> Bool {
        openSettings(page: page)
        return openSettingsSession?.page == page
    }

    func hookCloseSettings() { closeSettings() }

    func hookToolsSettingsEntry() -> Bool {
        tools.onOpenSettings?()
        return openSettingsSession?.page == .tools
    }

    func hookSettingsCharacter(_ c: PetCharacter) -> Bool {
        guard let s = openSettingsSession else { return false }
        s.demoPickCharacter(c)
        return true
    }

    func hookSettingsRecord() -> Bool {
        openSettings(page: .general)
        guard let s = openSettingsSession else { return false }
        s.demoStartRecording()
        return true
    }

    func hookSeatConfirm(_ answer: Bool?) { seatConfirmOverride = answer }

    func hookHide(_ hidden: Bool) {
        if hidden { hidePet(.untilReopened) } else { showPetAgain(reason: "hook") }
    }

    func hookFullscreen(_ on: Bool) {
        NSLog("[lulu] fullscreen %@ (hook)", on ? "on" : "off")
        fullscreenChanged(on)
    }

    func hookVisitorMaxWait(_ s: TimeInterval) {
        visits.visitorMaxWait = s
        NSLog("[lulu] visit: waiting visitors wait at most %.0f s (hook)", s)
    }

    var hookSettingsHost: NSWindow? {
        if let c = compose, c.isVisible, c.currentTab == .settings { return c }
        return settingsWindow?.isVisible == true ? settingsWindow : nil
    }

    /// The 和谁玩 submenu while it is shown (two pairs or more).
    var hookPairsSubmenu: NSMenu? { statusMenu.menu.items.first { $0.identifier?.rawValue == "pairs" && !$0.isHidden }?.submenu }

    var hookMenuAnchor: NSPoint {
        guard let r = pet?.spriteScreenRect else { return NSPoint(x: 200, y: 600) }
        return NSPoint(x: r.minX - 260, y: r.maxY + 320)
    }
}
