# 噜噜桌宠 iPhone / iPad 版（v1 原型，只在模拟器上跑过）

> 第一个 iPhone / iPad 版本，还在试用阶段：只在 Xcode 的 iOS 模拟器（iPhone 17、iPad Air 11 英寸，iOS 27）上完整测过，
> **没有上 App Store，也没有 TestFlight**（原因见下面「怎么装」）。
>
> 角色形象、动图和声音的版权归原作者所有，只供个人、非商业使用，详见 [NOTICE.md](../NOTICE.md)。

iPhone 不允许 App 浮在别的 App 上面，所以手机上的噜噜住在 **App 里** 和 **主屏幕小组件** 上：

- **App 里**：和网页版一模一样——第一次打开选「和 TA 配对」或「一个人用 / 只加群」；上面是噜噜的小世界（TA 来串门、
  送表情、叫你喝水都在这里演），下面是 传话、记录、客厅、小工具、设置、帮助。
  - **iPhone**：宠物在上、标签在下。
  - **iPad**：横着拿是左边宠物、右边面板；竖着拿是宠物一条在上、面板整宽在下。分屏（Split View）/ 台前调度里窗口变窄时
    按宽度自动换成手机的样子（模拟器里只试了横屏、竖屏，分屏没试）。
- **主屏幕小组件**（小号、中号）：TA 的噜噜穿着现在的造型（中号是我们俩一起）、TA 在不在线 / 心情（勿扰、专注）、TA 那边的
  天气、最近一条消息；两个按钮 **❤️ 发爱心**、**💧 叫 TA 喝水**。
- **通知**：TA 的消息、叫你喝水、你自己的提醒，App 在后台时弹系统通知（叫你喝水那条带「马上 / 等会儿」按钮，长按通知能看到；模拟器里只验证了按钮注册上了，没点过）。

和 Mac、Windows、Linux、Android、网页版是同一套协议：同一个配对码、同一个群都行。

## 怎么装

**现在只能在电脑上的 iOS 模拟器里跑**：我们没有 Apple 开发者账号。

- 想装到**自己的 iPhone 上**：在 Mac 上用 Xcode 打开 `ios/LuluPet.xcodeproj`，在 Signing & Capabilities 里选自己的
  Apple ID（免费的个人账号也行），插上手机运行。免费账号签的 App **7 天后失效**，要重新用 Xcode 装一次；
  小组件和 App 共用的「App Group」在免费账号下可能要换成自己的名字（`group.<你的前缀>.lulupet`，两个 entitlements 和
  `ios/Shared/LuluShared.swift` 一起改）。
- **App Store / TestFlight**：要 99 美元一年的 Apple Developer Program，而且审核大概率因为噜噜的角色形象（别人的 IP）被拒，
  暂时不打算上。

## 用起来要知道的

- **配对**：和网页版一样，配对码只存在这个 App 里；卸载 App 会清掉配对和聊天记录（TA 那边不受影响，重新配对就行）。
- **消息什么时候到**：App 开着时实时到；切到后台后还有大约半分钟在线，这期间来的消息会弹通知；**再往后 iOS 会把 App
  暂停，消息要等你下次打开 App 才收到**（噜噜中转现在还没有推送；以后接上 Apple 推送才能做到关着也收到）。
  - 想不错过：家里的 Mac / 电脑开着噜噜，TA 的消息会先在电脑上冒出来。
- **小组件上的按钮**：按下去不会马上发出去——小组件里跑不了加密和连接，所以先记下来，小组件上显示
  「⏳ 爱心：打开 App 就发出」，**下次打开 App 时自动发出**（6 小时内有效）。
- **小组件里的内容**是 App 上次开着时的样子（TA 在不在线、最近一条消息），不是实时的。
  有几个配对时跟着「和谁玩」选的那个：TA、最近一条消息和「我」（TA 在这个配对里看到的我）都是当前配对的。
- **语言**：App 和小组件上的字跟着 设置 → 语言；只有系统自己显示的两个按钮动作的标题（App Intent）跟着手机的语言，
  这是 iOS 的限制（标题在编译时就定了，读不到 App 里的选择）。
- 第一次在 设置 →「通知和活跃检测」里点「允许通知」，系统会问一次。
- 「帮助」在 App 里直接打开（不用联网）。

## 合并到 v0.35.1 之后的复测（2026-12-17，模拟器 iPhone 17 / iPad Air 11"，iOS 27.2）

配对、收消息 / 爱心 / 喝水、发消息、两个配对切换和「发给谁？」、设置、帮助、通知（后台约 30 秒内）、iPhone 横屏、iPad 竖屏 / 横屏都正常。
修了：输入框聚焦时整页被放大（输入框 16 px）、iPhone 也能横屏、横屏时面板不被灵动岛压住、版本号跟着 VERSION、App 里不再显示「离线素材」。
没验证：真推送、真机后台、小组件（没往主屏幕加）、触觉。

## 空白的宠物（2026-12-19 修）

第一次打开配对完（或「一个人用」选完）、软键盘还开着时点「开始」，页面马上重载，新页面里宠物、🍊 按钮、地面都不画
（DOM 和 canvas 都是好的，天空渐变在），要等下次启动 / 再重载才出来。模拟器上带键盘的复现 5 次里 5 次出现，不带键盘 6 次都不出现。
原因：键盘在重载过程中收起，WebKit 记的「可见区域」没更新，新页面里所有合成层都没提交；把 WKWebView 的 scrollView
偏移动 1 点再还原就会提交（改 frame 也行；`setNeedsLayout` / `setNeedsDisplay` 不行；同一个 run loop 里连续设 1 再设 0 会被合并、没用）。
修法：`WebHost.refreshCompositing()` 在 `keyboardDidHide` 和每次 `didFinish` 后 0.6 秒各做一次。复现：debug 版装好、`-devRelay` 不用，
走到「我坐哪一边」选座位、点一下配对码输入框（键盘弹出）、点「开始」，看宠物在不在。

## 还没做（v1 已知限制）

- 没有 Apple 推送（APNs）：App 关着 / 后台超过半分钟就收不到，打开才到。要中转支持推送（和网页版的 Web Push 一样的路子）。
- 小组件按钮是「排队，打开 App 再发」，不是立刻发（理由见下面维护者部分）。
- 没有灵动岛 / 实时活动（Live Activities）：下一步可以把「TA 来串门 / 叫你喝水」放到灵动岛上。
- 声音用的是网页版那套（没有 Mac 原版音效）。
- 「使用当前位置」（天气）没接 iOS 定位权限，城市请用搜索。
- 只在模拟器上测过，没在真 iPhone / iPad 上跑过。

---

## 给维护者

### 结构

```
ios/
  LuluPet.xcodeproj/          普通的 Xcode 工程（文件夹同步组：往下面三个文件夹里加 .swift 不用改工程）
  LuluPet/                    App（com.lulupet.ios，iOS / iPadOS 17+）
    LuluPetApp.swift            SwiftUI 入口；前后台切换交给 WebHost
    WebHost.swift               唯一的 WKWebView：lulupet://app/index.html、桥（`lulu` 消息通道）、帮助页的弹窗、外链去 Safari
    AssetSchemeHandler.swift    从 App 包里的 web/ 出文件（固定源 lulupet://app，localStorage / IndexedDB 一直在）
    Notifier.swift              网页的通知 → 本地通知（按钮 = 通知动作；点 / 按钮 / 划掉 → 网页的 notify.onAction）
    WidgetFeed.swift            网页给的快照 → App Group；从精灵表裁出两只宠物的静止图
    DevConsole.swift            只在 debug 版：测试脚本往 Documents/dev-eval.js 写 JS，App 跑完把结果写到 dev-eval.out
    Assets.xcassets             App 图标（web/icons 放大）
  LuluWidget/                 小组件扩展（com.lulupet.ios.widget）：小号 + 中号，两个 App Intent 按钮
  Shared/LuluShared.swift     App 和小组件都编进去：App Group 路径、快照格式、按钮队列（actions.json）
  renderer/
    ios-early.js                在网页版之前跑（WKUserScript，document start）：把 `lulu` 通道包成 window.luluDesktop
                                （platform "ios"、groupDevicePrefix "ios-"），Notification 权限接到 iOS，小组件按钮的队列
    ios.css                     安全区、iPad 竖屏上下排、去掉浏览器才有的「安装 / 桌宠小窗 / 置顶小窗」
  Config/                     两个 Info.plist（小组件的 NSExtension）、两个 entitlements（App Group group.com.lulupet.ios）
scripts/ios_bundle_web.sh     Xcode 的 Run Script：把仓库的 web/（不是拷一份进 ios/）+ ios/renderer 放进 LuluPet.app/web
scripts/ios_build.sh          命令行打包（模拟器）→ dist/ios/LuluPet.app
```

**为什么用 WKWebView**：和 Android、Windows 一样，宠物、串门、泡泡、客厅、加密、中转连接全在 `web/` 里，不分叉。
`lulupet://` 是 WKURLSchemeHandler 的自定义 scheme，WebKit 把它当安全上下文：ES modules、WebCrypto（端到端加密）、
WebSocket 到中转都照常；网页自己的 CSP（`'self'`）不用改。WKWebView 里没有 Service Worker，`sw.js` 不打进包。

**网页版这边的改动（很小，只在桥存在时生效）**

- `web/js/ui/notify.js`：`supported()` 有桥的 `notify()` 就够（WKWebView 没有 Service Worker）。
- `web/js/ui/settings-tab.js`：版本行「iOS 版 v…」。
- `web/js/ui/native-snapshot.js`（新）+ `web/js/app.js` 的 `feedWidget()`：只有桥上有 `widgetSnapshot` 时才算快照
  （我和 TA 的角色 / 造型、TA 的名字、在线 / 心情、城市 / 天气、最近一条消息），400 ms 合并一次。
- `web/js/core/group-seat.js`、`web/js/ui/lounge/group-feature.js`：和 Android 分支**一字不差**的两处（桥的
  `groupDevicePrefix`、`loungeInOwnWindow`），合并时不会冲突。
- `web/tests/ios.test.mjs` 钉住这些和 ios-early.js 依赖的网页细节（`window.__luluAct`、`#ta-line`、`#conn[data-tone]`）。

**桥（window.luluDesktop，ios-early.js）**：`isDesktop: true`、`platform: "ios"`、`groupDevicePrefix: "ios-"`、`version`、
`notify` / `closeNotification` / `onNotification`、`openExternal`（帮助页 → App 里的弹窗；别的链接 → Safari）、`copyText`、
`widgetSnapshot`。没有 `openLounge` / `popupMenu` / `getSystemIdleSeconds`：客厅在标签里，菜单用网页自己的。

### 小组件按钮：为什么是「排队」而不是在小组件里直接发

评估过在 App Intent 里直接发到噜噜中转（用仓库里 Swift 的 `LuluCore` / `LuluSync`：AES-GCM + HKDF 的信封、中转的 REST 写入）。
没做，因为不干净：

1. 配对码（= 加密钥匙）现在只在网页的 localStorage 里；小组件要发就得把它导出到 App Group 的共享文件里，多一份钥匙。
2. `Package.swift` 现在只有 macOS 平台、没有 library 产品；要给 iOS 用得改 Mac 的包（加 `.iOS(.v17)` 和两个 library），
   还要确认 LuluSync 里的 URLSession / WebSocket 代码在小组件扩展的内存、时间限制里跑得完。
3. 发出去的消息要和网页发的一模一样（座位、造型、`trip`、ack 规则），否则两边的「记录」对不上；网页那边也要能看到
   「小组件替我发了一条」。

所以 v1：按钮把 `heart` / `water` 写进 App Group 的 `actions.json`（最多 10 条，6 小时过期），小组件显示「⏳ 打开 App 就发出」；
App 回到前台、网页连上以后，ios-early.js 取出来逐条调用网页自己的 `window.__luluAct`（和点「❤️ 爱心」「💧 喝水」完全一样）。
下一步要做「直接发」，按上面三点：先给 Package.swift 加 iOS library，再在 Keychain 共享组里放配对码，最后复用 `FirebaseClient.send`。

### 通知

网页只在 `document.hidden` 时调 `notify()`。App 切到后台时 WebHost 申请 `beginBackgroundTask`，实测网页还能跑约 25–30 秒
（模拟器上每 2–3 秒一次的计时器照常），这期间来的消息变成本地通知（实测：Mac 发的「想你了」和「叫你喝水」在后台弹出）。
之后 iOS 暂停整个 App；没有 APNs，消息等下次打开（网页自己的 backlog / 「你不在的时候，TA 来过～」卡片）。
按钮：每组按钮一个通知分类（`lulu.now=马上|later=等会儿` 这样），第一次用到时注册；`customDismissAction` 让「划掉」也回到网页（= `close`）。

### 打包、在模拟器上测

```sh
scripts/ios_build.sh                 # 先跑网页测试，再 xcodebuild（Debug，模拟器）→ dist/ios/LuluPet.app + manifest.txt
scripts/ios_build.sh --release       # Release（没有开发开关）
```

需要 Xcode（这台 Mac 上是 Xcode 27.2）。工程是手写的 `project.pbxproj`（objectVersion 77，文件夹同步组），`xcodebuild` 直接能用，
scheme 由 Xcode 自动生成。签名：模拟器用 ad-hoc（`CODE_SIGN_IDENTITY=-`），entitlements 照样写进二进制，App Group 在模拟器里可用。

```sh
node relay/node/server.mjs --mode hosted --port 18793 &        # 本机中转（不要连线上的）
xcrun simctl boot "iPhone 17"; xcrun simctl boot "iPad Air 11-inch (M4)"
xcrun simctl install booted dist/ios/LuluPet.app
xcrun simctl launch <设备> com.lulupet.ios -devRelay http://127.0.0.1:18793   # 只有 debug 版认 -devRelay
# 模拟器访问 Mac 的 127.0.0.1 就是 Mac 本机，不用转发
```

Mac 那一边：`.build/debug/LuluPet --offscreen --profile tmp-ios-… --relay-url http://127.0.0.1:18793`，
`defaults write lulupet.tmp-ios-… config -data <hex>` 填同一个 `R1-` 配对码（另一个座位），`soundEnabled=false`、`autoHideFullscreen=false`；
`--auto-send "text:你好@8,remind:water@20"` 让 Mac 发消息，`--demo-hooks --group-control FILE` 建群 / 在群里说话。

**在页面里跑 JS（debug 版）**：

```sh
D=$(xcrun simctl get_app_container <设备> com.lulupet.ios data)
echo 'return document.getElementById("ta-line").textContent' > "$D/Documents/dev-eval.js"
sleep 1.5; cat "$D/Documents/dev-eval.out"
```

网页的 console.warn / error 在系统日志里：`xcrun simctl spawn <设备> log show --last 5m --predicate 'eventMessage CONTAINS "[lulu]"'`。
App Group 里的东西：`xcrun simctl get_app_container <设备> com.lulupet.ios group.com.lulupet.ios`（widget.json、pet-*.png、actions.json）。
Safari → 开发 → 模拟器 也能直接调试页面（debug 版 `isInspectable`）。

### 设备 id

配对里照旧 `web-…`（Mac 的座位冲突只放过 `web-`）；群里是 `ios-…`（桥的 `groupDevicePrefix`）。见
[docs/upgrade-compat.md](../docs/upgrade-compat.md) §35。

### 下一步

1. APNs 推送：中转在有新消息时给 iOS 设备发一条只带「有新消息」的静默推送（内容仍然端到端加密），App 被唤醒后取消息、弹通知。
2. 小组件直接发（上面三点）。
3. 灵动岛 / 实时活动：TA 来串门、番茄钟倒计时。
4. 真机测试（免费账号，7 天）：后台时长、通知、内存（WKWebView 解码精灵表的内存）。
