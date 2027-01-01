# 升级兼容约定（Upgrade compatibility）

我们会不断发新版本，两个人不一定同时升级。**硬性要求：升级后所有聊天记录必须原样保留。**
下面这些东西一旦改了，老数据就会丢或者新老版本互相看不懂，所以**永远不要改**，只能按规则"加"。

> English summary: the identifiers below are frozen. Data formats are additive-only; an older app must
> tolerate data written by a newer one; a migration never deletes local history or remote data.

## 1. 不能改的标识（Frozen identities）

| 东西 | 值 | 为什么不能改 |
|---|---|---|
| Bundle ID | `com.lulupet.app`（`scripts/build_app.sh`） | macOS 按它认 App：UserDefaults 默认域、"仍要打开"授权都跟它绑定 |
| App 名 / 可执行文件 | `LuluPet.app` / `Contents/MacOS/LuluPet` | 覆盖安装时替换同一个 App |
| UserDefaults 域 | 无 `--profile`：App 的标准域（打包后即 `com.lulupet.app`）；有 `--profile X`：`lulupet.X` | 配置存在这里 |
| UserDefaults 键 | `config`（`AppConfig` 的 JSON：`role` / `pairCode` / `databaseURL`；v0.11 起可选 `mode`（`solo` / `couple` / `friend`，缺省 = `couple`）和 `character`（`lulu` / `lumei`，缺省 = 和 `role` 同名的角色）） | 身份、配对码、数据库地址。`role` 从 v0.11 起的含义是**座位**（A = lulu，B = lumei），取值和 Firebase 路径不变；画哪个角色看 `character`。`mode` / `character` 为 nil 时不写进 JSON；读到不认识的值当作 nil（整个 config 仍可读）。`solo` 模式下 `pairCode` / `databaseURL` 照常保留，切回情侣 / 朋友不用重填；`isComplete`：solo = 永远完整，其余规则不变。老版本忽略这两个字段（照情侣处理） |
| | `lastReadTs`（Int64 毫秒，已读游标） | 改了会重复弹出旧消息或漏掉消息 |
| | `petOrigin`（`NSStringFromPoint`，桌宠窗口位置） | 位置记忆 |
| | `schemaVersion`（Int，缺省 = 1） | 本地数据迁移进度 |
| | `pinnedOutfit`（字典 `{角色 rawValue: 造型名}`，例如 `{"lumei": "lace"}`；缺省 = 没固定） | "固定这套造型"：固定后不自动换装，下次启动还原这套。v0.5：固定的造型已经不存在（v0.4 的 `bow`）时，改成固定该角色的默认造型（`lace`）；固定的节日造型过了季节也照样保留 |
| | `hotkeyToggle`（v0.4，`Shortcut` 的 JSON：`keyCode`（macOS 虚拟键码）/ `modifiers`（位：1=⌃ 2=⌥ 4=⇧ 8=⌘）/ `key`（显示用，如 `"L"`）；缺省 = ⌃⌥L） | 显示 / 隐藏桌宠的全局快捷键 |
| | `hotkeyCompose`（v0.4，同上；缺省 = ⌃⌥M） | 打开传话面板的全局快捷键 |
| | `autoHideFullscreen`（v0.4，Bool；缺省 = true） | 全屏时自动隐藏 |
| | `alwaysOnTopFullscreen`（PR #3，Bool；缺省 = false） | 始终显示在全屏应用上层（见第 21 节）。老版本忽略 |
| | `soundEnabled`（v0.5，Bool；缺省 = 开，即 `SoundDefaults.enabled`） | 声音开 / 关 |
| | `soundVolume`（v0.5，Double 0…1；缺省 = 0.25，菜单"小 / 中 / 大" = 0.25 / 0.5 / 0.8） | 音量 |
| | `bgmEnabled`（v0.5，Bool；缺省 = 关） | 背景音乐（只在启动时放一首，不循环） |
| | `showInDock`（v0.6.3，Bool；缺省 = 关） | 在程序坞中显示图标 |
| | `hotkeyQuit`（v0.7，`Shortcut` 的 JSON，格式同 `hotkeyToggle`；缺省 = ⌃⌥Q） | 退出噜噜桌宠的全局快捷键（和 🍊 → 退出 一样会先通知对方下线） |
| | `petScale`（v0.7，Double；缺省 = 1.0；读写时都限制在 0.6…1.6，写入时保留两位小数） | 桌宠大小（菜单"大小"：小 0.75 / 标准 1.0 / 大 1.3，或拖右下角的小圆点）。本机桌面上的主宠、来串门的 TA、合体动画、特效和站位间距都按它缩放。老版本忽略这个键（显示标准大小） |
| | `dndUntil`（v0.8，Double，Unix 秒；`0` = 直到我关掉；**缺省 = 勿扰关着**） | 勿扰模式结束时间。重启后还开着；已经过了的在启动时自动结束（并记进 `dndLog`）。老版本忽略（不勿扰） |
| | `dndMood`（v0.8，String：`angry` / `busy` / `resting` / `unsaid`；缺省或不认识 = `unsaid` 🤐 不说原因） | 勿扰的心情；关掉勿扰后也保留，是菜单里「心情」的选择 |
| | `dndSince`（v0.8，Double，Unix 秒；只在勿扰开着时存在） | 这次勿扰从什么时候开始（给「记录」里的分隔线用） |
| | `dndLog`（v0.8，JSON 数组 `[{"start": 毫秒, "end": 毫秒, "mood": "angry"}]`，旧的在前，最多 500 条；坏数据 = 空） | 结束了的勿扰时段，「记录」里显示成「😤 勿扰中 14:05–15:10」分隔线 |
| | `outfitHistory`（v0.8，字典 `{角色 rawValue: [造型名]}`，最近的在前，每个角色最多 10 个；缺省 = 空） | 「换回上一个」的造型栈。换个造型 / 定时换装 / 选择造型时把离开的那套压进去，换回上一个时弹出；已经不存在的造型名弹出时跳过 |
| | `toolsSettings`（v0.10，JSON `{"pomodoro": {"focus": 1500, "shortBreak": 300, "longBreak": 900, "roundsPerLong": 4}, "waterEnabled": false, "standEnabled": false, "waterInterval": 3600, "standInterval": 2700}`，单位秒；缺省 / 坏数据 = 这些默认值，提醒默认关） | 小工具设置。缺的键用默认值，不认识的键忽略。老版本忽略这个键 |
| | `pomodoroState`（v0.10，JSON `{"phase": "idle\|focus\|shortBreak\|longBreak", "until": Unix 秒（暂停时没有）, "pausedRemaining": 秒（只在暂停时有）, "completedFocus": 本轮已完成的专注次数}`；缺省 = idle） | 番茄钟进度，重启后从这里恢复（`until` 是 wall clock，睡眠期间照常走，醒来后只推进一步）。老版本忽略 |
| | `waterLog`（v0.10，JSON `{"day": "yyyy-MM-dd"（本地日期）, "cups": 杯数}`；缺省 = 空，跨天读成 0） | 今天喝了几杯 |
| | `reminder.water` / `reminder.stand`（v0.10，JSON `{"interval", "activeSeconds", "lastTick", "snoozeUntil", "showing"}`，秒 / Unix 秒；没存过 = 按设置新建） | 喝水 / 站立提醒的累计活跃时间和「等会儿」状态 |
| | `customReminders`（PR #5，JSON 数组 `[{"id": UUID 字符串, "title", "schedule": {"interval": {"minutes": 45}} 或 {"daily": {"minutes": [600, 960]}}, "anchor"?, "snoozeUntil"?}]`，时间是 Swift `Date` 的默认编码（2001-01-01 起的秒数，**不是** Unix 秒）；缺省 / 坏数据 = 空） | 自定义提醒。没有 `anchor` = 暂停。v0.30 起是「我的设备间同步」的本地缓存，多了可选的 `updatedAt`（`Date`）/ `device`，`anchor` 改成固定的起点。见第 34、41 节 |
| | `deviceId`（v0.11，String，UUID；第一次读取时生成并保存，每台机器 / 每个 profile 一个） | 发布在 presence 的 `device` 里，用来分辨两台机器是不是占了同一个座位（`SeatClash`）。老版本忽略这个键 |
| | `upgradeNudgedFor`（v0.11.2，String，如 `"0.12.0"`；缺省 = 没提醒过） | 我已经被"TA 升级了"气泡提醒过的那个对方版本（`UpgradeNudge`）：同一个对方版本只弹一次，对方升到更高版本才再弹。老版本忽略这个键 |
| | `upgradePingSent`（v0.15.5，String，如 `"0.15.5"`；缺省 = 没叫过） | 我上一次点「📣 叫 TA 升级」时自己的版本（`UpgradePing`）：同一个版本只叫一次，自己再升级后才能再叫。老版本忽略这个键 |
| | `whatsNewSeen`（v0.13，String，如 `"0.13.0"`；缺省 = 没看过） | 最近一次看过更新日志的版本。启动时：没有这个键又没有配置 = 新用户，直接记成当前版本、不弹卡片；没有这个键但已有配置 = 从 0.12.2 及以前升级上来的老用户，弹「升级到 vX 啦」卡片（只汇总最新一条）。老版本忽略这个键 |
| | `setupTodoDismissed`（v0.13，字符串数组，如 `["city","reminders"]`；缺省 = 空） | 「待设置」里点了「不用了」的项（`city` / `weatherWidget`（v0.13.3 起不再出现） / `reminders` / `partnerUpgrade`），永远不再出现；欢迎窗走完时会写入 `city` 和 `reminders`。老版本忽略 |
| | `updateLastCheck`（v0.14，Double，Unix 秒；缺省 = 从没检查过） | 一天一次自动检查更新的上次时间（失败的检查也算一次，断网不会连环重试）。读不到就当作该检查了 |
| | `updateSkipped`（v0.14，String，如 `"0.14.0"`；缺省 = 没跳过） | 在新版本卡片上点了「以后再说」的版本。只有自动检查对它保持安静；手动「检查更新」照常提示，更新的版本也照常提示 |
| | `stickerFavorites`（v0.15，**已弃用（v0.15.2 起不再写、也不再用于显示）**：只在 v0.15.2 第一次运行时读一次，用来给 `stickerQuickBar` 打底；键仍可读、不会删。字符串数组，用户自己加入「常用」的表情 id，按加入顺序；缺省 = 没改过 = 用原来的 24 个：`StickerPanel.defaultFavorites`；最多 24 个，读时去重、不认识 / 当前模式隐藏的 id 跳过但**不删**） | 传话面板「常用」那一排（第一次右键加入 / 移出时才写入，起点是默认的 24 个）。老版本忽略这个键 |
| | `stickerRecent`（v0.15，JSON 字典 `{表情 id: 最近一次发送 / 演出的 Unix 毫秒}`，最多 200 条，满了删最旧的；缺省 / 坏数据 = 空） | 「常用」按它排序：用过的在前（最近的最前），没用过的保持加入顺序。只记使用时间，不会因此把表情加进常用。老版本忽略 |
| | `stickerQuickBar`（v0.15.2，字符串数组，快捷栏的表情 id，按用户排的顺序，最多 8 个；缺省 = 还没初始化）| 传话面板最上面那一排。**第一次运行 v0.15.2 时初始化**：`stickerFavorites` 被改过（和默认的 24 个不一样）就取它的前几个，剩下的格子用发得最多的表情补，再按默认顺序补满。读时去重、不认识的 id 跳过但**不删**；朋友模式隐藏的亲密表情留在里面（只是不显示）。老版本忽略这个键 |
| | `stickerSendCounts`（v0.15.2，JSON 字典 `{表情 id: 我发出 / 演出的次数}`；缺省 = 还没建）| 「常用」按它排序（次数多的在前，一样多的按 `stickerRecent` 最近的在前，再按默认顺序）。第一次运行时从 `history.jsonl` 里我自己发的表情消息（`from` = 我的座位、`kind` = sticker）数一遍建出来，之后每发一次 +1，不再重新扫描；一个人模式里「演一个」也算。坏数据 / 缺省 = 重新数。老版本忽略 |
| | `myPlace`（v0.12，`WeatherPlace` 的 JSON：`{"name", "admin"?, "country"?, "latitude", "longitude", "timezone"}`；经纬度保留两位小数，读取时也会取整；缺省 / 坏数据 = 没设城市） | 我的城市。设了才会查天气，也才会发布到 presence 的 `place`。老版本忽略这个键 |
| | `weatherWidget`（v0.12，JSON `{"enabled": Bool, "x": Double?, "y": Double?}`；缺省 / 坏数据 = 关闭、没拖动过） | **已弃用（v0.13.3 起不再使用）**：v0.12 桌面天气小组件的开关和位置。v0.13.3 去掉了小组件（天气改在传话面板里），键仍可读、不会删，也不再写。老版本忽略 |
| | `weatherCache`（v0.12，JSON `{"<纬度两位>,<经度两位>": WeatherSnapshot}`，最多 8 个地点，满了删最旧的；坏数据 = 空） | 每个地点最近一次成功的天气（失败时保留旧数据，显示「x 分钟前」）。老版本忽略 |
| | `myPlaceAuto`（v0.14.1，Bool；缺省 = false；关掉时直接删除这个键） | 「使用我现在的位置」开关：`true` 表示 `myPlace` 是自动定位出来的。手动选 / 清除城市会把它删掉。老版本忽略这个键（`myPlace` 仍是一个普通城市，老版本照常用） |
| | `nwsLookups`（v0.14.1，JSON `{"<纬度两位>,<经度两位>": {"isUS": Bool, "stations": [{"id", "latitude", "longitude"}], "checkedAt": Unix 秒}}`，最多 8 个地点；坏数据 = 空） | 美国气象局 `/points` → 附近气象站的查询结果缓存（7 天；`isUS: false` = 不在美国，同样缓存 7 天）。单独一个键，不改 `weatherCache` 的格式。老版本忽略 |
| （不存） | "隐藏到几点"**故意不保存**：重启 App 一定重新显示 | v0.4 |
| 本地聊天记录 | `~/Library/Application Support/LuluPet/<profile 或 default>/history.jsonl` | 所有历史消息 |
| Firebase 路径 | `/pairs/{pairCode}/messages/{pushId}`、`/pairs/{pairCode}/presence/{lulu\|lumei}/lastSeen` | 两个人共用的数据 |
| presence 字段 | `/pairs/{pairCode}/presence/{role}` = `{"lastSeen": 毫秒, "dnd": {"mood": "angry", "until": 毫秒或 0}}`：`dnd`（v0.8，可选）只在勿扰开着时写，`until` = 0 表示直到手动关掉，`mood` 同 `dndMood`（不认识的心情显示成"TA 勿扰中"，不带原因） | 老版本只读 `presence/{role}/lastSeen`，所以看不到勿扰、照常送达（新版本收到后照样攒着）；老版本心跳 PUT 整个对象时没有 `dnd`，新版本读到就是"没开勿扰"。v0.8 读整个 `presence/{role}` 对象，缺 `dnd` = 没开 。v0.10 再加可选 `focus`：`{"phase": "focus", "until": 毫秒}`，只在番茄钟专注中（没暂停）写，`until` 的单位和 `dnd.until` 一样是 Unix 毫秒；老版本整个对象 PUT 时没有 `focus` = 没在专注，老版本读 presence 时忽略 `focus`；新版本读到已过 `until` 的 `focus` 当作没有，缺 `phase` 当 `"focus"`，`until` 不是数字就整个忽略。清楚下线（`lastSeen: 0`）时不写 `focus`。v0.11 再加可选 `character`（`lulu` / `lumei`：对方画的是哪个角色）、`mode`（`solo` / `couple` / `friend`）、`device`（对方这台机器的 `deviceId`）：缺省 = 老客户端 / 没发布，新版本分别按「对方座位同名角色」「情侣」「不算座位冲突」处理；不认识的值读成缺省；老版本整个对象 PUT 时没有它们，老版本读 presence 时忽略它们。v0.11.2 再加可选 `app`（字符串，对方的 App 版本，如 `"0.11.2"` = `CFBundleShortVersionString`；不在 App 包里运行（`swift run`）时不写）：缺省 = 老客户端 / 未知，不提醒也不被提醒；解析不了的字符串当作未知（`AppVersion`）；心跳和下线（`lastSeen: 0`）都带它；老版本整个对象 PUT 时没有 `app`，读 presence 时忽略它。我方座位的 presence 在线（`lastSeen` 在 75 秒以内）而且 `device` 不是本机 = 座位冲突（`SeatClash.detect`），`device` 缺省不算冲突。v0.14.2 再加可选 `outfit` / `pose`（见第 12 节）。读取方式：只在启动时和之后每约 3 分钟读一次自己的座位（在那一轮心跳 PUT 之前读，否则读到的只是自己刚写的），连续两次读到才报冲突、连续两次读不到才算解除（`SeatClashMonitor`） |
| 消息字段 | `from`（`lulu`/`lumei`）、`kind`（`text`/`sticker`/`poke`/`visit`（v0.2 起）/…）、`text`、`stickerId`、`ts`（Unix 毫秒）、`v`（可选，缺省 = 1）、`outfit`（v0.5，可选字符串：发送时自己桌宠穿的造型名，如 `"bear"`；缺省 = 不知道）、`trip`（v0.6，可选字符串：`"deliver"` = 发送时自己的桌宠真的跑出去送了，`"local"` = 没跑（和来访的 TA 就地见面 / 桌宠已经在外面 / 对方离线跑到边上就回来了）；缺省或不认识的值 = `"deliver"`） | 老消息就是这样存的。`outfit`：v0.4 及更早的版本收到后放进 `extra` 原样保留、界面忽略；v0.5 收到时访客穿这套（本机没有这套就穿对方角色的默认造型）。`trip`：v0.5 及更早的版本收到后放进 `extra` 原样保留、界面忽略；v0.6 用它判断两边是不是同时出门（见 visits-design §12），老版本发来的消息没有 `trip`，按 `"deliver"` 处理 ；`remind`（v0.10，可选字符串，只在 `kind: "remind"` 的消息上：`"water"` / `"stand"`，不认识的值 = 没有这个提醒类型，但原样保留）、`ackOf`（v0.10，可选字符串：这条 remind 是对哪条提醒（push id）的回执「TA 喝啦 / TA 站起来啦」；缺省 = 是一条新的提醒）。老版本（< v0.10）收到时 `remind` / `ackOf` 放进 `extra` 原样保留；`character`（v0.11，可选字符串 `lulu` / `lumei`：发送方的桌宠画的是哪个角色；缺省 = 不知道，按发送方座位同名角色）：v0.10 及更早的版本收到后放进 `extra` 原样保留、界面忽略（会按座位画角色，对方升级后就对了）；v0.11 读到不认识的值时 `Message.character` 为 nil，原始字符串留在 `extra["character"]` 里写历史时原样写回 |
| 本地专用字段 | 历史文件里额外的 `id`（push id）和 `localId`（发送时的本地 id），不会上传 | 去重 |
| 身份取值 | `lulu` / `lumei` | 写在 `config` 和每条消息的 `from` 里 |
| 配对码格式 | 24 位，字符表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（去掉 0/O/1/I） | 也是 Firebase 路径；规则要求长度 ≥ 24 |

## 2. 规则（Rules）

1. **字段只增不改（additive only）**：可以给消息 / 配置加新的**可选**字段；不能改名、不能删、不能改类型或单位
   （比如 `ts` 永远是毫秒整数）。新增字段在解码时必须可缺省（`decodeIfPresent` / 有默认值）。
2. **老版本必须能容忍新数据**：
   - 不认识的 `kind`（比如将来的 `voice`）不会被丢掉：解码为 `.unknown("voice")`，原样存进历史，
     气泡里显示"［新版本消息，请升级噜噜桌宠查看］"。
   - 不认识的字段保存在 `Message.extra` 里，写历史时原样写回，界面忽略。
   - 所以新版本加新消息类型时，**老版本也会照常记录**，等升级后就能正常显示。
3. **`v`（schema version）**：发送时写 `v: 1`；没有 `v` 视为 1。只有当旧客户端**必须**区别对待时才升 `v`，
   并且仍然要遵守第 1 条。
4. **本地历史只追加**：`history.jsonl` 永远不重写、不截断、不删除（包括迁移时）。崩溃留下的半行会被跳过。
   启动后第一次连上时，会从 Firebase 拉一次完整消息列表合并进来（按 id 去重），
   所以新装、换电脑、文件丢了都能恢复。
5. **迁移不删远端数据**：`ConfigStore.migrations` 按版本号顺序执行（`schemaVersion` 记录进度），
   迁移只能新增或转换**本地**数据；**绝不**删除或改写 Firebase 上的消息。
6. **Firebase 规则**只要求 `from` / `kind` / `ts`；不要加"禁止未知字段"的校验（见 firebase-setup.md）。

## 3. 发版本（Versioning）

- 版本号只在一个地方：仓库根目录的 `VERSION`（例如 `0.1.0`），`scripts/build_app.sh` 把它写进
  `CFBundleShortVersionString`。每次要发给对方前改一下这个文件。
- `CFBundleVersion`（构建号）= `git rev-list --count HEAD`，自动递增——发版前先提交。
- 升级方法：v0.14 起可以在 App 里点「检查更新…」一键更新（见第 10 节，发布到 GitHub Releases，资产名 `LuluPet.zip`）；也可以把新的 `LuluPet.app` 拖进"应用程序"覆盖旧的。配置和聊天记录都不在 App 包里，不受影响。

## 4. 加新东西时的检查清单（Checklist）

- [ ] 新字段是可选的吗？老版本收到它会怎样？（应该：忽略但保留）
- [ ] 新 `kind`：老版本会显示"请升级"的提示，这可以接受吗？
- [ ] 没有改动第 1 节表格里的任何名字、路径、键
- [ ] 需要迁移本地数据？往 `ConfigStore.migrations` 追加一条，版本号 +1，写测试
- [ ] `swift run LuluCoreTests` 里"today's payloads decode"之类的兼容测试仍然通过（不要改 fixture 去迁就新代码）

## 5. 资源清单字段（assets/*.json → Resources，v0.9）

这些是随 App 打包的清单，不是用户数据，但同样**只增不改**：老字段含义不变，新字段都是可选的，缺省 = 以前的行为。

| 清单 | 新字段（v0.9） | 说明 |
|---|---|---|
| `sounds.json` | 列表项可以是对象 `{"file": "v4/S01.m4a", "visitor": "lulu"}`（也可单个对象当值） | 只在"这件事说的是噜噜 / 噜妹"时才放这个文件：arrive = 来访的那只，goVisit / goBack = 自己的桌宠。纯字符串仍表示中性（谁都放）。`visitor` 不是 `lulu` / `lumei` 时当中性。老版本解析时会跳过对象项（只丢这几条声音，其余照常） |
| `couples.json` | `"sound": "<sounds.json 的键>"` | 绑定到这个合体动画的声音：播这个动画时替换 `SoundEvent.forCouple` 的类别声音（顺序：reactions.json 的 `sound` → 动画绑定声音 → 贴纸内置声音 → 类别声音；该键没有声音文件就落到下一个） |
| | `"heightFactor": 0.7` | 半身动画画得小一点（占桌宠高度的比例，0.3…1.5，缺省 1）。写进 `Couples/<name>/meta.json` |
| `reactions.json` 的访客动画条目 / `sprites.json` 的 fidgets / stay | `"sound": "<sounds.json 的键>"` | 动画开始时放的声音（写进造型的 `clips.json` / `fidgets.json` 条目），配音和画面对齐 |
| `reactions.json` | 伪条目 `"click"`：`{"visitor": {"lulu": [...]}}` | 单击桌宠时有 `ReactionTable.clickChance`（20%）的概率播这里的搞笑动画，代替普通 react |
| `sounds.json` | 新的自定义键（`hug_missyou` / `comfort_missyou` / `angry_hmph` / `sleep_snore` / `lulu_comein`） | 只被上面的 `"sound"` 引用，不是事件。当时还有一个 `dance_lalala`（`dance` 合体动画的“啦啦啦”），2026-12 声音审听后删掉了：`dance` 不再绑定声音，改放类别声音 `happy`。声音文件随 App 打包、两边各放各的，删掉一个键不影响和旧版本互通 |
| `changelog.json`（v0.13） | `[{"version": "0.12.2", "date": "2026-10-07", "items": ["…"]}]` | 只读资源，构建时从 `assets/changelog.json` 复制成 `Resources/changelog.json`；字段只增不改，读不出来 = 空日志，不弹卡片 |

新增 / 改动的 `couples.json` 键名（`sleep` / `cuddle_bed` / `coldwar` / `makeup` / `comfort` / `hug_bed` / `sniff` / `bite` / `shout` / `lean`）只增不删；`reactions.json` 里引用了不存在的合体动画时，构建会警告、运行时从池里跳过。

## 6. 个人小工具（v0.10）

- **新消息类型 `kind: "remind"`**（「叫 TA 喝水 / 起来动动」）。老版本（< v0.10）不认识这个 kind，按第 2 节规则解码成 `.unknown("remind")`，实际行为（读代码得出）：
  - 照常存进本地历史（`remind` / `ackOf` 在 `extra` 里原样写回）；「记录」里显示成灰色的「［新版本消息］」；
  - 桌面上：来访的 TA 照样跑过来（走默认的串门动画，因为 `reactions.json` 没有 `remind` 这个键就落到 `default`），气泡显示「［新版本消息，请升级噜噜桌宠查看］」，要点掉才离开；
  - 「离开期间」汇总里算作"其它消息"（v0.10 起 `.remind` 暂时同样算进 `unknown`）；
  - **回执（带 `ackOf` 的 remind）对老版本也是一条这样的未知消息**：会再来一次访客 + 升级提示。可以接受，升级后就正常。
  - 所以老版本不会丢消息也不会崩，只是看不懂提醒内容、也不会有"喝了 / 等会儿"按钮。
- **v0.14.4 回话（马上 / 等会儿 / 终于做到了）**：`Message` 新增可选字段 `answer`（`"now"` / `"later"`）和 `late`（布尔，只在 `now` 上）。三种编码（`RemindReply`）：
  - 马上：`{kind:"remind", remind:"water", ackOf:<id>, answer:"now"}`，就是 v0.10 的回执加一个字段；老版本（v0.10–v0.14.3）照常显示「TA 喝啦」，这是对的。缺 `answer` 的回执 = `now`。
  - 等会儿：`{kind:"remind", remind:"water.later", ackOf:<id>, answer:"later"}`。`remind` 的值**故意不是** `ReminderKind`（`water` / `stand` 之外），老版本的规则是 `isRemindAck(m) && m.remind != nil` 才冒「TA 喝啦」（读 v0.10 `55a7f90` 到 v0.14.3 的 `receive`），`m.remind` 为 nil 所以不会冒；不会再被当成"新提醒"弹按钮（`bubbleItem` 在 `ackOf != nil` 时返回 nil）。残留的老版本表现：和别的回执一样会有一次没有气泡的访客串门，「记录」里显示成「［新版本消息］」，「离开期间」汇总算「新版本消息」。可以接受，升级后正常。没有选新的 `kind`：新 kind 在老版本会弹「请升级」气泡，更吵。
  - 终于做到了：`now` 回执 + `late: true`，老版本显示「TA 喝啦」，也是对的。
  - `remind` 的取值规则补充：`<kind>.later` 只用在回话上，`water` / `stand` 本身的含义不变；新版本读到 `<不认识的 kind>.later` = 不是回话（沿用「新版本消息」）。
  - 本地键 `remindSnooze.water` / `remindSnooze.stand`（JSON `{"ackOf", "at"}`，`at` 是 Unix 秒；缺省 = 没有）：记住当前「等会儿」是回应 TA 的哪条提醒，用于 2 小时内在本地再次提醒上点「喝了 / 好的」时发「终于做到了」。纯加，老版本忽略。隐藏测试参数 `--demo-snooze-delay S`。
  - 「离开期间」汇总：`later` 回话单独一行「⏰ TA 说等会儿」，`now` / 终于做到了算「TA 回应了提醒」。
- `Message.Kind.remind` 的 `rawValue` 永远是 `"remind"`；`remind` 字段的取值只增不改（现有 `water` / `stand`）。
- 对方在专注（`presence.focus` 有效）时，发送方把东西"先放在 TA 那儿"；消息本身照常写进 Firebase，不影响老版本。
- 新的 `HousekeepingTask`（`pomodoro` wall clock，`water` / `stand` monotonic）只是 app 内部的计时挂点，不涉及数据格式。
- **v0.10 partner（Task 3）：** `reactions.json` 新增 `remind_water` / `remind_stand` 两个键（只增）；v0.10 收到 remind 时按它们挑访客片段。回执（`ackOf`）不串门，只在自家宠物冒小气泡。对方专注（`presence.focus` 有效且在线）时，发送方的消息照发但宠物只跑出去再回来（同勿扰）；接收方自己专注时，来访先攒着，专注结束后用「你专注的时候，TA来过～」卡片汇总（remind 在卡片里是「💧 叫你喝水 ×N」等行，不再算「新版本消息」）。没有新的 UserDefaults 键。

## 7. 三种模式（v0.11）

- 规格：docs/superpowers/specs/2026-10-05-modes-design.md。`Role`（lulu / lumei）从此是**座位**，线上的值、Firebase 路径、`message.from`、`presence/<role>` 一律不变；`PetCharacter` 表示画哪个角色，raw 值和 Role 相同。
- 新的键 / 字段（全部可选，缺省 = 以前的行为）：`config.mode` / `config.character`、`deviceId`、`presence.character` / `mode` / `device`、`message.character`（具体见第 1 节表格）。
- 对方的角色按 `presence.character` → 对方最近一条消息的 `character` → 对方座位同名角色推断（`PartnerIdentity.resolve`）；对方的模式取 `presence.mode`，缺省 = 情侣。两边模式不一致时按更严格的来：任意一方是朋友就过滤亲密内容（`ContentPolicy`）。v0.26 起朋友模式也能用亲密表情，只是排在后面、只有自己发的亲密表情才放亲密动画，见第 28 节。
- 清单里的 `intimate`（只增，缺省 = false，老版本 / 老 Resources 全都当非亲密）：
  - `couples.json` 条目 `"intimate": true`，写进 `Couples/<name>/meta.json`（`CoupleClip.intimate`）。已标：`hug` `hug_slow` `hug_soft` `hug_sit` `hug_stand` `hug_kneel` `hug_bed` `kiss` `kiss_2` `kiss_sit` `nuzzle` `cuddle_bed` `comfort` `lean` `sniff`。
  - `stickers.json` 条目 `"intimate": true`，写进 `Stickers/stickers.json`（`Sticker.intimate`）。已标：`hug` `kiss` `nuzzle` `sleeptogether` `holdhands` `wink`。
  - `sounds.json` 的对象条目 `{"file": ..., "intimate": true}`（可以和 `visitor` 同时出现）：`v4/S02`（arrive / goBack）、`v4/S06`（hug / hug_missyou / comfort_missyou）。`SoundManifest.files(for:visitor:allowIntimate:)` 在 `allowIntimate == false` 时跳过它们；整个事件的文件都被跳过时，调用方改用分类音效。老版本解析时跳过对象条目（只丢这几条声音）。

## 8. App 版本互相提醒（v0.11.2）

- `presence/<seat>/app`（可选字符串）见第 1 节表格；本地键 `upgradeNudgedFor` 同。纯加字段，老版本忽略，没有迁移。
- 规则 `UpgradeNudge`：双方版本都能解析才比较；任一方未知（老客户端 / 没发布）→ 什么都不提示。对方更新 → 首页气泡（每个对方版本一次，「知道啦」）+ 🍊 菜单常驻一行，直到我升级；对方更旧 → 菜单一行"TA 还在用 vX"，不弹气泡。只在情侣 / 朋友模式、对方在线时显示；一个人模式什么都没有。
- 隐藏测试参数 `--fake-app-version X` 只改本次运行报告的版本。

## 9. 天气（v0.12）

- 规格：docs/superpowers/specs/2026-10-06-weather-design.md。纯加字段，没有迁移，老版本忽略全部新东西。
- **presence 新字段 `place`**（可选对象，`WeatherPlace` 的 JSON：`name` / `latitude` / `longitude` / `timezone` 必填，`admin` / `country` 可选；经纬度只有两位小数）。心跳和下线（`lastSeen: 0`）都带它，所以对方离线时也能查到我这边的天气。缺省 = 没设城市 / 老客户端；读到缺必填项或类型不对的 `place` 当作没有；老版本整个对象 PUT 时没有 `place`，读 presence 时忽略它。
- 本地键 `myPlace` / `weatherWidget` / `weatherCache` 见第 1 节表格。
- 新的 `HousekeepingTask.weather`（wall clock）只是 app 内部的计时挂点，不涉及数据格式。网络：只访问 Open-Meteo（`api.open-meteo.com`、`geocoding-api.open-meteo.com`），不用 key；每 30 分钟最多 2 个请求。
- 资源清单：`assets/sprites.json` 里每个角色可选的 `"weather": {"rain" | "snow" | "hot" | "cold" | "windy": [clip 规格]}`（和 `fidgets` 的规格一样，不是造型）。`tools/build_sprites.py` 写出 `Resources/Sprites/<角色>/weather.json`（`{look: [{"name", "dir", "sound"?}]}`）和 `_weather/<look>_<i>/`；没有片段 / 空列表就什么都不写，运行时没有片段 = 不变（`SpriteCatalog.weatherClips`）。老版本不读这些文件；`_weather` 目录不含 `idle`，不会被当成造型。
- 隐藏测试参数 `--fake-weather`（Task 2 / 3 接线）：用固定数据（`FakeWeather`），不联网；双人模式下对方没有公布城市时用「上海」顶上（只为截图）。
- 桌面小组件（Task 3）：只用已有的本地键 `weatherWidget`（`enabled` / 左上角坐标 `x`、`y`），没有新键。小组件窗口层级在桌面图标层 +1，跟着全屏自动隐藏一起隐藏；关闭时窗口和每分钟的时钟都不存在。天气刷新只有 `HousekeepingTask.weather` 一个挂点（设了城市且（小组件开 ∨ 面板开 ∨ 角色有天气片段）才存在，失败的尝试也算一次，所以断网不会连环重试）；唤醒后过期就立刻补一次。

- v0.13.3：天气卡片在传话面板里（TA 一行、我一行；单人只有我），不再有桌面小组件；`weatherWidget` 键已弃用（见第 1 节）。天气刷新的条件改为「设了城市 ∧（配对且 TA 有城市 ∨ 面板开 ∨ 角色有天气片段）」。「想 TA」气泡不存任何新键、不上传任何新字段（只读已有的对方 `place` 和天气）。

## 10. 一键更新（v0.14）

- 纯加：两个本地键 `updateLastCheck` / `updateSkipped`（第 1 节表格），没有新的远端字段，没有迁移，老版本忽略。
- 来源：GitHub Releases `richardzhuang0412/LuluConnect` 的 `releases/latest`（不带 token，`User-Agent: LuluPet/<版本>`），按名字找资产 `LuluPet.zip`；`tag_name` 写成 `v0.14.0` 或 `0.14.0` 都行；草稿 / 预发布 / 没有该资产 = 当作没有新版本。**发版时资产名必须是 `LuluPet.zip`（`scripts/build_app.sh` 的产物，原样上传）。**
- **签名（prelaunch D）**：每个 release 还有第二个资产 **`LuluPet.zip.sig`**（`LuluPet.zip` 的原始字节的 Ed25519 签名，base64 文本，由 `scripts/release.sh` 用 `scripts/update_signing_key.sh sign` 生成并上传）。App 内置对应的公钥（`Sources/LuluCore/UpdateKey.swift`），下载后**先验签、再解压**；没有 `.sig`、签名不对、或这个 build 里的公钥还是占位符 → 一律拒绝（「更新包签名不对，已取消（为了安全）」）。**v0.15.6 及以前的老 App 不认识 `.sig`**，照旧只按名字找 `LuluPet.zip`，所以第一个带签名的版本老 App 仍然能一键更新上去；从那一版起新 App 要求签名（所有以后的 release 都必须带 `.sig`）。资产名 `LuluPet.zip.sig` 和公钥一样是冻结的约定；换密钥见 README「开发者 → 发布签名」。
- **下载地址白名单**：资产 / 页面 URL 必须是 `https`，主机只能是 `github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com`（GitHub 目前把 release 下载 302 到最后一个），重定向的每一跳也检查；发布页只在 `https://github.com` 时才会被打开。`--update-feed` 只接受 `https` 或指向本机（`127.0.0.1` / `localhost` / `::1`）的 `http`；重启时所有 `--update-*` 参数都会被去掉。更新脚本如果等了约 2 分钟旧进程还没退出，就放弃、不替换、保留旧 App。
- 检查：一天一次（`HousekeepingTask.updateCheck`，挂在已有的 housekeeping 一次性计时器上，没有新的重复计时器；启动后至少 20 秒才查），另有菜单「检查更新…」和更新日志窗口里的按钮。找到新版本：我自己的桌宠冒卡片「有新版本 vX · 更新」（「更新」/「以后再说」），菜单多一行「有新版本 vX」，TA 升级提醒气泡多一个「一键更新」。
- 更新：下载到临时目录 → `ditto -x -k` → 校验（bundle id = `com.lulupet.app`、版本 > 当前、`codesign --verify --deep --strict`）→ 写一个 `/bin/sh` 小脚本并脱离启动：等本进程退出，`ditto` 到 `<App>.new`，旧的改名 `<App>.old`、新的换上去（失败就还原）、`xattr -dr com.apple.quarantine`、`open` 重新打开（带原来的启动参数，`--demo-update*` 除外）。App 随后走正常退出（presence 下线）。只在 App 直接位于 `/Applications` 或 `~/Applications` 时自动更新，其余情况提示「请手动更新」+ 发布页。
- 用户数据（UserDefaults、Application Support、日志）都在 App 包外，脚本从不碰；确认框里写明「聊天记录和设置不会丢」。更新后的更新日志卡片走 v0.13 已有的 `whatsNewSeen` 逻辑。
- 隐藏测试参数：`--update-feed <url>`（整个替换 releases/latest 的地址）、`--update-auto-confirm`（跳过确认框）、`--update-allow-dir <dir>`（把该文件夹也当作可自动更新的位置）、`--demo-update-check S`（S 秒后手动检查）、`--demo-update-now S`（S 秒后一键更新）。`--offscreen` 的测试实例没有 `--update-feed` 时不做每日自动检查（测试不碰 GitHub）。

## 11. 天气更准 + 使用当前位置（v0.14.1）

- 研究：docs/research/weather-accuracy.md。纯加字段 / 加键，没有迁移，老版本忽略全部新东西；presence 的 `place` 格式不变（自动定位出来的城市也只是一个取整到两位小数的 `WeatherPlace`，TA 看不出区别，也不会收到精确位置）。
- 新的本地键：`myPlaceAuto`、`nwsLookups`（见第 1 节表格）。`weatherCache`（`WeatherSnapshot`）格式不变。
- 网络：除 Open-Meteo 外，**美国坐标**还会访问 `api.weather.gov`（`/points`、`/gridpoints/…/stations`、`/stations/<id>/observations?limit=3`；`User-Agent: LuluPet/<版本> (github.com/richardzhuang0412/LuluConnect)`，无 key）。点到站的查询每个地点缓存 7 天，平时每次刷新只多 1 个观测请求（最多 3 个：最近的站没有可用读数时依次试下一个）；中国等明显不在美国的坐标从不请求；`/points` 返回 404 = 不在美国，同样缓存 7 天，服务器报错不缓存。读数要求有温度、不超过 90 分钟、站点在 25 公里内，不满足就退回 Open-Meteo；温度站没有天气描述 / 云层时，再多请求 1 次最近的机场站（K 开头、25 公里内、90 分钟内）借它的天气，都没有才用 Open-Meteo 的；最高 / 最低温一直来自 Open-Meteo。Open-Meteo 的 `current` 多请求一个 `cloud_cover`，WMO 3 只有云量 ≥ 85 才算「阴」，否则是「多云」。
- 定位（默认关，用户在设置里打开）：`NSLocationUsageDescription` / `NSLocationWhenInUseUsageDescription` 写进 Info.plist（`scripts/build_app.sh`）；`CLLocationManager.requestLocation()` 一次性、公里级精度；授权弹窗只会在用户点「使用我现在的位置」时出现，后台刷新遇到没决定的授权当作没授权，不弹窗。反查城市名：macOS 26 用 `MKReverseGeocodingRequest`，更早用 `CLGeocoder`，都用 zh_CN。刷新时机：启动、唤醒（至少隔 5 分钟）、距上次 3 小时（新的 `HousekeepingTask.location`，挂在已有的 housekeeping 一次性计时器上，没有新计时器；只在 `myPlaceAuto` 为 true 时才有）；位置移动超过 3 公里才重新反查城市名。手动选 / 清除城市会把 `myPlaceAuto` 关掉。精确坐标不落盘、不上传，只有取整后的城市存进 `myPlace`。
- 隐藏测试参数（不碰真实定位权限）：`--fake-location ok|denied|fail`、`--demo-my-place-auto`、`--demo-location-status denied|failed|locating`。

## 12. 「想 TA」泡泡里的 TA 和桌面上一样（v0.14.2）

- 纯加字段，没有迁移，老版本忽略全部新东西。
- **presence 新字段 `outfit`**（可选字符串：对方宠物现在穿的造型名，如 `"pinkhood"`）和 **`pose`**（可选字符串，取值之一：`idle` / `doze` / `quiet` / `focus` / `dnd` / `hidden` / `weather:<look>`，`<look>` 同天气造型的名字，如 `weather:rain`）。每个新客户端每次心跳都带；变化时立刻补一次心跳（至少间隔 5 秒，更密的变化合成一次）。清楚下线（`lastSeen: 0`）只带 `outfit`，不带 `pose`（宠物已经不在桌面上了）。
- 读取：缺省 = 老客户端 / 没发布（泡泡退回「TA 最近一条消息的造型 → 该角色的默认造型」和普通待机）；不认识的 `pose`（新版本加的状态、不认识的天气）读成 `idle`；`outfit` 为空、超过 64 个字符或带 `/`、`..` 当作没有；泡泡只用「我们这边有的该角色的造型」，不认识的造型名退回上面的顺序。TA 不在线（`lastSeen` 过期）时只用 `outfit`，`pose` 当作 `idle`。
- `pose` 由现有状态推出，优先级：隐藏 → 勿扰 → 番茄钟专注 → 打盹 → 省电静止 → 当前有片段的天气造型 → 待机。勿扰的心情不另发，泡泡直接读已有的 `presence.dnd.mood`。
- 串门：消息自带的 `outfit` 优先；消息没带时用 TA 现在发布的 `outfit`。
- 老版本整个对象 PUT 时没有这两个字段 = 没发布；新版本读到就是缺省。

## 13. 53 个新表情 + 常用 / 更多表情（v0.15）

- 纯加东西，没有迁移，不改 Firebase 数据格式。
- **`stickers.json` 新增可选字段 `group`**（`love` / `happy` / `sad` / `wow` / `daily` / `reply` / `season`，对应「更多表情」里的分组）；缺省或不认识 = 归到「其他」。只是资源清单，随 App 打包。新表情的 `id` 一旦发出就**永远不能改名 / 复用**（它写在消息的 `stickerId` 里）：`mwah` `mwah2` `sajiao` `sajiao2` `baituo` `xindong` `aini` `xingfu` `anwei` `haha` `haha2` `xiaosi` `heihei` `heihei2` `biye` `ye` `deyi` `jiayou` `chongya` `weiqu` `heng` `heng2` `lengzhan` `xinsui` `xiongni` `wuyu` `wow` `xiasi` `ah` `chigua` `kunle` `kunkun` `wanan` `ganfan` `e` `shangban` `xiaban` `daojia` `leitan` `aqi` `haode` `shoudao` `duibuqi` `buma` `xiexie` `dengni` `baibai` `huilai` `wowowo` `xiayu` `haore` `facai` `shengdan`。亲密（朋友模式隐藏）的新表情：`mwah` `mwah2` `anwei`。
- **老版本收到不认识的 `stickerId`（实测读代码）**：不会崩、不会丢。气泡显示文字「［表情：<id>］」（例如「［表情：mwah］」）、历史记录里是一个 🧸 加「表情」、「你不在的时候」卡片里是「🧸 表情」；消息照常存进历史，TA 升级后重新打开记录就能看到动图。老版本会忽略消息里的 `text`，所以对已发布的老版本没法改善这个提示。
- **兜底 `text`（v0.15 起）**：发表情时消息多带一个 `text`：「[表情] 么么哒」（`Message.stickerFallbackLabel`）。所有认识这个表情的客户端对 sticker 消息都忽略 `text`（新版本优先显示动图）；v0.15 及以后的版本收到自己不认识的表情 id 时，气泡改显示「［表情：么么哒］」而不是拼音 id。老版本忽略 `text`，所以对它们没有变化、也没有副作用。
- **本地新键** `stickerFavorites`（v0.15.2 起弃用，只读一次做迁移）/ `stickerRecent` / `stickerQuickBar` / `stickerSendCounts`：见第 1 节。

## 14. 叫 TA 升级（v0.15.5）

- 待设置里「TA 的版本比你旧」多一个「📣 叫 TA 升级」按钮（菜单里「TA 还在用 vX」那一行也能点）：发一条**普通文字消息**（`kind: "text"`），`text` =「我升级到 v<我的版本> 啦，你也点 🍊 →「检查更新…」升级一下吧～」（v0.33 起改成「我升级到 v<我的版本> 啦，你也更新一下吧～」，见第 45 节；文字不是线上约定，收的一方只当普通文字显示），外加**可选字段 `upgradeTo`**（字符串，发送者的版本，如 `"0.15.5"`）。纯加，没有迁移。
- **老版本**：照常当文字消息显示（气泡 + 来访），`upgradeTo` 留在 `Message.extra` 里原样写回，界面忽略。
- **新版本（≥ v0.15.5）**：`upgradeTo` 比自己的版本新 → 气泡多一个「一键更新」（走 v0.14 的 `UpdateController`）；不比自己新（已经升过了）/ 解析不了 → 普通文字。
- 本地键 `upgradePingSent`（第 1 节）：每个自己的版本只叫一次；只在配对模式、对方版本已知且更旧时显示；对方不在线时和普通文字一样排队。

## 15. 同步加固（pre-launch A）

全部是**收紧接收方 / 加本地文件**，线上字段一个没改，老版本照常收发。

- **发送改成幂等 PUT**：发消息不再 `POST /messages`，而是客户端自己生成一个 Firebase push 风格的 key（20 位，时间在前，字符表 `-0-9A-Z_a-z`，`PushKey`），`PUT /messages/<key>`。重试（超时 / 断网）只会重写同一个子节点，不会产生重复消息。老版本读取用 `orderBy="ts"` + 流，只认子节点的 key 当 id，**任何合法 key 都一样**，所以看到的和 `POST` 完全一样。消息 JSON 不变。请求超时 20 秒。
- **发出的消息发送时就写进历史**（`history.jsonl`，id = 这个 key），回声 / 回填按 id 去重；不再有「送达后才写、换成服务器 id + `localId`」的流程（`localId` 字段仍然读得懂，老历史照旧）。
- **`outbox.json`（新的本地文件，和 `history.jsonl` 同目录，0600）**：`{"pairCode", "role", "messages": [Message…], "failed": [id…]}`，还没送达的消息。启动 / 改配置后用同一个配对码 + 同一个座位的 `PairChannel` 会读回来继续发；配对码或座位不一样就丢掉；坏文件 = 空。全部送完就删掉文件。**从不**写进 Firebase，老版本不看它。
- **服务器永久拒绝的消息（HTTP 400 / 413 / 422，或流是通的时候 401 / 403）被「停放」**：从发件箱拿出来、留在历史里、id 记进 `outbox.json` 的 `failed`，弹一次「有一条消息没发出去」，后面的照常发。网络错误 / 5xx / 流没通时的 401 / 403（多半是规则还没配好）一直重试。
- **接收限制（只对 Firebase 来的消息 / presence，本地历史不动）**：`ts` 比现在晚一天以上的消息忽略（也不会推进 `lastReadTs`；`markRead` 的游标最多到「现在 + 1 天」；启动时发现 `lastReadTs` 已经在一天以后就重置成现在，修复被坏消息卡住的老用户）；整条超过 4 KB 的丢掉；`text` 截到 500 个 UTF-16 单位（不切断字符），`stickerId` / `outfit` / `trip` / `remind` / `ackOf` / `answer` 超过 64 当作没有；presence 的 `app` / `device` / `outfit` / `pose` / `dnd.mood` / 城市名 / `admin` / `country` / `timezone` 截到 64。发送端的 500 字限制也改成 UTF-16 单位，和规则的 `.length` 一致（`Message.maxTextLength`）。
- **长积压折叠**：一次收到超过 50 条对方消息时只有最新 50 条逐条送进 `onMessage`，更旧的写进历史并算已读（`QueueFold`，`PairChannel.onMessagesFolded`）。
- **Firebase 规则收紧（docs/firebase-setup.md，只对新粘贴的人生效）**：配对码 `^[A-HJ-NP-Z2-9]{24}$`、`ts` 是数字且 `<= now + 86400000`、`text` ≤ 500、`stickerId` / `outfit` / `remind` / `answer` 存在时 ≤ 64。现有客户端写的所有字段都满足；仍然**没有**「禁止未知字段」。
- `history.jsonl` 新建 / 打开时权限 0600。
- SSE 按字节只在 `\n` / `\r` 处分行（不再用 `AsyncBytes.lines`，它会在 U+2028 / U+2029 / U+0085 处断开 JSON）；重连等待只有在连接撑过 30 秒后才重置为 1 秒。

## 16. 网页版共用我的座位（v0.17，docs/superpowers/specs/2026-10-06-web-design.md §4 / §5）

全部是**纯加**：Firebase 规则不变，消息格式不变，没有新的本地键，没有迁移。0.16.0 及以前的 App 不读、不写下面任何新东西，照常工作。

- **新路径 `/pairs/{code}/read/{seat}`（共享已读游标）**：`{"ts": <毫秒>, "device": "<deviceId>", "at": <写入时的毫秒>}`。`ts` = 这个座位的设备（我的 Mac、我的网页版）读到的最新消息时间；`device` 是写入者（Mac 的 `deviceId` 或网页的 `web-…`），`at` 是写入时间，都只做排查用。**只有本座位的设备读写，TA 从不读它。**
  - 读：`null` / 不是对象 / `ts` 不是数字 / 负数 = 没有共享游标；多出来的字段忽略；`device` 截到 64。
  - Mac 0.17：**每次开消息流之前**（启动、断线重连、睡眠醒来后重连）GET 一次（5 秒超时，失败就只用本地的），从 `max(本地 lastReadTs, 共享 ts)` 开始；共享值比现在晚一天以上（别的设备时钟坏了）就忽略；本地值仍按 0.16 的规则（晚一天以上重置成现在）。所以在网页上看过的消息，Mac 启动 / 醒来时不会再作为「你不在的时候」重播。
  - 写：`markRead` 让本地游标前进后写回，**最多每 10 秒一次**（先 GET，只有我的比服务器上的大才 PUT —— 游标只进不退；两台设备同时写偶尔覆盖成较小值，后果只是少量重播，不会丢消息）；退出 / 睡眠 / 换座位时的签退（`signOffBlocking`）顺便补写一次，和 `lastSeen: 0` 共用同一个 1.5 秒预算。写失败不自动重试，下一次 `markRead` / 重连 / 签退再试。
  - 本地 `lastReadTs` 的格式和含义不变（共享游标只会让它变大）。
- **presence 新的可选字段 `client`**（字符串；网页版写 `"web"`，Mac 从来不写）：Mac 0.17 读进 `PresenceInfo.client`（截到 64，不认识的值原样保留），目前只用于判断「这是网页版」，界面不显示；0.16.0 按键取值，自然忽略它。Mac 整对象 PUT 时没有它（网页写的 `client` 会被 Mac 的下一次心跳覆盖掉，这是对的：那时写的人就是 Mac）。
- **`device` 以 `web-` 开头 = 网页版**（`"web-" + UUID`，网页第一次打开时生成）。Mac 的 `deviceId` 是不带前缀的 UUID，永远不会以 `web-` 开头；这个前缀是冻结的约定。
  - 撞座检测（`SeatClash.detect`）：我自己座位上在线的 `web-…` **永远不算冲突**（网页版按「让座」规则在我的 Mac 在线时不写 presence；就算读到它也不报「配对冲突」）。别的 Mac（不带前缀的另一个 `device`）照旧报。
  - 我的座位上有在线的网页设备时，Mac **照常心跳**（不让、不退），网页读到 Mac 在线后自己停写。
- 顺带修复（v0.17）：睡眠时的签退会结束 presence 循环，醒来后原来只调用一次被签退挡住的 `heartbeatNow()`，结果 Mac 醒来后一直不再心跳（TA 看到我离线、网页版也会一直接管座位）。现在醒来调用 `resumeAfterSignOff()`：重新开始心跳 / 轮询 / 撞座读取。没有格式变化。

## 17. 网页推送（Web Push，Cloud Functions，docs/superpowers/specs/2026-10-22-web-push.md）

全部是**纯加**：消息格式不变，Firebase 规则不变（新路径都在 `pairs/$code` 下，规则本来就允许读写；只有 `messages` 有校验），Mac App **不读、不写、不需要改**，0.16 / 0.17 / 0.18 的 Mac 照常工作。没开推送（没部署 functions/、没人订阅）时，下面的路径都不存在。

- **新路径 `/pairs/{code}/push/{seat}/{subId}`（网页写，服务器读）**：一个浏览器的推送订阅。`subId` = SHA-256(endpoint) 的前 20 个十六进制字符（同一个浏览器重新订阅会覆盖同一格）。
  `{"endpoint": "https://…", "keys": {"p256dh", "auth"}, "device": "web-…", "phone": bool, "tz": "Asia/Shanghai", "ua": "Safari · iOS", "at": 毫秒, "key": "<VAPID 公钥前 16 位>", "prefs": {"messages", "reminders", "eyedrops", "onlyWhenAway": bool, "dnd": "silent" | "skip"}, "vis"?: {"hidden": bool, "at": 毫秒}}`。
  读的时候宽容：缺 `prefs` 字段按默认（消息 / 提醒 / 只在不在电脑前 = 开，眼药水 = 关，`dnd` = `silent`）；`endpoint` 不是 `https://` 或缺 `keys` 的整条忽略；`key` 和服务器当前公钥对不上的跳过（换过 VAPID 密钥，浏览器下次打开时重新订阅）。`vis` 只有手机写（页面切到后台 / 回来时），让服务器在 iOS 冻结页面、心跳还没过期的那 75 秒里也推。推送服务回 404 / 410 时服务器删掉这一格。**只有我的座位的设备写；服务器（Admin SDK）读。** TA 的客户端从不读它。
- **新叶子 `/pairs/{code}/tools/{seat}/eyedrops/pushed/{day}/{HHmm}`（只有服务器写）**：`{"shown": 1…3, "next": 毫秒, "at": 毫秒}`，服务器自己的眼药水催促记录（和设备本地的 `eyedropsNag` 一样：最多 3 遍、隔 15 分钟）。服务器顺手删掉比昨天更早的日子。Mac 0.18 / 网页版的 ToolsSync 只读写 `settings` 和 `days/…`，不受影响；以后的客户端可以忽略它。
- **新的根路径 `/pushIndex/{code}/{seat} = true`（只有服务器读写）**：哪些座位有想要眼药水推送的订阅，定时任务只看这一小格，不扫描 `/pairs`。根规则 `".read": false, ".write": false` 让客户端读不到也写不进（Admin SDK 不受规则限制）。
- **推送内容**（发给苹果 / 谷歌 / Mozilla 的推送服务，端到端加密，只有订阅的浏览器能解开）：`{"v": 1, "kind": "message" | "partner-remind" | "eyedrops", "title", "body"（≤ 80 字）, "tag", "key"?（消息 id）, "remind"?, "slot"?（"2026-10-12/1400"）, "silent"?}`。**从不**带配对码或数据库地址。网页 `sw.js` 不认识的 `kind` 当普通消息显示；不认识的字段忽略。
- **网页本地键 `lulupet.push`**：`{subId, endpoint, key, prefs}`（这台浏览器订阅了没有）。
- 冻结的约定：路径名 `push` / `pushIndex` / `pushed`、`prefs` 的字段名、Secret Manager 里的密钥名 `LULUPET_VAPID`（JSON `{publicKey, privateKey, subject}`）。

## 18. 每台设备的使用记录（推送发给正在用的设备，docs/superpowers/specs/2026-10-22-web-push.md §2.1）

全部是**纯加**：消息格式、presence 格式不变，Firebase 规则不变（在 `pairs/$code` 下）。0.18 及以前的 Mac **不读不写**，照常工作（没有记录的设备从不挡推送：最多多收几条，不会漏）。

- **新路径 `/pairs/{code}/devices/{seat}/{deviceId}`（我的座位的每台设备自己写，服务器读）**：
  `{"kind": "mac" | "web" | "phone", "activeAt": 毫秒（最近一次真正的键盘 / 鼠标 / 触摸输入，0 = 还没有）, "at": 毫秒（这次写入的时间）, "vis"?: "visible" | "hidden"}`，整条 PUT。
  - `deviceId` = 已有的设备 id：网页 `web-…`（`lulupet.deviceId`），Mac 的 `deviceId`（不带前缀的 UUID）。
  - 网页（`web/js/net/devices.js`）：有输入时最多每 60 秒写一次（停下后再补一次，让 `activeAt` 跟上），`visibilitychange` 立刻写（切到后台时用 `keepalive`），页面开着时每 5 分钟心跳一次。手机（iOS 主屏幕 App，或粗指针 + 小屏幕）写 `"phone"`，电脑浏览器写 `"web"`。有 IdleDetector 权限时，电脑上任何地方的输入都算（标签页在后台也算「在用」）。
  - Mac（≥ 0.19，另行实现）：`kind: "mac"`，`activeAt` 来自系统的 HID 空闲时间；`vis` 可以不写。
  - 读的时候宽容：不是对象 / 没有数字 `at` 的忽略（不删，可能是以后的格式）；不认识的 `kind` 保留为文字；`at` 早于 7 天的忽略，服务器读到时顺手删掉；`activeAt` 比服务器时间晚 5 分钟以上（时钟坏了）不算。
  - 含义（`web/js/core/devices.js`，服务器用它的 vendored 拷贝）：「在用」= `activeAt` 在 3 分钟内（`ACTIVE_WINDOW_MS = 180000`）；「页面正开着」= `vis == "visible"` 且 `at` 在 90 秒内。
  - **只有本座位的设备写；服务器（Admin SDK）读。TA 的客户端从不读它。**
- 冻结的约定：路径名 `devices`、字段名 `kind` / `activeAt` / `at` / `vis` 和取值 `mac` / `web` / `phone` / `visible` / `hidden`、单位毫秒。

## 19. 设备活跃记录（v0.19，Mac 写，推送函数读）

全部是**纯加**：消息 / presence 格式不变，规则不变（在 `pairs/$code` 下），老版本不读不写，没有新的本地键。

- **新路径 `/pairs/{code}/devices/{seat}/{deviceId}`**：`{"kind": "mac", "activeAt": 毫秒, "at": 毫秒}`，整条 PUT。`deviceId` = presence 里的 `device`（Mac 的 `deviceId`）；`activeAt` = 这台 Mac 最后一次真实键鼠输入（现在 − HID 空闲秒数，和喝水 / 站立 / 眼药水同一个读数，只进不退）；`at` = 写入时间。
- 节奏：跟着 presence 心跳（没有新计时器）；`activeAt` 比上次写的前进 ≥ 60 秒，或上次写入已 ≥ 5 分钟，才顺带写（`DeviceActivity`）。睡眠 / 退出 / 换座位签退时再写最后一条（`at` = 现在，`activeAt` 不往前推）。写失败不管，下次心跳再试。只有配对模式写，一个人模式从不写。
- 读的时候宽容：缺字段 / 不是数字 = 不知道。冻结：路径名 `devices`、字段名、`kind` 值 `"mac"`（别的设备以后用别的值）。

## 20. Pixoo-64 小屏幕是只读客户端（tools/pixoo-bridge）

纯加的可选工具，不改任何格式、规则或路径。它是**第三种读者**，以后改格式时要照顾到它：

- 只读：`GET /pairs/{code}/messages?orderBy="ts"&startAt=…`（SSE 流 + 轮询，和网页版同一个 `MessageFeed`）、`GET /pairs/{code}/presence/{seat}`（每 15 秒）。**从不写** Firebase：不写 `presence`、`read`、`devices`、`push`，也不出现在撞座 / 推送路由里（它没有 `deviceId`）。它自己的已读游标是树莓派本地的 JSON 文件。
- 它直接 import `web/js/core/message.js`（`decodeChildren`）、`presence.js`（`decodePresence` / `dndActive` / `focusActive` / `isOnline`）、`remind.js`（`decodeReply` / `replyLine` / `reminderKind`）、`visits.js`（`VISIT_GREETING`）、`paircode.js` 和 `web/js/net/firebase.js`（`createFirebase` / `MessageFeed`）。这些导出改名或改签名时，跑 `cd tools/pixoo-bridge && npm test`。
- 读 `web/assets/manifest.json` v2 的 `clips`（`file` / `cells` / `cols` / `w` / `h` / `src` / `delays` / `seq`）、`characters.<c>.order` / `outfits.<o>.actions`（`idle` / `happy` / `react` / `sleep` / `quiet`）/ `named`、`toolClips`、`stickers`（`id` / `label` / `file`）。这些字段只能加，不能改名或改含义。
- 新的消息 `kind`：它显示成「有新消息～」，不会出错；新的 presence 字段：忽略。

## 21. Windows 桌面端（windows/，社区贡献、实验性）

不改任何格式、规则或路径。它就是网页版（`web/` 原样由本机 `http://127.0.0.1:<端口>` 提供），在 Firebase 里和网页版完全一样：设备 id 是 `web-…`，presence 写 `client: "web"`，`devices/{seat}/{deviceId}` 写 `kind: "web"`，遇到在线的 Mac 照样让座（§4.2 `seatYield`）。

唯一不同是**谁决定这个座位的角色 / 模式 / 城市**（`windows/renderer/desktop-seat.js`，替换 `web/js/core/seat.js` 的 `adoptIdentity`）：

- **这个座位上有 Mac** → 和网页版一样，从 presence 照抄，Windows 自己从不改这三项（Mac 说了算，Mac 不在线时 Windows 接着用 Mac 的身份发心跳，不会来回翻）。
- **这个座位上从来没有 Mac** → Windows 用自己设置里的角色 / 模式 / 城市（本地键 `lulupet.winIdentity`）。同一座位上的网页版照抄它（网页版规则本来就是「照抄座位上最后写的」）。
- **还不知道**（刚启动、设备列表没读到、断网）→ 先按网页版照抄。

「有 Mac」只用线上已有的数据判断：presence 的 `device` 不是 `web-` 开头；或 `/pairs/{code}/devices/{seat}` 下有 `kind == "mac"` 的记录 / 不带 `web-` 的设备 id（Mac ≥ 0.19 会写；Windows 只读**自己座位**的这一格）；或这台 Windows 以前在同一配对 + 座位上见过 Mac（本地键 `lulupet.winSeatMac` = `{key: "<seat>@<配对码>@<数据库地址>"}`，只记「有」，换配对或座位就失效）。「没有」不记，每次启动重新读。

已知限制：同一个座位上**两台 Windows（或 Windows + 别的网页）且没有 Mac** 时，只有 Windows 会发自己的设置；两台 Windows 设置不同就会来回改。一个座位只在一台 Windows 上设置身份即可。

`web/tests/windows-overrides.test.mjs` 检查：被替换的三个 web 模块（`windows/overrides.json`）导出名和函数签名没变；上面的规则在 Mac↔Windows、Windows↔Windows、Windows + 网页、Mac + Windows 同座位（两个座位、情侣 / 朋友）下成立。改 `web/js/core/seat.js`、`web/js/ui/menu.js`、`web/js/ui/world/sound.js` 的导出时要同步改 `windows/renderer/` 里的替身。

## 22. 气泡里直接回复 / 全屏置顶 / 存储页（PR #3，@1rubbishyuan）

全部是**纯加**：没有新的 `kind`，Firebase 规则不变，没有迁移。

- **消息新可选字段 `replyTo` / `replyPreview`**（只在 `kind: "text"` 上）：`replyTo` = 被回复的那条消息的 push id，`replyPreview` = 那条消息的一行摘要（发送时最多 24 个字 +「…」，上限 64 个 UTF-16 单位）。
  - 发送：`replyTo` 超过 64 **不截断、直接不带**（id 截断了就指错了），`replyPreview` 截到 64。
  - 接收（`Message.decode`）：两个字段超过 64 或不是字符串 = 没有（消息本身照常显示）。
  - 老版本（≤ 0.21.3）和网页版、Pixoo：不认识这两个键，按第 2 节放进 `extra` 原样保留、写回；界面上就是一条普通文字消息（没有「…回复说」和引用）。`web/tests/vectors/wire.json` 有一条解码 / 回写向量（网页核心把它们放在 `extra`）。
  - 0.37.0：`kind: "sticker"` 也可以带这两个字段（气泡里只回一个表情时；字和表情一起回时是两条消息，只有文字那条带）。老版本照样放进 `extra`，显示成普通表情；`Message.decode` 对任何 kind 都读这两个键。网页版也开始发这两个字段（收到时仍按普通消息显示）。
  - 新版本：气泡标题「<TA>回复说：」，正文上方一行「↩ 引用」；「记录」里文字上方一行引用。没有 `replyPreview` 时在本地最近 200 条里按 `replyTo` 找原文。
- **本地新键 `alwaysOnTopFullscreen`**（Bool，缺省 = 关）：「始终显示在全屏应用上层」。打开时把 `autoHideFullscreen` 写成 false，桌宠 / 气泡 / 面板的窗口层级从 `.floating` 提到 `.statusBar`。老版本忽略这个键（但 `autoHideFullscreen` 已经被改成 false，降级后全屏时不再自动隐藏，可以在设置里再打开）。
- **云端清理（设置 → 存储）只删回执**：删除的只有 `/pairs/{code}/messages/` 下 `kind: "remind"` 且带非空 `ackOf` 的子节点（「TA 喝啦」「TA 说等会儿」「终于做到了」这类提醒回执），并且要同时满足：`ts` 早于 30 天前；`read/lulu` 和 `read/lumei` 两个共享已读游标**都存在**且都 ≥ 这条的 `ts`。只按服务器返回的 key 删（`PATCH` 置 null），从不删别的路径。文字、表情、爱心、串门、提醒本身、不认识的 kind 一律不删。本机 `history.jsonl` 不受影响；网页版 / 新装的电脑从云端拉记录时会少掉这些回执行。这是第 2 节第 5 条（「不删远端数据」只针对迁移）之外唯一一处删除远端消息的地方，必须由用户点按钮并确认。
- **本地清理（设置 → 存储）**：「清理 90 天前记录」会**重写** `history.jsonl`（第 2 节第 4 条「只追加」的唯一例外，用户确认后才做），被删的 id 记进同目录的 `pruned.json`（`{"ids": [...]}`，0600），之后从云端回填时跳过这些 id，所以不会再回来。坏文件 = 空。老版本不看这个文件（降级后回填会把云端还有的那部分补回来，不丢数据）。

## 23. 噜噜中转 + 端到端加密（v0.23，design/hosted/DESIGN.md）

托管配对是**新配对**，不改任何已有配对：自己的 Firebase 上的线上格式一个字节不变（Mac：`Sources/LuluCoreTests/SelfHostedWire.golden` 是在加中转之前的提交 2dd6d0e 上录下来的全部写请求，`LuluCoreTests` 每次比对；网页：`web/tests/net.selfhosted-wire.test.mjs` 逐个请求比对，另外用 v0.22.1 的 `web/` 跑同一段固定时钟的会话，35 个请求逐字节相同）。现有用户不迁移、不弹窗。

### 两端共同的约定

- **中转地址**：`https://relay.richzlulupet.com`（作者在 Cloudflare 上的中转，只跑 hosted 模式）。Mac = `HostedRelay.defaultURL`，网页 / Windows = `web/js/core/hosted.js` 的 `RELAY_URL`（要换的话改这一处 + `web/index.html` 和 `scripts/lib/web_build.sh` 里的 CSP，后者给 deploy_web.sh 和 deploy_web_public.sh 共用）。
- **冻结的东西（改了就和已经配好的人对不上）**：前缀 `R1`、字符表、salt `lulupet-hosted-v1`、info `lulupet/route/v1` / `lulupet/e2e/v1`、AAD 格式 `"lulupet/e2e/v1\n" + 路由 id + "\n" + 路径 + "\n" + canonical(外层)`、补齐桶 128 / 256 / 512 / 1024 / 2048 / 4096、信封外层 `{from, ts, kind: "sealed", v: 2, p, n, c}`。要改只能出 `R2-` / `v: 3` 并保留读老格式。向量：`relay/spec/e2e-vectors.json`（WebCrypto 生成）、`relay/spec/vectors-swift-extra.json`（CryptoKit 生成：提醒 / 回话 / 爱心 / 带 `q` 和 Mac 设备 id 的 presence / 眼药水打卡叶子）、`relay/spec/vectors-web-extra.json`（网页生成：`p` = `r` / `a` / `0`、presence `q` 和拆分、tools 叶子）。三份在 Mac（`LuluCoreTests`）、网页（`node --test`）和中转（`relay/spec/e2e.mjs`）都要逐字节通过。
- **线上格式**（路径 `/pairs/<路由 id>/…`）：
  - `messages/<key>` = `{from, ts, kind: "sealed", v: 2, p, n, c}`。内层就是自托管时的那个消息 JSON，解开后交给原来的解码器，第 2 节的规则（未知字段进 `extra` 等）照旧。
  - `p`（推送提示）**两端总是写**，算法同 `functions/src/rules.js` 的 `messagePush`：文字（非空）/ 表情 / 戳 / 串门 = `m`，新提醒（没有 `ackOf`）= `r`，对提醒的回话（`decodeReply` / `RemindReply.decode` 认得）= `a`，其余 = `0`。
  - `presence/<座位>` = `{lastSeen, device?, q?, n, c}`。内层 = 心跳对象去掉 `lastSeen` / `device`（内层不重复这两个）。`q`：明文 presence 里有 `dnd` → 它的 `until`（0 = 直到手动关）；有 `focus` → 它的 `until`；两个都有取较晚的，有 0 就是 0；都没有就不写 `q`。`q` 只是给中转的提示（P2 推送静音用），一个已经过去的时间和没有 `q` 一样（Mac 不写已经过期的勿扰 / 专注，网页照抄 body，两种都对）。
  - `tools/<座位>/…` 每个写入的叶子 = `{n, c}`，绑定到自己的路径。
  - `read/<座位>`、`devices/<座位>/<id>`、`push/<座位>` 明文、格式不变。
  - 读：解不开的信封一律丢掉并计数（日志只写种类和个数），不推进已读、不抛给界面；presence 解不开 = 只有 `lastSeen` / `device`。
- **presence 流**：托管配对每台设备多开一条 SSE `GET presence.json`，流连着的时候不再轮询自己和 TA 的座位（断了就回到轮询）；心跳 PUT 照旧 20 秒（v0.25.1 起 Mac、网页、Windows 都是 55 秒的保活 + 变化时立刻写，见第 26、27 节）。所以一台设备在中转上同时开 **2 条流**（消息 + presence），中转 `maxStreams` = 20 / 配对。
- **推送**：中转还**不发**推送（DESIGN §2.4，P2）。托管配对里网页不显示推送设置、不写 `push/{座位}` 和 `devices/{座位}`；Mac 只有在这个座位有推送订阅（`push/<座位>` 非空，每 10 分钟查一次）时才写设备活跃记录，所以现在实际上不写。
- **版本门槛**：`HOSTED_MIN_APP` / `HostedRelay.minimumAppVersion` = `"0.23.0"`（第一个支持中转的版本）。TA 解开的 presence 里 `app` 比它旧 → 提示「TA 需要升级…才能继续用噜噜中转」。网页 / Windows 自己不写 `app`，所以不会被判成太旧。
- **「删除我们在中转上的数据」**：`DELETE /pairs/<路由 id>.json`（整个房间）。这是第 2 节第 5 条、第 22 节之外删除远端数据的地方，必须用户点按钮并确认。

### Mac

- **配置（`config` JSON）新可选键**：`server`（`"hosted"` / `"firebase"`；缺省 = 配对码以 `R1` 开头就是中转，否则是 Firebase——所以老配置原样就是 Firebase，保存时也不会多出这个键）、`relayURL`（自己跑 hosted 模式中转的人用；缺省 = 内置地址）。托管配置的 `databaseURL` 是 `""`（为了降级时老版本还能解码，照样写出来）；解码时 `databaseURL` 缺失 = `""`，不认识的 `server` = 缺省。
- **降级**：老版本读托管配置 → `R1-` 码不是 24 位合法码 → 配置不完整 → 打开设置 / 欢迎窗；聊天记录不受影响。老版本拿到 `R1-` 码也填不进去（含 `1` 和 `-`）。
- **隐藏的本地开关**：启动参数 `--relay-url <url>` 和这个 profile 的偏好键 `relayURL`（String）覆盖内置中转地址（只接受 https，或 `http://127.0.0.1` / `localhost`）。优先级：参数 > 偏好键 > 配置里的 `relayURL` > 内置。
- **设备 id**：presence 的 `device` 只有是短 token（ASCII 字母数字和 `.:_-`，≤ 64）时放外层，否则留在密文里。
- **删除数据之后**：本机删掉 `config` 和 `lastReadTs`、重新启动到欢迎窗；`history.jsonl` 默认保留，用户在确认框里勾了才清空。
- **版本提示**：菜单和桌宠旁边，按钮就是「叫 TA 升级」。

### 网页版 / Windows

- **配置**：`localStorage["lulupet.config"]` 多了一种形状 `{server: "hosted", pairCode: "R1<24 位>", seat}`（不存地址）。自托管配置 `{databaseURL, pairCode, seat}` 一个字节不变；没有 `server` 键 = 自托管。老版本网页 / Windows 读到托管配置时校验不过（没有数据库地址、配对码不是 24 位）→ 当作「还没设置」，回到连接页，不会连到一半出错。
- **开发 / 测试地址**：`localStorage["lulupet.devRelayURL"]`（只认 `http://127.0.0.1:<端口>` / `localhost` 或别的 https 源），从不读网址参数。
- **加密层**在 `web/js/net/pair-db.js`，自托管时它就是原来的 `createFirebase()`。解不开的消息计入 `channel.undecryptable`。
- **Windows**：`windows/renderer/desktop-seat.js` 的身份规则不变：`device` 是明文外层字段，规则 1（presence 是 Mac 写的）照样成立；读设备表走 pair-db（中转上一般没有，结果就是「还不知道」→ 先照抄）。导出接口没变，`windows/overrides.json` 不用改。`desktop-early.js`：`--demo-code=R1-…` 时写托管配置，并把 `--demo-db` 当本地中转地址写进 `lulupet.devRelayURL`。
- **版本提示**：选座位时一行红字、连上以后提示一次。
- **删除数据之后**：这个标签页先停掉同步（不再心跳、关页面时也不写下线），再删掉 `lulupet.config`、回到连接页（要重新配对）——否则它会马上把自己的 presence 写回刚清空的房间。本机的聊天记录（IndexedDB）不动。

## 24. 群（噜噜客厅）的线上格式（P0：协议 + 服务器；P1：Mac / 网页 / Windows 客户端）

完整规格：[group-protocol.md](group-protocol.md)。全部是**新增**：新的顶层路径 `/groups/<路由 id>/`，配对的路径、规则、限额、格式一个字节不变；中转和 Firebase 上都是**同一种**线上格式，所有记录都用群钥匙端到端加密。

- **冻结的东西**（改了就和已经建好的群对不上，要改只能出 `G2-` 并保留读老格式）：前缀 `G1`、字符表（同 `R1`）、salt `lulupet-hosted-v1`、info `lulupet/group-route/v1` / `lulupet/group-e2e/v1`、AAD 格式 `"lulupet/group-e2e/v1\n" + 路由 id + "\n" + 路径 + "\n" + canonical(外层)`、补齐桶、成员位 `m1`…`m8`（位 = 线上的成员 id，8 个位 = 人数上限）、认领键 `k`（16 个 `[a-z2-7]`）、各路径和外层字段（`members/<位>` = `{k, at, n, c}`；`presence/<位>` = `{lastSeen, device?, n, c, room?}`，`room` = `{n, c}`；`messages/<key>` = `{from: <位>, ts, kind: "sealed", v: 2, p, n, c}`；`read/<位>` 明文 `{ts, device?, at?}`；`meta/name` = `{at, n, c}`；`meta/closed` 明文 `{at}`）。向量：`relay/spec/group-vectors.json`（`relay/test/group-vectors.test.mjs`、`swift relay/spec/check_vectors.swift relay/spec/group-vectors.json` 都逐字节通过）。
- **`to`（发给谁）在密文里**：服务器看不到一条群消息是发给谁的。
- **认领位置**：`PUT members/<位>.json` + `if-match: null_etag`（Firebase REST 的条件写入），`412` = 被别人先拿了，换下一个位。外加规则：已有人的位只能用同一个 `k` 改。中转和 `tools/fake_firebase.py` 都实现了 ETag（`X-Firebase-ETag: true` → `ETag` 头；PUT / DELETE 的 `if-match`；PATCH / POST 带 `if-match` = 400）。老客户端从来不发这两个头，所以对它们没有任何变化。
- **老版本**：`G1-` 码 30 位、含 `1` 和 `-`，老版本粘不进去；`R1` 解析器不认 `G1`，`G1` 解析器不认 `R1`。老中转对 `/groups/…` 回 404；没贴群规则的自建 Firebase 对 `/groups/…` 回「没有权限」（根默认锁着）——新客户端各自给提示，不会连到一半出错。
- **自己的 Firebase**：群规则是 `firebase-setup.md` 里**另加**的一段 `groups`，`pairs` 那段不变；不贴就只是不能用群。
- **中转**：每个群一个 Durable Object（名字 `g:<路由 id>`，和配对的对象永远分开）；Node 版里群的行存在 `g:<路由 id>` 下。群消息超过 **1 年**就清（不看已读游标），180 天没人写的群整个删除。限额是群自己的（48 条流、每分钟 120 条消息……），配对的限额不变。CORS 多允许了 `If-Match` / `X-Firebase-ETag` 请求头、多暴露了 `ETag`。
- **`fake_firebase.py`**：`/groups/` 下面的流按 Firebase 的行为也推更深一层的改动和删除；别的路径的流和以前完全一样。监听队列从 5 调到 128（并发请求不再被重置）。
- **客户端（P1 实施时遵守）**：群的配置**单独存**——Mac 新的 UserDefaults 键 `groupConfig`，网页 / Windows `localStorage["lulupet.group"]`——**不能**放进 `config` / `lulupet.config`（老版本保存配置时会丢掉不认识的键，降级再升级群就没了）。群消息不进 `Message`（它的 `from` 只认 `lulu` / `lumei`），用新的 `GroupMessage`，记录存单独的文件 / IndexedDB store，`history.jsonl` 不变。
- **P1（Mac / 网页 / Windows 客户端）也固定下来的**（改了不同版本的人看到的客厅就不一样；都在 `relay/spec/group-room.json`，两边的测试都对着它）：8 种颜色的色值、表情 token 和气泡（`happy` 🎉 / `wave` 👋 / `react` 😆 / `quiet` 🤫 / `sleep` 💤）、没有位置时按位置号的默认站位、集合站位公式、门的位置 0.93、走路速度、离开电脑 = `activeAt` 超过 10 分钟。心跳内层多了 `activeAt`（这台设备最后一次键鼠输入，毫秒，加密），用来决定一个人的几台设备里谁写位置（[group-protocol.md §4b](group-protocol.md)）；没有 `activeAt` 的心跳按「不知道在不在用」处理（谁都可以接手），所以老 P1 预览版不会卡住。Windows 在群里的设备 id 是 `win-…`（配对里还是 `web-…`）。
- **没发出去的群消息 / 自建 Firebase 的清理（v0.24 之后，只加不改）**：线上格式不变。本地新增：Mac 在群记录旁边多一个
  `groups/<路由 id>/unsent.json`（没确认送到的消息 id）、UserDefaults 键 `groupHousekeptAt`；网页 / Windows 在
  `lulupet.groupState.*` 下多了 `outbox`、`cleanedAt`、`rid`（这些小状态属于哪个群；换了群就清空，老版本不认识也不读）。
  「重发」发的是一条**新**消息（新 ts、新 key），不会改写旧 key。自建 Firebase 上一年以前的群消息由在线成员删除（规则不变）；
  流里会出现 `null` 子节点（删除）：新客户端跳过；v0.24 的 Mac 会把它多计一个「解不开的信封」（只是计数，什么都不显示）。

## 25. 表情「放个屁」（`fart`）

- 纯加东西：一个新的表情 id `fart`（发出后**永远不能改名 / 复用**），走原来的 `sticker` 消息，Firebase / 中转的数据格式、规则都不变。表情总数 77 → 78。
- **老版本 / 没有这个表情的客户端收到它**：和第 13 节的新表情一样，不会崩、不会丢。v0.15 及以后显示气泡「［表情：放个屁］」（消息里带兜底 `text`「[表情] 放个屁」），更老的显示「［表情：fart］」；见面按普通表情演（抱一下 / 开心 + 爱心），没有放屁动画。还没更新的网页版：气泡「放个屁～」和一行「网页版还没有这个表情」。老版本的发送方发不出这个表情（面板里没有）。
- **群（客厅）**：群里只能发非亲密表情，`fart` 不是亲密表情，所以群的表情面板里有它；在客厅里它只是普通的表情气泡 / 记录行「[表情] 放个屁」，没有放屁动画，群的线上格式不变。老版本的群成员收到同样显示文字。
- **`reactions.json` 新增两个可选字段**（只是随 App 打包的资源，老版本的解析器忽略不认识的字段）：`"host": {"lulu": …, "lumei": …}` = 被串门的那只宠物演的动画，有它这次见面就是「恶作剧」（不演合体动画、不冒爱心，来的那只演 `visitor` 动画，主人晚 0.9 秒演 `host` 动画）；`"toast": "…"` = 发的人的宠物回家时说的话（「放完就跑 💨」），代替「送到啦 ❤️」。网页版同样读这两个字段（`web/js/core/reactions.js`）。
- **池子里选哪一段由消息决定**：`host` / `visitor` 池先筛掉这个造型没有的片段，再按消息的 `ts` 取模选（Mac `Reaction.prankPick`、网页 `prankPick`，两边算法一样）：被放屁的噜噜 `ts` 偶数捂脸（`lulu_shy_02`）、奇数抱着手生气（`lulu_angry_01`）。这两段只画了经典造型，别的造型演自己的 `react`，不换衣服。改池子的顺序会改变「哪条消息演哪段」，但不影响兼容。
- 动画片段的 spec 新增 `"allOutfits": true`（只有 `lulu_fart_01` 用）：这段动画进噜噜的每一套造型，和合体动画一样是「可以穿着别的衣服」的唯一例外（穿别的造型时放屁那 3 秒是蓝短裤）；它只被 `fart` 这个表情引用，测试钉死了它不在单击 / 戳一戳 / 小动作 / 停留姿势 / 工具 / 客厅 / 任何别的池子里。
- spec 的 `"name"` 现在可以给同一个 GIF 的另一种剪法起名（`tools/build_sprites.py` 按名字去重，以前按 GIF）：`lumei_stomp_3s` = `lumei_stomp_01` 的前 29 帧（0.8 倍速，3.0 秒），只给 `fart` 用；`生气` 等表情还是完整的 6.3 秒 `lumei_stomp_01`。新片段只进噜妹的 lace 造型（和完整的跺脚一样）。
- 新声音键 `fart`（sounds.json，自定义键，绑在 `lulu_fart_01` 上）= `v7/fart_02.m4a`（合成的「噗～」，`tools/make_fart_sounds.py`）；网页版不放录音，这个键按规则响统一的「啵」。没有新的本地设置键。

## 26. 中转用量：Mac 端少写、会退避（v0.26）

背景：噜噜中转（Cloudflare Free）一天的额度是 10 万次 Worker 请求、10 万次 Durable Object 请求、10 万行写入。之前一台 Mac 不管有没有变化每 20 秒（电池 30 秒）写一次 presence，群每 45 秒一次；中转回 429 以后各个循环照样按原来的节奏重试（一天 20 多万个 429）。线上格式**一个字节不变**（`SelfHostedWire.golden` / `HostedWire.golden` 照样逐字节通过），只改了**什么时候**写、失败以后**多久**再试。

- **配对的 presence（`presence/<座位>`）**：
  - 保活：**55 秒**一次，插电和电池一样（`Presence.heartbeatInterval`，`PowerProfile.ac/battery.heartbeat`）。
  - 有人看得见的变化**马上写**：勿扰、专注、身份（角色 / 模式 / 设备）、城市、App 版本；同一时刻的几个变化合成一次写（两次写至少隔 0.25 秒）。写完保活重新计时。
  - 造型 / 姿势（`outfit` / `pose`，给 TA 的「想 TA」气泡用）：离上一次写满 30 秒才写（以前 5 秒），中间的变化合成一次。
  - 写失败：10 秒后再试，之后翻倍退避，最多等到下一次保活；中转说「等一等」时不发请求（见下）。
  - **为什么 55 秒对老版本安全**：所有客户端（Mac 各版本、网页、Windows、Pixoo）判断「在线」都是 `now − lastSeen ≤ 75 秒`（收的那一端的钟）。`lastSeen` 是开始写的那一刻；最晚的一次保活 = 55 + 3（定时器容差）= 58 秒后开始写，即使这次写用满 10 秒超时也在 75 秒内到达。网页版 / Windows 在同一个座位上「Mac 在线就让位」也用 75 秒，所以让位规则不变。只有一点不同：以前连着丢两次心跳还在线，现在丢一次以后靠 10 秒后的重试补上。
  - 自己的 Firebase（不走中转）也按这个节奏写；TA 的 presence 轮询（插电 15 秒 / 电池 30 秒，只在没有 presence 流时）不变。
  - 退出 / 睡眠时的 `lastSeen: 0` 照旧立刻写。
- **群的 presence（`presence/<位>`）**：这台 Mac **在用**（上次写之后有键鼠输入）时照旧 45 秒一次（`activeAt` 要保持新鲜，几台设备谁写位置的规则（[group-protocol.md §4b](group-protocol.md)，在用 = 60 秒内有输入）不变）；**没在用**时 90 秒一次（`GroupPresence.idleKeepAliveFactor` = 2）。所有版本判断群里在线都是 120 秒，90 + 5（循环粒度）+ 15（超时）= 110 秒，够。状态变化（勿扰、专注、造型、开关客厅）还是马上写，2 秒内的连续变化由心跳循环（≤ 5 秒）合成一次。写失败：10 秒起翻倍退避（以前固定 10 秒）。
- **退避（每一个循环）**：消息流、presence 流（配对和群）、发件箱、presence 写都用带抖动的指数退避（第 n 次等 `[d/2, d]`，`d` 从基数翻倍）：网络错误最多 1 分钟，服务器回了错误（429 / 5xx）最多 5 分钟。连着超过 30 秒的连接才把退避清零（和以前一样）。发件箱从 5 秒起退避；消息流重新连上时马上再试一次，不用等满。群消息 4 次重试遇到 429 不再直接放弃。
- **中转说「等一等」（`RelayGate`，每个服务器一份，配对 / 群 / 小工具共用）**：
  - 429 带 `Retry-After` → 等这么久（1 秒 … 1 小时）；429 不带 → 30 秒；
  - Cloudflare 的额度页面（429 / 503，页面里有错误码 `1027` 或 "daily limit"）→ 至少 10 分钟，没有 `Retry-After` 时 30 分钟，最多 1 小时（额度到 UTC 0 点才恢复；1 小时试一次只花一个请求）；
  - 503 带 `Retry-After`（Durable Object 超额时 Worker 的回答）→ 等这么久（≥ 5 秒，≤ 1 小时）；503 不带、500、502… 只走各循环自己的退避。
  - 等的这段时间里，发往这个服务器的请求**不出本机**，直接当失败（`FirebaseError.throttled`）：消息留在发件箱（不算「没发出去」），presence 下一次保活再试，流按退避重连。
  - 群里 429 不再显示「服务器回了 429」，当作暂时连不上，静静重试。
- **没有新的设置键、配置键或线上字段**；老版本、网页版、Windows 看到的数据和以前一样，只是更新得没那么勤（presence 不变的时候）。

## 27. 中转用量：网页 / Windows 少写、会退避，中转少记账（v0.26）

和第 26 节（Mac）同一套规则、同样的数字，所有客户端表现一致。**线上格式、路径、字段一个都没变。**
实测（本地中转 + 真客户端，空闲配对每台设备每小时）：网页 / Windows 366 → 66 次请求、360 → 66 行写入。

- **写请求不再多一个 CORS 预检**：以前每个 PUT / PATCH 都带 `cache: "no-store"`，Chromium 因此跳过预检缓存，每次写之前都先发一个
  OPTIONS（每台设备每小时 180 个，中转日志里的 204 就是它们）。现在只有读请求 `no-store`；中转的 `Access-Control-Max-Age`
  600 → 86400（Chromium 最多缓存 2 小时）。
- **配对 presence**：保活 **55 秒**（以前 20 秒），自己的计时器，上次写之后正好 55 秒；勿扰 / 专注一变马上写（同一时刻的几个变化
  合成一次，两次写至少隔 0.25 秒）；造型 / 姿势离上一次写满 **30 秒**才写（以前 5 秒），中间的变化合成一次；任何一次写都算保活。
  写失败 10–20 秒后（下一次座位检查）重试。收的一方的 75 秒在线窗口、网页「Mac 在线就让位」的 75 秒都不变（为什么安全见第 26 节）。
- **群 presence**：这台设备在用（上次写之后有输入；Windows 用系统空闲时间）45 秒一次，没在用 90 秒一次（120 秒在线窗口）；
  状态变化照旧马上写。写失败 10 秒起翻倍重试（最多一个保活间隔）。
- **客厅闲逛**：自己宠物闲逛的位置只在**有别的在线成员开着客厅**时才写（以前客厅开着就约 15 秒写一次）；自己屏幕上照样走，拖动永远写。
- **中转说「等一等」**（`web/js/core/retry.js` + `web/js/net/firebase.js` 的 `gateFor()`，每个服务器一份，配对 / 群 / 小工具共用）：
  429 → `Retry-After`，没有就 30 秒；Cloudflare 每日额度（429 / 503，页面里有 `1027` / "daily limit"）→ `Retry-After`，没有就
  30 分钟，至少 10 分钟；503 带 `Retry-After` → 照办（≥ 5 秒）；都不超过 1 小时。这段时间里请求**不出本机**
  （`FirebaseError("throttled")`）；关页面时的「下线」那一下照样发。
- **各循环自己的退避**（消息流、presence 流、轮询、发件箱）：在 `[d/2, d]` 里随机，`d` 从基数翻倍，网络错误最多 1 分钟，
  服务器回了错误（429 / 5xx）以后最多 5 分钟，也不会早于上面的「等一等」结束（再加 1–5 秒）。发件箱从 5 秒起。
  网络恢复 / 页面切回前台时 presence 流立刻重连。
- 眼药水设置的同步读取 10 → 30 分钟一次（页面切回前台时也读）。
- **中转（只加不改）**：429 带 `Retry-After: 30`；Worker 里 Durable Object 抛错时回 **503 + `Retry-After`**（60 秒；像
  「超出每日额度」的错误 1800 秒），以前是 500；Node 版内部错误也是 503。同样大小的心跳只写 **1 行**（以前约 3 行：节点 +
  记账行 `pairs` + 它的 `last_write` 索引）：`last_write` 一个房间最多 1 小时更新一次（只用于 180 天的空闲清理，最多早删 1 小时），
  `bytes` 只在大小变了时更新。Durable Object 每次被唤醒只查一次闹钟；Worker 版 SSE `keep-alive` 25 → 40 秒（客户端 90 秒没动静
  才重连）；Node 版每分钟的统计行多了 `writeStatements`。
- 没有新的 localStorage 键。

## 28. 朋友模式也能用亲密动作，朋友动作优先（v0.26）

规则在 `ContentPolicy`（`Sources/LuluCore/ContentPolicy.swift`）和 `web/js/core/policy.js`，两边由共享向量
`web/tests/vectors/wire.json`（`policy`、`visits.meeting`、`stickerSearch`）对齐。**线上格式没变**：亲密表情还是普通的
`kind: "sticker"` 消息（`stickerId` + 兜底 `text`「[表情] 抱抱」），没有新字段、没有新的设置键 / localStorage 键。

- 「有效模式」不变：一个人 / 任意一方是朋友 = 朋友 / 否则情侣。变的是朋友模式能做什么：
  - `allowsIntimate`：情侣**和朋友**为真（以前只有情侣）；一个人仍然为假（一个人模式的「表情」里没有亲密表情）。
  - 新 `allowsIntimateAutomatically`（JS `allowsIntimateAutomatically`）：只有情侣为真。所有自动 / 随机的选择用它：见面互动池
    （文字、爱心、去找 TA、非亲密表情的池子）、把自己的宠物拖到来访宠物身上、亲密语音（`sounds.json` 的 `intimate` 文件，
    比如「我想你了」）。所以朋友模式的自动选择和 v0.25 完全一样。
  - 新 `prefersFriendActions`（JS 同名）：只有朋友为真。表情面板的顺序：朋友表情在前、亲密表情在后（库里的顺序不变，
    `ContentPolicy.orderedStickers` / `visibleIds(catalog, true, true)`）；快捷栏、「常用」、「更多表情」每组、搜索结果里亲密表情
    都排在后面（`StickerPanel.friendFirst` / `ranked(..., demoted:)`，JS `friendFirst` / `ranked(..., demoted)`）。
    只是显示顺序：存的快捷栏（`stickerQuickBar`）不会被改写；Mac 在朋友模式下改快捷栏时，存下的就是看到的顺序。
    发送次数照样算，自己常发的亲密表情照样会排进「常用」前面。情侣模式顺序和以前一模一样。
  - `Visits.meetingCouple(..., explicitIntimate:)` / JS `meetingCouple({..., explicit})`：消息是**亲密表情**（`stickers.json`
    `intimate: true`，收消息的一方按自己的表情清单判断）时，朋友模式按情侣的规则挑这条表情自己的池子（抱抱 → 各种抱抱）。
    同一个角色（两只噜噜 / 两只噜妹）照旧没有两只一起的动画：各自 `happy` + 爱心，再演 reactions.json 里这个角色的 `visitor`
    小动作（只用当前造型里有的，不换衣服）。打字打「抱抱」「亲亲」不算亲密表情，朋友模式下仍是朋友动作。
- **群（客厅）不变**：群里不出现、不发亲密表情（`ContentPolicy.groupStickers`，网页 / Windows `group-feature.js`、`lounge.js`）。
- **老版本（≤ v0.25）在朋友模式下收到新版本发来的亲密表情**：不会出错。老版本的表情清单里有这些表情（它们从 v0.11 / v0.15 就有），
  气泡照常显示动图；见面时老版本按旧规则把亲密动画过滤掉，池子里没有别的 → 两只一起开心、冒爱心（`bothHappy`），亲亲 / 么么哒
  还会演来访角色自己的小动作；记录里是正常的表情。老版本自己的面板里仍看不到亲密表情（它只是不能发，收到没问题）。
  网页版 / Windows 老版本同理（`world/rules.js` 的旧 `meetingCouple` 同样过滤）。比 v0.15 更老的版本不认识 `mwah` / `mwah2` / `anwei`，
  显示兜底文字「［表情：么么哒］」，和以前收到任何新表情一样。
- 新版本收到老版本发的东西：老版本在朋友模式下发不出亲密表情，所以没有变化。
- 测试：`LuluCoreTests`（v0.26 段：策略真值表、显式 / 自动选择、同角色、面板顺序、默认快捷栏、搜索、客厅），
  `web/tests/friend-intimate.test.mjs`、`misc.test.mjs`、`world.test.mjs` 和共享向量。

## 29. 中转太挤了：说清楚，消息不偷偷晚到（v0.26）

主人的要求：中转真的满了的时候，消息不能先存着、等中转好了再悄悄送到（对方以为是现在发的）。Mac / 网页 / Windows 同一套规则、
同样的字（`Sources/LuluCore/RelayLink.swift` = `web/js/core/link.js`）。**线上格式、路径、字段一个都没变。**

- **为什么连不上**分三种：`offline` 这台设备真的没网（Mac：URLError「没联网」；网页：`navigator.onLine === false`）→
  「未连接：网络断开，正在重试」；`busy` 只对噜噜中转：被中转「等一等」（暂停中）、回了 429 / 5xx / 1027，或者网络是通的却连着
  失败 3 次（真正的 Cloudflare 1027 页没有 CORS 头，网页只看到网络错误）→「噜噜中转现在太挤了，正在等它空出来」；其余
  `unreachable` →「连不上噜噜中转，正在重试」/ 自己的 Firebase「连不上数据库，正在重试」。不是真没网就不说「网络断开」。
- 连不上的时候 TA 的小标签（面板天气卡、Windows 托盘第一行）显示「⚠️ 连不上中转」/「⚠️ 连不上数据库」/「⚠️ 网络断开」，
  不再是旧的「🟢 在线」；客厅「N 人在 · 中转太挤了，等它空出来」。
- **发消息**（配对的文字 / 表情 / 爱心 / 提醒 / 串门，群里的话）：马上发，不行就 2、4、8 秒后再试（共 4 次，约 14 秒）；中转在
  暂停中就当场算失败。还不行 →「没发出去 · 重发」（记录里），**不再自己晚些发出去**。上次退出 / 关页面时还没发出去的，下次打开也是
  「没发出去」，不会自己补发。「重发」= 一条新消息（新的 ts 和 key），旧的那行从记录里拿掉；看起来失败其实到了的（服务器回声），
  标记自己消失。presence / 心跳照旧在后台退避（用户看不到）。
- 每次运行第一次失败时，在那条旁边（Mac 还在宠物旁边弹一次）一行说明：噜噜中转 →「噜噜中转现在太挤了，这条没发出去。可以过一会儿
  点重发；想一直稳定，可以 10 分钟建一个自己的免费数据库 → 怎么建」（帮助页 `#relay-full`；网页新标签页，Windows / Mac 系统浏览器）；
  没网 →「网络断开了，这条没发出去。连上网后点重发」；自己的 Firebase →「连不上数据库，这条没发出去。过一会儿点重发」。之后只有
  「没发出去 · 重发」，Mac 另有一句小提示。
- 本地文件：Mac `outbox.json` 的 `pending` 读进来就变成 `failed`；网页 localStorage `outbox` 多一个 `failedMsgs`（重发要用整条消息）。
  老版本读到这些文件没影响。

## 30. 连接方式升级：噜噜中转改用一条 WebSocket（v0.27）

背景：噜噜中转按 Cloudflare Workers Paid 计费。以前每台设备开 2 条 SSE（Worker 拿着，Worker 和 Durable Object 之间是可休眠的
WebSocket），而**每一次写**（55 秒一次的 presence 保活、消息、已读游标、群心跳、客厅位置）都是一个 HTTP 请求 = 1 个 Worker 请求 +
1 个 Durable Object 请求 + 至少 1 行 SQLite 写入。现在：

- **一个房间一条 WebSocket**：`GET /pairs/<路由 id>/ws`、`GET /groups/<路由 id>/ws`（`Upgrade: websocket`）。Worker 校验路由 id 后把
  升级请求原样交给这个房间的 Durable Object，Durable Object 用 Hibernation API 接住（`acceptWebSocket`，状态放在
  `serializeAttachment` 里，≤ 16 KB，没有任何定时器，所以照样休眠）。之后 Worker 不再参与：连接时 1 个 Worker 请求，客户端发来的每个帧
  = 1/20 个 Durable Object 请求，发给客户端的帧不收费；`{"op":"ping"}` 由运行时自动回 `{"op":"pong"}`（`setWebSocketAutoResponse`，
  不唤醒、不计时长）。
- **帧**（`relay/core/socket.js`，金样本 `relay/spec/ws-frames.json`，Swift 和 JS 两边的测试都用它）：客户端发
  `{"op":"get"|"put"|"patch"|"post"|"delete", "id", "path", "query"?, "body"?, "ifMatch"?, "etag"?}`、`{"op":"sub", "id", "path",
  "query"?}`、`{"op":"unsub", "id", "sub"}`；中转回 `{"id", "status", "body", "etag"?, "retryAfter"?}`（和 REST 的状态码 / ETag /
  Retry-After 一一对应），订阅的事件 `{"sub", "ev": "put"|"patch", "data": {path, data}}`（就是 SSE 的事件）。每个帧都走**和 REST
  完全一样的代码**（`Relay.fetch` / `prepareStream`）：同样的规则、大小限制、每房间限速、412 抢位。
- **presence 不再每次写 SQLite**：通过 socket 写的 `presence/<座位>`（群：`presence/<位>` 和 `presence/<位>/room`）先放在这条 socket
  的状态里并立刻广播；只有这几种时候才写进 SQLite：这个节点第一次出现、签退（`lastSeen` 为 0）、上次存进去已经满 **10 分钟**、这条
  socket 断开时（存它最后的值）。所有读（REST GET、SSE 快照、socket 的 `get` / `sub`）都把内存里的值合进去，所以**老客户端看到的
  presence 和以前一样新**。老客户端（REST）写同一个节点：它的值直接进 SQLite，内存里的旧值作废。
  - 唯一的变旧：Durable Object 被重启（部署、迁移）而 socket 没来得及正常关时，SQLite 里的 presence 最多旧 10 分钟；这时客户端都会重连并
    马上写一次心跳，只是「上次在线」在这几秒里可能早一些。（v0.27.1 起才真是这样：v0.27.0 的 Mac / 网页 / Windows 重连后只按原来的
    55 秒节奏写，对方最多看到这台设备「离线」一个心跳那么久——Windows 虚拟机实测见过 33 秒。现在见下面「断了」。Node 中转正常停下时
    先把 socket 里的 presence 存进库，见 0866e507。）
  - socket 的状态超过约 12 KB（一条 socket 替好几个座位写）时，这次写直接进 SQLite（不会超出 16 KB 的附件上限）。
- **限速 / 防滥用**：每条 socket 自己的帧令牌桶（配对 240 / 分钟、突发 120；群 720 / 分钟、突发 240），超了回 429 + `retryAfter`，
  连续 60 个都被拒就关掉（1008）；帧 > 约 68 KB 关掉（1009）；每条 socket 最多 4 个订阅；**每个订阅算一条流**，和 SSE 一起受
  `maxStreams` 限制（配对 20、群 48），满了就不再接新 socket。中转拒绝 socket（路由 id 不对、太忙、超限、Durable Object 出错）时先接住再
  马上用 **4000 + HTTP 状态码**关掉（4404、4429、4503…，原因里是 `{"retryAfter": 秒}`）——浏览器看不到升级失败的状态码，这样客户端还能
  照 `Retry-After` 办。在 socket 上删除整个房间：先回答，再关这条 socket（其余的马上关）。
- **客户端**（Mac `Sources/LuluSync/RoomSocket.swift`；网页 / Windows `web/js/net/relay-socket.js`）：只对噜噜中转上的房间（托管配对、
  托管群），自己的 Firebase 完全不变（`SelfHostedWire.golden` / `HostedWire.golden` / `net.selfhosted-wire` 照样逐字节通过）。一台设备
  一个房间一条 socket，写、读、两个订阅都在上面。它装在原来的请求 / 流的入口下面：请求变成帧，回答变成同样状态码 / ETag / Retry-After
  的 HTTP 回答；流变成订阅，事件和 SSE 一样，socket 有动静时本地补 `keep-alive`（原来 90 秒的看门狗不用改）。所以 RelayGate / 网页的
  gate、各循环的退避、`RelayLink` / `link.js`、第 29 节的「没发出去 · 重发」规则全部照旧。
  - 保活：60 秒什么都没收到、或什么都没发才发一次 `{"op":"ping"}`（运行时自动回，不唤醒对象，见第 52 节），15 秒没回就当断了。
    配对的 55 秒心跳自己就有回答，平时不用 ping。
  - 断了：等着回答的请求按「连接断了」失败（和 REST 一样由各循环重试），订阅报错、各自按原来的退避重连；socket 重开有自己的退避
    （1 秒起翻倍到 60 秒，带抖动），这段时间里请求走 REST。socket 3 秒还没打开，这个请求就先走 REST。
  - **重连后马上报到（v0.27.1）**：socket 断过（不是自己因为空闲关的）又打开时，或者 socket 开过的房间改成 SSE + REST 时，配对马上写一次
    `presence/<座位>`、群马上写一次 `presence/<位>` 心跳，不等下一次保活。和别的写合并：已经有一次心跳在路上、或者断开以后已经有一次写
    成功了，就不再写；等着的「样子变了」那次并进这次；这次就算一次保活（下一次照常 55 秒后）。只在自己占着座位 / 位时写（网页让给自己的
    Mac 时不写；群里只有正在用的那台写），第一次读座位之前也不写。平时 socket 不断就一次都不多写。Mac：`RoomSocketPool.watchReconnects`
    → `PairChannel` / `GroupChannel.socketCameBack`；网页 / Windows：`RoomSocket.onBack` → `channel.js` / `group-channel.js` 的
    `socketBack`。测试：`web/tests/net.socket.test.mjs`「reconnect: …」（配对、群各一条：断一次 → 正好多一次写），`LuluCoreTests` 的
    「reconnect: …」（真 Node 中转：删房间把 socket 都关掉 → 重连后正好一次）。中转被拒（太挤，4429）的那段时间 socket 也算断了：等中转
    放行、socket 重新打开时同样马上报到（v0.27.0 在虚拟机里是 34 秒后才有心跳）。
  - **自动退回 SSE + REST**：中转回 404 / 426 / 403（老中转没有 `/ws`），或者 socket 连着两次打不开而 `GET /_relay/health`（Worker
    自己答，不进 Durable Object）是好的（公司代理拦了 WebSocket），这次运行（Mac 这个进程 / 网页这个页面）就一直用 SSE + REST，不再试。
    关页面时的「下线」请求照旧是 REST keepalive。
  - CSP：`connect-src` 加了 `wss://relay.richzlulupet.com`（以及本地开发的 `ws://127.0.0.1:*` / `ws://localhost:*`）。
  - 隐藏的测试开关：Mac 启动参数 `--no-relay-socket`（像 v0.26 一样只用 SSE + REST）；Node 中转 `--no-ws`（像拦 WebSocket 的代理）、
    `--metrics-every <毫秒>`。
- **兼容**：老客户端（SSE + REST）和新客户端（socket）在同一个配对 / 群里完全互通——同一个 Durable Object、同一份数据，谁写的都会推给
  所有订阅者（测试：`relay/test/socket.test.mjs`、`web/tests/net.socket.test.mjs` 的混合用例，`tools/e2e_groups_mac.py` /
  `e2e_groups_cross.mjs` / `e2e_solo_join.mjs` 的 `LULU_E2E_SOCKET=mixed`）。新客户端连老中转：升级失败 → 自动 SSE + REST。线上格式
  （信封、路径、字段）一个都没变；没有新的设置键、配置键、localStorage 键。
- **实测**（本地 Node 中转 + 真网页客户端，时间加速 100 倍跑满「一小时」，`relay/scripts/measure-sockets.mjs`；每台设备每小时；
  Worker 请求 = HTTP + 升级，DO 请求 = HTTP + 升级 + 帧 / 20）：

  | 场景 | Worker 请求 | DO 请求 | 写入行数 |
  |---|---|---|---|
  | 配对空闲 | 65 → 0（+ 重连） | 65 → 3.3 | 65.5 → 6.5 |
  | 配对轻度使用（每小时 20 条消息，对方看了） | 84 → 0（+ 重连） | 84 → 4.2 | 95 → 36 |
  | 群空闲（3 人） | 40 → 0（+ 重连） | 40 → 2.0 | 40.3 → 6.3 |

  轻度使用里剩下的行是消息本身和已读游标（它们必须持久）。

- **每月费用**（Workers Paid：$5 / 月含 1000 万 Worker 请求、100 万 DO 请求、5000 万行写入；超出 $0.30 / 百万、$0.15 / 百万、$1 / 百万；
  DO 时长靠休眠约等于 0）。假设每人 1 台设备、每天在线 10 小时（每月 300 小时）、轻度使用；之后每台设备每天重连 4 次（每小时 0.4 次升级）：

  | 人数 | 以前（REST + SSE） | 现在（WebSocket） |
  |---|---|---|
  | 100 | $5.23 | $5.00 |
  | 300 | $5.98 | $5.00 |
  | 1000 | $13.19 | $5.06 |
  | 3000 | $71.37 | $5.47 |

  超出 $5 的部分：3000 人时 $66.37 → $0.47。要在真实账号上确认的：Worker 原样转交升级之后不再为这条连接计费（文档只说「建立连接需要
  一个请求」）、自动回复的 ping 是否算进 20:1。

## 31. 噜妹两套新造型：草莓蛋糕裙（`strawberry`）、香芋紫背带裙（`lilac`）（v0.28）

- 纯加东西：噜妹的造型名多了 `strawberry` / `lilac`（发出后**永远不能改名 / 复用**），排在 `pinkhood` 后面；噜妹 9 → 11 套，两只一共 20 → 22 套。都不是节日限定（`outfits.json` 只有 `label`）。线上格式、Firebase / 中转规则都不变：造型名本来就是任意的短字符串（≤ 64，不带 `/`、`..`），服务器不认造型名。
- **老版本收到不认识的造型名**（消息的 `outfit`、presence 的 `outfit`、群成员资料 / presence 的 `outfit`）都已有兜底，不会崩、不会空白：
  - 串门：`OutfitRules.visitorOutfit`（网页 `visitorOutfit`）——本机没有这套就穿该角色的默认造型（`lace`）。
  - 「想 TA」泡泡：`ThinkOutfit.pick`——不认识的造型名退回「TA 最近一条消息的造型 → 默认造型」（第 12 节）。
  - 客厅：Mac `GroupController.restyle`、网页 / Windows `lounge/clips.js lookOf`——只用本机有的造型，没有就画默认造型。
  - 固定的造型 / 「换回上一个」：只在本机保存；装了新版本固定了新造型、再装回老版本时 `OutfitRules.resolvePin` 改成固定默认造型，历史栈里不存在的名字弹出时跳过（第 1 节 `pinnedOutfit` / `outfitHistory`）。
- 也就是说：新版本的噜妹穿着草莓蛋糕裙去老版本那边串门，老版本那边看到的是蕾丝帽（默认造型），对方升级以后就对了。
- 两套都只用自己的衣服（tasks/lessons.md 2026-12-01）：缺的动作和片段（`run` / `wave`、番茄钟专注的读书片段、喝水 / 站起来提醒的片段、表情反应片段）按原来的规则退回本造型自己的 idle / happy / react / quiet，不会中途换衣服；合体动画和天气片段照旧（和其他造型一样，是允许的例外）。对照表（预览图和处理细节在本地 `design/outfits-v2/build/README.md`）：

  | 场合 | 草莓蛋糕裙 `strawberry`（`costume_lumei_strawberry_*`，`tools/make_strawberry_sources.py` 从 `lumei_more_07` 切出） | 香芋紫背带裙 `lilac` |
  |---|---|---|
  | idle / 停留姿势 | `idle_01`（第 31–52 帧来回播） | `lumei_clap_01` 第 3–34 帧 |
  | quiet | `idle_01` 第 10 帧 | `lumei_clap_01` 第 9 帧 |
  | react | `react_01`（捧手咯咯笑） | `lumei_dance_01` 第 15–27 帧 |
  | happy | `happy_01`（大笑挥手） | `lumei_dance_02` 第 19–36 帧 |
  | sleep | `fidget_01` 第 22 帧（闭眼）呼吸 | `lumei_dance_01` 第 18 帧（闭眼）呼吸 |
  | 小动作 | `fidget_01`、`fidget_02` | `lumei_dance_01` 第 1–39 帧、`lumei_dance_02` 第 0–18 帧 |
  | run / wave | 自己的 idle + 颠着走 / happy | 同左 |
  | 单击搞笑片段、表情反应片段、喝水 / 站起来 / 休息 / 眼药水 | 没有（都只画了默认造型）→ react / happy | 同左 |
  | 番茄钟专注 | quiet 静止帧 | 同左 |
  | 客厅 | 走 = idle，拖 = react，跳 = happy，挥手 = react，困了 = sleep，嘘 / 专注 = quiet | 同左 |
- `assets/cutout_fixes.json` 新选项 `"padTop": N`（`tools/build_sprites.py`）：抠图裁好以后在上面加 N 行透明，草莓蛋糕裙的原片取景顶满画面，不加的话在 App 里比别的套大一圈（App 把待机画布画成 170 pt 高）。只影响打包时生成的帧。
- 网页 / Windows：`web/assets/manifest.json` 的 `characters.lumei.order` / `outfits` 多了两项，字段不变（第 20 节：manifest 的字段只能加）；老的网页缓存里的旧 manifest 没有这两套，同样走上面的兜底。没有新的本地设置键。

## 32. 试玩造型（`"trial": true`）：只在「选择造型 → 试玩造型」里，不参加自动换装（v0.28 评审分支）

- 25 套待评审的造型（噜妹 5 套：`dotdress` `pinkbear` `knitset` `tutu` `sunhat`；噜噜 20 套：`knitset` `frogcap` `ninja` `redcoat` `leafhood` `nightcap` `crayfish` `stitch` `bunnyhat` `bearwings` `snowscarf` `dino` `hula` `watermelon` `fairy` `robe` `crocbox` `army` `cowboy` `santa`）在 `assets/sprites.json` 里标了 `"trial": true`，原样写进 `Resources/Sprites/<角色>/outfits.json` 和 `web/assets/manifest.json` 的 `characters.<角色>.outfits.<id>.trial`（第 20 节：只加字段）。排在正式造型后面；正式造型还是噜噜 11 + 噜妹 11。
- 新版本的规则（Mac `SpriteCatalog.trials` / `regularOutfits`、`OutfitChoice.list(trials:)`；网页 / Windows / Android `core/outfits.js regularOutfits`、`choices(..., trials)`、`ui/outfits.js outfitMenu`）：
  - 「选择造型」里正式造型照旧，试玩的放在最后一个子菜单「试玩造型」里，随时能选（`santa` 虽然标了 `christmas`，在试玩菜单里不受季节限制）。
  - 启动时的造型、每 30 分钟自动换装、「换个造型」**只从正式造型里挑**，所以用户不会被自动换成试玩造型；圣诞节优先也只给 `xmastree`。手动选了试玩造型、没固定的话，下一次自动换装会换回正式造型；固定了就一直穿着（和固定别的造型一样）。
  - 群设置 / 网页客厅的造型下拉框：试玩的排在最后，名字后面加「（试玩）」。网页「单人设置」里不列试玩造型（和节日限定一样）。
- 老版本：不认识 `trial` 字段（`OutfitIndex` 只读 `season` / `label`），会把试玩造型当普通造型（菜单里混在一起、参加自动换装）——只有装了这个评审分支打包的 App 才有这些造型，所以不影响线上用户。对方是老版本、我穿试玩造型串门：老版本没有这套 → 默认造型（第 31 节的兜底）。
- 正式上线某一套 = 在 `assets/sprites.json` 里去掉它的 `"trial": true` 重新打包；不要的 = 删掉条目（造型名已经发出过就**不能复用**）。
- **发版时（第 33 节）**：评审完，`stitch`、`cowboy` 删掉，其余 23 套都去掉了 `"trial": true`，所以发出去的 App / 网页里**没有试玩造型**；试玩造型的代码留着（没有试玩造型时「试玩造型」子菜单不出现），以后再有待评审的造型照这一节的规则走。

## 33. 23 套新造型转正，删掉星际宝贝和牛仔（v0.28）

- 评审结果（主人定的）：噜噜 `stitch`（星际宝贝连体衣，像迪士尼的史迪奇，有版权风险）和 `cowboy`（牛仔，素材不完整）**删掉**——`assets/sprites.json` 条目、只有它们用的源 GIF（`costume_lulu_stitch_idle_01`、`costume_lulu_cowboy_01` / `_02`）、`SOURCES.txt` 行、`cutout_fixes.json` 条目、生成的 `Resources/` 片段和网页精灵图都没了。这两个名字**永远不要复用**（评审分支打包的 App 发出过）。
- 其余 23 套去掉 `"trial": true`，成了普通造型：进「选择造型」的普通列表、启动时的造型、每 30 分钟自动换装和「换个造型」，和别的造型一样。排在原来的造型后面，大致按评审分数从好到差：
  - 噜噜（11 → 29）：`frogcap` `leafhood` `bearwings` `robe` `knitset` `redcoat` `nightcap` `dino` `hula` `crayfish` `fairy` `ninja` `bunnyhat` `snowscarf` `watermelon` `crocbox` `army` `santa`
  - 噜妹（11 → 16）：`dotdress` `pinkbear` `knitset` `tutu` `sunhat`
  - 一共 45 套（第 31 节的 `strawberry` / `lilac` 算在噜妹的 11 套里）。
- `santa`（圣诞老人）保留 `"season": "christmas"`：现在和圣诞树一样是「节日限定」，只在 12 月能选、参加自动换装（当季权重 4，和圣诞树一样）；12 月启动时的造型还是圣诞树（排在前面的当季造型优先）。
- 线上格式、Firebase / 中转规则都不变（造型名是任意短字符串，服务器不认造型名）；`outfits.json` / manifest 只是多了条目、少了 `trial` 字段。
- **老版本收到不认识的造型名**（我穿着 `frogcap` 串门、发消息、群里的 presence）：第 31 节的兜底照旧——串门 `OutfitRules.visitorOutfit` / 网页 `visitorOutfit` 退回该角色的默认造型，「想 TA」泡泡 `ThinkOutfit.pick` 退回最近一条消息的造型 → 默认造型，客厅 Mac `GroupController.restyle`、网页 / Windows `lounge/clips.js lookOf` 只用本机有的造型。不会崩、不会空白，对方升级以后就对了。
- 装过评审分支（有试玩造型）的 App 再装正式版：固定的是 `stitch` / `cowboy` 的话，`OutfitRules.resolvePin` 改成固定第一套能穿的造型；「换回上一个」历史里的这两个名字弹出时跳过（第 1 节）。

## 34. 自定义提醒（PR #5，Mac）

> v0.30 起不再「只在这台 Mac」：配对时在我的几台设备间同步，规则也改了一处（按间隔改成固定节拍）。见第 41 节；下面是 v0.29 的原样记录。

- **新本地键 `customReminders`**（第 1 节表格）：只存在这台 Mac 的这个 profile 里，**不写 Firebase / 中转，不同步到网页版、Windows、我的其他设备**。老版本不认识这个键、不读不写，降级再升级后提醒还在。
- 解码是整个数组一起：以后给 `schedule` 加新的方式（新的 case）时，老版本会把整个数组读成空——但它不会写这个键，所以数据不会丢；新版本自己要能读老的两种。
- 新的 `HousekeepingTask.customReminders`（wall clock）只是 app 内部的计时挂点，不涉及数据格式。
- 规则（`CustomReminder`，LuluCore）：按间隔 = 从启用 / 上次提醒起每 N 分钟（1…10080）；每天定时 = 本机当前时区的几个时间点（最多 24 个），夏令时跳过的时间在跳过后的第一刻提醒，重复的一小时只提醒一次。漏掉的合成一次；最近一次漏掉的超过 2 小时（`catchUp`，和眼药水一样）就不补，安静地接着排。「等会儿」= 10 分钟后再提醒（`--demo-snooze-delay S` 改成 S 秒，测试用）。名称最多 40 个字，最多 20 条。
- 和喝水 / 站立 / 眼药水一样：勿扰、专注时照常提醒；桌宠藏起来或全屏时等它回来。

## 35. iPhone / iPad 版（ios/，v1 原型，只在模拟器上）

不改任何线上格式、规则或路径。它和 Windows / Android 一样就是网页版：App 包里带着
`web/`（`lulupet://app/` 这个固定的源，localStorage / IndexedDB 一直在），同一套 E2E、同一条中转 WebSocket、自己的 Firebase 也一样。

- **配对**：设备 id 照旧 `web-…`，presence / 设备表 / 让座规则和网页版完全一样（Mac 的 `SeatClash` 和网页 `seat.js` 只认 `web-`，
  换前缀会被当成另一台 Mac）。所以 iPhone 在配对里就是一台「网页」：遇到在线的 Mac 让座，角色 / 模式 / 城市照抄座位上的。
- **群**：设备 id 是 `ios-…`（桥的 `groupDevicePrefix`；`groupDeviceId` 用的是和 Android 分支一字不差的同一段代码）。群的「谁来写
  我的位置」只看是不是 `web-` 开头（`isDesktopDevice`，Mac `GroupSeat` 同一条），所以 iPhone 在群里算桌面端：正在用的那台说了算；
  都没在用时会从一个没在用的网页标签手里接过来。iOS 在后台约半分钟后就暂停，presence 随之过期，别的设备自然接手，
  所以揣在兜里的手机不会一直占着位置。`web/tests/ios.test.mjs` 钉住。
- **通知**走原生（`luluDesktop.notify`，字段和 Windows 一样）；按钮、点通知、划掉照样回到网页的 `notify.onAction`。
  没有 Web Push、没有 APNs：后台约半分钟以后的消息要等打开 App。
- **小组件**只读 App 写进 App Group 的快照（`web/js/ui/native-snapshot.js`，`v: 1`）；按钮排队，App 打开后用网页自己的
  `__luluAct` 发出——线上看到的就是一条普通的爱心 / 喝水提醒。快照以后加字段时旧小组件忽略不认识的字段；改 `v` 要两边一起改。

## 36. Android 版（android/，v1 原型，侧载 APK）

不改任何线上格式、规则或路径。它和 Windows 一样就是网页版：APK 里带着 `web/`（`WebViewAssetLoader` 从
`https://appassets.androidplatform.net/` 提供，源固定，所以 localStorage / IndexedDB 一直在），和网页版走同一套 E2E、同一条中转
WebSocket（v0.27 §30，55 秒保活和退避都是网页版自己的代码）、自己的 Firebase 也一样。

- **配对**：设备 id 照旧 `web-…`（`web/js/ui/store.js`），presence / 设备表 / 让座规则和网页版完全一样。故意不用 `and-`：Mac 的
  「座位冲突」只放过 `web-` 开头的设备（`SeatClash`，`LuluCoreTests`「only the exact web- prefix is exempt」），网页版 `seat.js` 也只
  认 `web-`；换前缀会让 Mac 以为座位上来了另一台 Mac。所以 Android 在配对里就是一台「网页」：遇到在线的 Mac 让座，角色 / 模式 / 城市
  照抄座位上的（v1 没有 Windows 那样「没有 Mac 时自己设置身份」的替身，见 android/README.md 的「还没做」）。
- **群**：设备 id 是 `and-…`（`groupDeviceId`，桥上的 `groupDevicePrefix`；Windows 是 `win-`）。群的「谁来写我的位置」规则只看是不是
  `web-` 开头（`isDesktopDevice`，Mac `GroupSeat` 同一条），所以 **Android 在群里算桌面端**，和 Mac / Windows 一样：正在用的那台说了算；
  都没在用时，Android 会从一个没在用的网页标签手里接过来（它常驻后台，像家里的电脑）。理由：前台服务让它一直在线、有悬浮的宠物；
  手机网页标签则常被系统冻结。`web/tests/android.test.mjs` 钉住这几条。
- **悬浮窗**里跑的是 `index.html?window=pet`（网页版的「桌宠小窗」，`web/js/ui/petpopup.js` 的锁 `lulupet-petwindow`）：它开着时 App 里的页面停在
  parked 页，所以同一台手机上永远只有一份网页在连。
- **通知**走原生（`luluDesktop.notify`，字段和 Windows 一样）；按钮和点击照样回到网页的 `notify.onAction`。划掉自己的提醒 =
  `close`（和浏览器的 Service Worker 一样）。
- 没有 Web Push（没有 FCM）：后台靠前台服务「噜噜在线中」一直连着。
- **v2（开机自启、电池白名单）**：线上格式、规则都不变，只多了 App 自己的 SharedPreferences `lulu` 键：`autostart`（没写过 = 跟着
  `overlayWanted`，第一次打开悬浮窗时写成 true）、`configured`（开机时网页还没跑，靠它判断配没配过；v1 没有这个键，升级上来时从
  `offeredOverlay` / `overlayWanted` 推断）、`askedBattery`（电池白名单的提示只问一次）。装回 v1：这些键没人读，v1 照旧（没有开机自启）。
  从 v1 覆盖安装（同一把签名钥匙）：配对、聊天记录、悬浮窗设置都在，`MY_PACKAGE_REPLACED` 让悬浮窗当场回来（实测，见 design/android-v2）。
- **实验版发布（v0.29）**：GitHub release 附 `LuluPet-Android.apk`（固定的名字，`scripts/android_build.sh`；versionCode = 主×10000 + 次×100 + 修订，
  只增不减）。发布签名就是 v1 / v2 测试版用的那一把（备份在仓库外 `~/LuluPet-keys/android/`），所以测试版能直接覆盖安装。
  新版本提醒（`UpdateCheck.kt`）只多了 SharedPreferences `lulu` 的 `updateLatest`（查到的最新版本；不比装着的新就不显示）、`updateNotified`
  （弹过通知的版本）；只读 GitHub 的 `releases/latest`，不碰中转、Firebase 和线上格式。装回老版本：这两个键没人读。

## 37. Windows / Linux 一键更新（v0.29）

（编号跳过 35：iOS 分支已经占了 §35；§36 是 Android。）

- **新的 release 资产（发版约定，冻结）**：每个附带的 Windows 安装包 / Linux 包旁边多一个 **`<文件名>.sig`**（`LuluPet-Windows-Setup-x64.exe.sig`、`LuluPet-Windows-Setup-arm64.exe.sig`、`LuluPet-Linux-{x64,arm64}.{AppImage,deb,rpm}.sig`，.rpm 是 v0.29.0 之后加的）：该文件原始字节的 Ed25519 签名，base64 文本，和 `LuluPet.zip.sig` 同一把钥匙、同一个 `scripts/update_signing_key.sh sign`（`scripts/release.sh` 的 `sign_installers`）。安装包的文件名也冻结：客户端按名字找 `LuluPet-Windows-Setup-<arch>.exe` / `LuluPet-Linux-<arch>.AppImage`。
- **带版本号的副本（给人手动下载，v0.33.0 起补传）**：每个 release 在固定名资产之外**多传**一份副本：`LuluPet-vX.Y.Z-Mac.zip`、`LuluPet-vX.Y.Z-Windows-Setup-x64.exe` / `-arm64.exe`、`LuluPet-vX.Y.Z-Android.apk`、`LuluPet-vX.Y.Z-Linux-{x64,arm64}.{deb,rpm,AppImage}`（内容和对应的固定名文件逐字节相同，**没有 `.sig`**）。更新器和 README 的 `releases/latest/download/<固定名>` 链接**只认固定名**，一个都不能改名或删除；副本只是让下载下来的文件名带版本号。命名在 `scripts/release_versioned_names.sh`（`release.sh` 与补传脚本 `scripts/release_add_versioned_copies.sh <版本>` 共用）。
- 客户端（`windows/update-check.js`，公钥 `windows/update-key.js` = `UpdateKey.swift`）：没有 `.sig`、签名不对 → 不运行，提示后留「去下载」。下载地址白名单、`--update-feed` 只认 https / 本机 http，和 §10 的 Mac 规则一样。
- **v0.28.x 及以前的 Windows / Linux 客户端没有一键更新**（只有「去下载」），也不认识 `.sig`：它们照旧只看 `tag_name`，多出来的资产不影响。从它们升级要手动装一次 v0.29+。
- 数据：没有新的远端字段。`desktop-prefs.json` 里沿用 v0.2x 的 `updateNotified`（已经提醒过的版本）。安装包只换安装文件夹里的程序，`%APPDATA%\LuluPet-Windows`（Linux：`~/.config/lulupet`）不动；开机启动项指着同一个 exe，不变。
- 静默安装用 electron-builder 的 `--updated`：旧版本的卸载程序带 `--updated` 运行（不问删数据、不删开机启动项和桌面快捷方式，`installer.nsh` customUnInstall 的 `${isUpdated}`），和手动覆盖安装一样。

## 38. 噜噜中转的每日汇总统计和「意见反馈」收件箱（中转，§38）

- **只改中转**（`relay/core/stats.js`、`relay/core/feedback.js`、Worker、Node 版）；客户端一个字节都没变，线上格式（路径、信封、帧）
  没变，老客户端、新客户端、自己的 Firebase 都不受影响。反馈的客户端界面另做，按这里的接口。
- **默认关闭**：Worker 要有 `STATS` 绑定 + `STATS_TOKEN` 密钥，Node 版要 `--stats-token-file`。没装令牌时和以前完全一样
  （`/_relay/stats`、`/_relay/feedback` 是普通 404）。
- **Cloudflare 迁移**：`wrangler.toml` 新增 Durable Object 绑定 `STATS`（类 `RelayStats`）和迁移 `tag = "v2"`、
  `new_sqlite_classes = ["RelayStats"]`。只是新增一个类，`PairRelay`（v1）和所有房间的数据不动；回滚到老代码时 v2 的类还在配置里
  会报错——回滚要用同一份带 v2 的 wrangler.toml，并保留 `RelayStats` 的导出（或者加一条 `deleted_classes` 迁移，那会删掉统计和反馈）。
- **记什么**（详见 relay/README.md「统计与意见反馈」）：北京时间每天每小时的请求 / 帧次数，按房间类型、客户端（User-Agent 里的平台
  + 版本）、做什么（读 / 写 / 订阅 × 哪一区）、结果（2xx / 4xx / 429 各类 / 5xx）、国家（两个字母）。日活设备、活跃房间用
  「当天随机盐的 HMAC」去重：盐和哈希两天后删，只留数字；计数留 90 天。不记内容、不记 IP、统计库里没有任何原始 id。
- **socket 附件多了 `st`**（客户端标签、国家、按小时的帧计数、最多 4 个设备 id；≤ 约 2 KB，攒满就发掉）。老对象里已经开着的 socket
  没有 `st`：照常工作，只是第一帧时才建（客户端标签记为 `other`）。presence 留在附件里的上限（`MAX_HELD_STATE` 12 KB）照旧，`st`
  占用的那点空间可能让极少数替很多座位写的 socket 更早改为直接写 SQLite（行为本来就允许）。
- **反馈**：`POST /_relay/feedback`（CORS 任何来源）→ 201 / 400 / 413 / 429；同一发送者每小时 ≤ 5 条（发送者 = HMAC(当天盐, IP 的
  哈希)，只留两个小时），全中转每天 ≤ 500 条；存正文、可选的联系方式、平台、版本、国家，180 天删；`GET` / `DELETE` 要统计令牌。
- **费用**：每天 50 万请求时约 ≤ 2.5 万个额外 DO 请求、约 3 万行写入（Workers Paid：≤ $0.11 / 月，行数在含量以内），Worker
  请求不增加。
- **修了**（来自 fix-relay-429 分支）：`worker/src/index.js` 导出了常量 `THROTTLE_MEMO_MS`，workerd 拒绝启动（本地 `wrangler dev`
  直接失败，部署也会失败）。常量和每个 isolate 的状态挪到 `worker/src/isolate.js`；主模块只导出函数和类。
- 测试：`relay/test/stats.test.mjs`、`feedback.test.mjs`、`report.test.mjs`；`npm run test:worker` 在 `wrangler dev --local` 上跑统计和
  反馈的一条完整路径。
- **v0.29.1 补充：客户端自己报平台 + 版本（只为统计）**。第一天的统计里有 10 台设备是 `other`、Mac 只有 build 号，所以：
  - Mac 发往噜噜中转（有 socket 池的房间）的 REST、SSE 和 WebSocket 升级请求带一个头 `X-LuluPet-Client: mac/0.29.1`
    （`Sources/LuluSync/RelayClientTag.swift`；不是浏览器，不会多出预检）。发往自己的 Firebase 的请求不带。
  - 网页 / Windows / Linux / 安卓打开 WebSocket 时在地址后面加 `?c=<平台>-<版本>`（`web/js/net/relay-socket.js` `withClientTag`：
    windows / linux / android / ios 来自 `window.luluDesktop`，网页来自 version.json，还不知道版本时不加）。**REST 请求不加任何东西**：
    浏览器里自定义头会让每个请求多一个 CORS 预检，查询参数也不必（现在几乎所有请求都走 socket）。
  - 只有平台和版本（`^(mac|windows|linux|android|ios|web)[-/]\d+\.\d+\.\d+$`，别的一律不认），不是设备、配对或人的标识。
  - 中转（`clientOfRequest`）：有合法的标签就用它（「mac 0.29.1」「web mobile 0.29.1」…），否则照旧看 User-Agent；以前的 `other`
    细分成 `bot`、`script <curl|node|python|…>`、`unknown cfnetwork`、`unknown empty`、`unknown`。**兼容**：中转本来就不认识的查询参数
    一律忽略（`parseQuery`），所以新客户端连还没部署这次改动的中转、老客户端连新中转都和以前一样；Firebase 不受影响（不带）。
  - 同一版本的 Mac 小工具同步（眼药水 `tools/<座位>/eyedrops`）改走房间的 `exchange`：在噜噜中转上就是走 socket（以前每次都是
    REST：每台 Mac 每小时约 6 个 Worker + 6 个 DO 请求 → 6 个帧 = 0.3 个 DO 请求）。路径、封装、内容一个字节都没变。
  - Worker 把它认出来的客户端标签放进转给 Durable Object 的升级请求（`x-relay-client`，和 `x-relay-ip` 一样会覆盖客户端自己发的），
    socket 的帧按它记；没有标签的 socket（统计开启前就连着的）记为 `unknown socket`（以前混在 `other` 里）。
- **v0.30.3 补充（只改中转和日报，客户端不变）**：
  - **新的结果类 `2xxedge`**：≤ 0.25 客户端的小工具读取由 Worker 的边缘缓存回答（§42「边缘缓存」），照样算一个请求、照样记它的
    客户端和 `rest.r.tools`，只是结果记成 `2xxedge`（像 `429memo` 一样表示「没进 DO」）。日报：算成功、不算出错；算 Worker 请求、
    不算 DO 请求。老日报脚本不认识它也不会坏（只会把它当成一种非 2xx 列出来）。
  - **新字段 `sources`（单台设备的请求量）**：`GET /_relay/stats?day=` 的顶层、`?days=N` 每天里都有（没有数据 = `null`）：
    `{count, total, median, p90, max, hist: {"1-9", "10-99", "100-999", "1k-9.9k", "10k+"}, top: [{h, client, n, kinds}]}`。
    「来源」= 同一个房间里的同一个客户端标签（大多数时候就是一台设备）；`n` = 它当天的请求 + socket 帧（HTTP 由 Worker 的
    isolate 数，帧由 socket 自己数；房间 id 认不得的 404 不算），`kinds` = 它最多的 3 种「做什么」，`top` 是量最大的 10 个，
    `h` = 当天加盐哈希的前 8 位十六进制。存法和日活设备一样：发出去前先 `SHA-256("lulupet-stats:s:<房间>|<客户端>")`，统计对象里再
    `HMAC(当天的盐, …)`，存进新表 `stats_src(day, h, label, n, k)`（`CREATE TABLE IF NOT EXISTS`，不用迁移）；盐 D + 2 天删掉时这些
    行一起删，只把汇总（不带 `h`）存进 `stats_days`。所以**跨天认不出同一个来源**，统计库里没有房间 id、设备 id、IP。`distinct`
    的格式不变。
  - 费用：每次发统计多写「这一分钟里出现过的来源」各 1 行（主要是还在走 REST 的旧客户端；几十个来源 → 每天约 1–3 万行，远在
    5000 万行 / 月的含量以内），不多任何 DO 请求。
  - 日报（`scripts/relay_daily_report.mjs`）多了「升级采用」（读仓库 VERSION + assets/changelog.json：最新版各平台采用率、发布第几天、7 天趋势、≤ 0.25 占比；版本未知不进分母；阈值常量 `LATEST_SHARE_MIN` 30% / `LATEST_SHARE_AFTER_DAYS` 3 天 / `OLD_SHARE_MAX` 15%，超了建议在评论区发升级提醒）、「最近 7 天」（日活设备、活跃房间、配对、群，表 + 小柱状图）、「本月用量预估」
    （最近 7 天里有数据的日子的日均 × 30，对比 Workers Paid 每月 1000 万 Worker 请求、100 万 DO 请求；超出按 list price
    Worker $0.30 / 百万、DO $0.15 / 百万估，常量 `PLAN`，以 Cloudflare 后台为准）、「单台设备的请求量」（超过中位数 10 倍且
    ≥ 1000 次 / 天的来源：客户端版本、每小时、主要在做什么），小工具读取里列出边缘缓存答了多少次。

## 39. 造型衣橱：outfits.json 的 `since`、`outfitRotationExclude`、`Resources/OutfitThumbs`（Mac v0.30）

- **outfits.json 多一个字段 `since`**（这套造型是哪个版本加的，比如 `"0.28"`）：`assets/sprites.json` 里写，`tools/build_sprites.py`
  原样抄进 `Resources/Sprites/<角色>/outfits.json`（只加字段，第 20 节）。现在 v0.28 加的 25 套（噜噜 18、噜妹 7）标了 `"0.28"`。
  造型衣橱给「`since` 最新的那一批」打「新」（`Wardrobe.newestSince`，按版本号比，不按字符串）；下次加造型标新的版本号，「新」自动挪过去。
  老版本的 `OutfitIndex` 只读 `season` / `label` / `trial`，不受影响。网页的 `tools/build_web_assets.py` 也把 `since` 抄进
  `web/assets/manifest.json` 的 `characters.<c>.outfits.<o>.since`（没有就不写；只加字段，别的素材一个字节都不变），网页衣橱用同样的
  「`since` 最新的那一批 = 新」（`web/js/core/wardrobe.js` `newestSince`，按版本号比）。网页第一版衣橱按「上次打开衣橱以后新加的」
  打「新」，记在本机 `lulupet.outfitSeen`；现在不用了，启动时删掉这个键。
- **新的偏好键 `outfitRotationExclude`**（每个 profile 一份，`{角色: [造型名]}`，排好序；空了就删掉这个角色）：造型衣橱里「不想自动换到它」。
  自动换装、「换个造型」/「随机换一套」、启动时（没固定时）的造型都从 `OutfitRules.rotationPool(regularOutfits, excluding:)` 里挑；
  全部都排除 = 不排除。手动点、固定、TA 来串门穿的造型都不受影响。已经不存在的造型名留在里面也没事。老版本不认这个键，照旧全部轮换。
  网页 / Windows / Linux / 安卓也一样：本机 `lulupet.outfitRotationExclude`（同样的 `{角色: [造型名]}`、排好序、空了删掉这个角色，
  一个角色都没有了就删掉整个键），`web/js/ui/outfits.js` 的自动换装、「换个造型」/「随机换一套」和打开时的造型都从
  `rotationPool`（`web/js/core/outfits.js`）里挑；试玩造型不能标。家里的 Mac 占着座位时网页衣橱只能看，这个也改不了（造型听 Mac 的）。
  不跨设备同步（Mac 的偏好也是每台 Mac 各自的）。
- **「自动换装（每 30 分钟）」开关没有新键**：开 = 没有固定（`pinnedOutfit` 里没有这个角色），关 = 固定现在穿的这套。所以和 🍊「固定这套造型」
  永远一致。
- **缩略图 `Resources/OutfitThumbs/<角色>/<造型>.png`** + `thumbs.json`（`{造型: {"w", "h"}}`）：`tools/build_outfit_thumbs.py` 从已经打好的
  idle 片段第一帧做（裁到不透明的部分，160 px 高、最宽 200 px，透明底，256 色 PNG，共约 340 KB）；`build_sprites.py` 最后会调用它，
  单独跑也行（只读 Resources，不碰 GIF，`Resources/Clips` 一个字节都不变）。缺了某张缩略图时 App 退回到解 idle 第一帧。
- 🍊 →「选择造型」子菜单最上面多了「打开造型衣橱…」和一条分隔线，下面的造型列表和「试玩造型」子菜单不变（日志里的
  `outfit menu: 选择造型: …` 只列造型行，格式不变）。

## 40. 噜噜中转发网页推送（Web Push，v0.30）

- **新东西都是"加"的**：线上格式（信封、presence、socket 帧、`push/<seat>/<id>`、`devices/<seat>/<id>` 的路径和字段）没有改名、
  没有删字段。自己的 Firebase 的推送路径（`functions/`、`web/js/net/vapid.js` 的公钥）一个字节都没变。
- **中转**（`relay/core/push.js`、`relay/core/webpush.js`）：一条**新**消息（这次写入才出现的 key；同一条重发不算）写进托管配对后，
  按明文的推送提示 `p`（`m` / `r` / `a`；`0` 或没有 = 不推）、收件座位的 `push` / `presence`（`lastSeen` / `device` / `q`）/
  `devices` 判断推给哪些订阅——规则就是 `functions/src/rules.js` 的 `whereIs` / `shouldSend` / `messageTargets`（§18 的路由矩阵），
  勿扰 / 专注改看 `q`（有 `q` 且 `q == 0` 或 `q > 现在` = 安静 → 静音推送，`prefs.dnd == "skip"` 时不推）。群和 compat 模式不推；
  没有眼药水推送（眼药水的时间表是密文）。`ts` 早于 6 小时不推。
- **推送内容**（`sw.js` 读）：`{v: 1, kind: "sealed", key, tag: "msg-<key>", p, title, body, sealed?, silent?}`。`sealed` = 消息信封
  原样（中转读不了）；`title` / `body` 是不含内容的备用文字（`m`「TA 给你发了一条消息」、`r`「TA 给你发了一个提醒」、
  `a`「TA 回复了你的提醒」）。整个负载超过一条推送能装的 3993 字节时去掉 `sealed`。不带路由 id、配对码。
  老的 `sw.js`（没更新的网页）收到 `kind: "sealed"` 会当成 `message` 显示备用文字——不会崩、不会漏通知。
- **网页**：`sw.js` 从 IndexedDB `lulupet-push` / `keys` / `pair` = `{routingId, key}` 取**不可导出的** AES-GCM `CryptoKey`
  （`web/js/net/push-keys.js`，开推送 / 每次启动 `refresh()` 时写，关推送或订阅丢了时删），按 §23 的 AAD 解开，再用和
  `functions/src/rules.js` `messagePush` 一样的文案显示（`web/tests/push.test.mjs` 对照）。解不开 → 备用文字。
  订阅记录在托管配对里**不写** `ua`、`tz`，`prefs.eyedrops` 恒为 false。中转的 VAPID 公钥从 `GET <中转>/_relay/push/key`
  取（`{publicKey}`，网页缓存一天；404 = 这个中转不发推送，设置里显示「推送服务还没开通」）——不是 `vapid.js` 里自己 Firebase 那把，
  所以同一个浏览器从自己的 Firebase 换到中转时 `enable()` 会按新公钥重新订阅（已有的「公钥不同就退订重订」逻辑）。
- **中转的订阅规则（hosted 模式，更严）**：`push/<seat>/<id>` 只能有 `endpoint` / `keys{p256dh, auth}` / `device` / `phone` / `tz` /
  `at` / `key` / `prefs` / `vis`；`p256dh` 87 个 base64url 字符、`auth` 22 个；**`endpoint` 只能是浏览器推送服务的 https 地址**
  （`fcm.googleapis.com`、`*.push.apple.com`、`*.push.services.mozilla.com`、`*.notify.windows.com`，不带端口和用户名）——中转会向这个地址
  发请求，别的地址一律 403。每座位 ≤ 8 个订阅（没变）。中转上以前没有任何客户端写过订阅（托管版之前不推送），所以不影响已有数据。
- **设备使用记录**：托管配对里网页现在也写 `devices/<seat>/<deviceId>`，但**只在这个座位有推送订阅时**（10 分钟查一次
  `push/<seat>?shallow=true`，开 / 关推送时马上再查）；Mac 的托管配对从一开始就是这个规则（`PairChannel.activityDeviceAllowed`）。
- **退订**：推送服务回 404 / 410 → 中转用一次内部 `PATCH push/<seat>` 删掉那条订阅（流 / socket 会看到删除）。其他错误只计数。
- **合并**：同一个订阅 30 秒内只推一条 `m` / `a`（`r` 每条都推）。记在房间对象的内存里（对象被回收就忘了：最多多推一条），没有定时器、
  不写存储。
- **统计**（§38 开着时）：每条推出去的消息一批计数，`pairs|relay|push.<fcm|apple|mozilla|wns|other>|<2xx|gone|429|4xx|5xx>` 和
  `push.coalesced|skip`；`scripts/relay_daily_report.mjs` 单独列「网页推送」，不算进请求数和计费估算。
- **部署**（作者）：`scripts/relay_push_setup.sh` 生成 `~/LuluPet-keys/relay-vapid.json`（600）并打印三条
  `wrangler secret put VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT`；装上、部署后中转才推送。没装 = 和以前一样
  （`/_relay/push/key` 404，网页不显示开关）。`wrangler.toml` 不用改（没有新绑定、没有迁移）。回滚到老代码：订阅记录留在中转上
  但没人用，无害；新网页拿不到公钥时不提供开关。
- **费用（Workers Paid）**：每条推送 = 房间对象里一次出站 `fetch`（不是 Worker / DO 请求）+ 约 1–2 ms CPU（ECDH + HKDF + AES-GCM；
  VAPID 签名每个推送服务每 11 小时一次）+ 等推送服务回话的墙钟时间（约 0.1–0.3 s，对象本来就因为这次写入醒着）。按每天 1 万条推送：
  约 30 万条 / 月 × 0.128 GB × 0.3 s ≈ 1.2 万 GB-s（含量 40 万 GB-s 以内），统计开着时另加约 30 万个 RelayStats DO 请求（含量
  100 万以内）。超出含量时上限约 $0.2 / 月。另外开了推送的座位多了设备使用记录的写入（每台在用的设备最多每分钟 1 次、空闲时每 5 分钟
  1 次），都在行写入含量以内。
- **不在这次范围**：Windows / Linux / 安卓 App（Electron、WebView 没有 Web Push，它们开着时自己提醒）；iPhone 原生 App（分支
  `worktree-agent-a4b7c36e6b9ec557f`，WKWebView 里没有 Web Push，以后要推送得走 APNs）。
- 测试：`relay/test/push.test.mjs`（RFC 8291 测试向量、VAPID JWT 校验、订阅增删、路由矩阵、合并、404 / 410、勿扰、统计、Node 版对着
  本地假推送服务）、`npm run test:worker`（`wrangler dev --local`：Durable Object 发到本地假推送服务 `PUSH_FAKE_ORIGIN`，解密后用配对钥匙
  打开信封）、`web/tests/push.test.mjs`（托管订阅记录、钥匙存取、`sw.js` 解开 / 退回备用文字、文案和云函数对照、设备记录的开关）。

## 41. 自定义提醒：所有平台 + 在我的设备间同步（v0.30）

网页版 / Windows / Linux / 安卓（都用 `web/`）有了和 Mac 一样的「⏰ 自定义提醒」；配对时同一个人的几台设备共用一份列表，同一次提醒只在一台上出现。
规则在 `web/js/core/custom-reminders.js` 和 LuluCore `CustomReminderRules`（逐条对应），共用向量 `web/tests/vectors/custom-reminders.json`
（`node web/tests/vectors/make-custom-reminders.mjs` 重新生成；`node --test` 和 `LuluCoreTests` 都对它检查）。

- **新路径 `/pairs/{code}/tools/{seat}/reminders`**（只有我的座位的设备读写，TA 的客户端从不读；在 `pairs/$code` 下，Firebase 规则不用改；
  中转的 `tools` 规则本来就接受任意深度的封口叶子）。**线上的时间一律是 Unix 毫秒。**
  - `items/{id}`：一条提醒。`{"v": 1, "title", "schedule": {"kind": "interval", "minutes": 1…10080} | {"kind": "daily", "times": ["HH:mm", …]}（≤ 24 个）,
    "enabled": bool, "anchor": 毫秒, "updatedAt": 毫秒, "device": "<最后改它的设备 id>"}`。删除 = 墓碑 `{"v": 1, "deleted": true, "updatedAt", "device"}`，
    30 天后谁先看到谁删掉（`DELETE items/{id}` 和 `occ/{id}`）。
  - `id` = **小写** UUID（Mac 的 `UUID` 写出去时 `lowercased()`，读的时候 key 一律转小写；不是 UUID 的 key 忽略）。
  - **合并**：每条提醒单独比，`updatedAt` 大的赢；一样大时 `device` 字符串大的赢（确定、两边一致）。墓碑也一样参加。
  - `occ/{id}`：这条提醒**最近一次**的状态（只留一格，覆盖写）。`{"v": 1, "occ": 毫秒（这一次的计划时刻）, "state": "shown" | "done" | "snoozed",
    "device", "at": 毫秒, "until"?: 毫秒（只有 snoozed）}`。
  - 读的时候宽容：标题去空格、超过 40 个字截断；没有 `anchor` = `updatedAt`；`times` 里坏的去掉；**不认识的 `schedule.kind`（以后的新方式）
    整条原样保留、不提醒、不改写，只能删除**（列表里写「新版本的提醒」）；`occ` 里不认识的 `state` = 没有记录。`v` 只是提示，按字段解码。
  - 噜噜中转：每个叶子是封口的 `{n, c}`，绑定在自己的路径上（和眼药水一样，`tools/<座位>/…`），中转看不到标题和时间；挪到别的路径就打不开，读成没有。
    中转 `tools` 节点的上限（原来 64 KB，§42 起 256 KB）：20 条提醒 + 20 格 `occ` 约 13 KB。
- **时间表（两边一样算）**：按间隔 = `anchor + k × N 分钟`（k ≥ 1），`anchor` 在打开 / 改了时间表时设成当时，**晚提醒了一次不会把后面的往后推**
  （v0.29 Mac 是「从上次提醒起再过 N 分钟」；改成固定节拍是为了每台设备算出同一个时刻）。每天定时 = `anchor` 之后各台设备**自己时区**的这些时刻
  （夏令时：跳过的时刻在跳过后的第一刻、重复的一小时只算第一次，`js/core/tz.js` / `LocalClock`）。漏掉的合成最近一次；最近一次已经晚了 2 小时以上就不补。
  「等会儿」= 这一次 10 分钟后再来；新的一次先到就不等了。
- **一台设备提醒（「正在用的那台」）**：到点的设备先读 `occ/{id}`：
  - 已经 `done` → 这次不提醒；`snoozed` 且 `until` 还没到 → 等到那时；
  - 别的设备 `shown` 且 `at` 在 5 分钟内（`CLAIM_MS`）→ 这台不提醒，等那个认领过期再看；
  - 都没有：这台**正在用**（网页：页面在前台或 5 分钟内有输入 / IdleDetector；Mac：键鼠空闲 < 300 秒且桌宠在屏幕上）就写 `shown` 认领并冒泡，
    不在用就 1 分钟后再看。
  - 气泡开着时每分钟读一次：别的设备 `done` / `snoozed` → 收起；记录换成了别的设备（它接手了）→ 收起；这台 3 分钟内有真实输入
    （`devices.js` 的 `ACTIVE_WINDOW_MS`，和推送选设备同一个「在用」）→ 每 4 分钟续一次认领。没人用了就不续，5 分钟后正在用的那台接手。
  - 读失败（断网 / 3 秒超时）→ 按本机显示。两台同时认领时，后写的那条留下，另一台下一分钟收起。
  - 「完成了」/ 关掉气泡 → `done`；「等会儿」→ `snoozed` + `until`。写失败排队重试（30 秒起、最多 5 分钟）。认领写失败不重试。
  - 推送：中转 / 云函数看不到提醒内容，**不推送自定义提醒**；手机要开着噜噜（安卓前台服务一直在）才会响。
- **一个人用（没配对）**：只在本机，不读写网络，到点就提醒（不看在不在用），和 v0.29 Mac 一样。
- **Mac 本地**（第 1 节）：`customReminders` 还是本地缓存（Swift `Date` = 2001 起的秒，写线上时换成 Unix 毫秒）。新增：
  - `customRemindersRun`：`{"<小写 id>": {"handled": 毫秒（这台已经处理过的最近一次）, "snooze"?: {"occ", "until"}}}`；
  - `customRemindersSync`：`{"target"?: "<server>|<数据库地址>|<配对码>|<座位>", "tombstones": {id: {"updatedAt", "device"}}, "unknown": {id: <原样的叶子>},
    "pendingOcc": {id: <occ 叶子>}}`。坏数据 = 空。
  - **迁移**：v0.29 留下的提醒没有 `updatedAt`，读进来时补成现在 + 这台 Mac；第一次和某个配对同步时，本地赢的整条上传（所以老提醒会出现在网页上）。
    换配对 / 座位：本地列表和新的那边重新合并。
  - 降级回 v0.29：老版本照读 `customReminders`（多的键忽略），`anchor` 是很早的起点 → 到点补一次或安静跳过后接着按老规则走；它不同步，也不写
    新的键；再升级回来时按 `updatedAt` 合并，不丢。
- **网页本地键**：`lulupet.customReminders` = `{items: {id: 线上叶子}}`（含墓碑）、`lulupet.customRemindersRun`（同 Mac）、
  `lulupet.customRemindersPending` = `{items: [id], occ: {id: 叶子}}`。
- **通知**：网页 / Windows / 安卓用已有的 `own-remind` 种类，`remind` = `"custom:<id>"`，tag `own-custom:<id>`，按钮 `done`（完成了）/ `later`；
  所以 `sw.js`、`windows/notify.js`、安卓 `Notifier` 都不用改（划掉通知 = 完成了，和 Mac 关掉气泡一样）。
- 测试：`web/tests/custom-reminders.test.mjs`（向量 + 两台设备的控制器）、`custom-reminders.net.test.mjs`（假 Firebase + 中转封口）、
  `LuluCoreTests`（`CustomReminderVectors.swift`、迁移、老格式）；e2e `design/v030-custom-reminders/scripts/e2e.mjs`（Mac 离屏实例 + 网页同一座位，
  中转和假 Firebase 各一遍；`--custom-test-timing` 把 5 分钟 / 4 分钟 / 1 分钟缩成 20 / 16 / 4 秒）。

## 42. 眼药水的旧打卡记录：客户端每天清 30 天前的，中转兜底清 90 天前的、`tools` 上限 256 KB（v0.30）

**问题**：`/pairs/{code}/tools/{seat}/eyedrops/days/<yyyy-MM-dd>/<HHmm>` 从 v0.18 起只增不删（本地镜像只留 14 天，线上从来不删）。
噜噜中转按整个 `tools/{seat}` 节点算大小，原来上限 64 KB；封口后每格打卡约 150 字节，一天 4–8 次 ≈ 0.6–1.2 KB，
两个月左右就满了，之后这个座位在 `tools/{seat}` 下的**每一次**写（眼药水打卡、设置，§41 的自定义提醒）都回 413。
中转 2026-12-08 上线，最早的用户大约 2027 年 2 月初碰到。自己的 Firebase 没有这个上限，但也一直在长。

- **日期 key 是明文**：封口的只是 `days/<日期>/<HHmm>` 下面的叶子 `{n, c}`，`<日期>` 本身是路径上的明文（DESIGN §2.3），
  所以中转不用解密就能按日期删。
- **客户端（Mac、网页 / Windows / Linux / 安卓）**：每天一次（Mac：启动后第一次 step，之后每 24 小时，跟着 10 分钟一次的设置刷新走；
  网页：页面第一次拉设置时，之后 30 分钟一次的拉取里满 24 小时才做，记在 `lulupet.eyedropsPrunedAt`，重新打开页面不会重复），
  先 `GET …/eyedrops/days.json?shallow=true`（只要 key，不下载打卡），再把**本地日期 30 天前那天之前**的日子用一个
  `PATCH …/eyedrops/days.json {"<日期>": null, …}`（每次最多 100 个）删掉。规则 `EyeDrops.staleDays` / `staleDays`（js/core/eyedrops.js），
  共用向量 `web/tests/vectors/eyedrops-prune.json`。我的几台设备谁先跑谁删，重复删无害。本地 14 天的镜像不动；没有任何界面读 14 天以前的日子。
  - 写眼药水时收到 **413**：马上清一次（每小时最多一次），没写成的那条留在 `eyedropsPending`，按原来的退避再试
    （Mac 30 秒起、最多 5 分钟；网页下一次 30 分钟的拉取），不会连着重试；界面写「同步失败，稍后重试」。
  - 噜噜中转上的 shallow 读：网页 `pair-db` 的 `get` 带 `shallow=true` 时不再去开封（返回的只是 key）；Mac 的 `ToolsSync.listDays` 本来就不开封。
- **中转兜底（老客户端不用升级）**：
  - `tools` 每个座位的上限 64 KB → **256 KB**（`relay/core/rules.js` `SIZE.tools`）。
  - 每次写 `tools/{seat}`，中转先把 `eyedrops/days` 下**比中转的 UTC 日期早 90 天以上**的日子删掉，再检查大小（`pruneToolsDays`，
    hosted 和 compat 模式都做；群没有 `tools`）。90 天 × 8 次 × 150 字节 ≈ 110 KB + 提醒 13 KB，离 256 KB 还远，
    所以从不清理的老客户端也一直能写。存储：每对最多两个座位 × 256 KB，跟每对 10 MB 的总上限比可以忽略。
  - **要重新部署中转才对老客户端生效**（`relay/worker` 里 `npx wrangler deploy`）；不部署的话，只有升级到 v0.30 的客户端自己会清。
- **自定义提醒**（§41）：墓碑 30 天后删（`DELETE items/{id}` + `occ/{id}`，Mac `CustomRemindersController.refresh`、网页 `custom-reminders.js`），
  `occ` 每条只有一格、跟着提醒一起删，所以不会一直长；写失败的退避最长 5 分钟，没有紧密重试。
- **降级**：v0.30 及更早的客户端不认识这些，照常只读写当天 / 前一天的 `days/<日期>`；被删的都是它们不会再读的旧日子。
- **自己的 Firebase**：规则不用改（`pairs/$code` 下随便读写），客户端照样每天清；Firebase 没有 64 KB 的上限，清理只是让数据库别一直长。
  云函数（functions/）只读当天和前一天的 `days`，不受影响。
- 测试：`relay/test/rules.test.mjs`（老客户端一年每天 8 次打卡 + 20 条提醒一直 200，节点留约 90 天；shallow 列出 + PATCH null 删除），
  `web/tests/eyedrops.test.mjs`（向量）、`ui.eyedrops.test.mjs`（每天一次、413 马上清且不连着重试）、`net.v2.test.mjs`（假 Firebase 上的线上格式）、
  `eyedrops-prune.net.test.mjs`（Node 中转 hosted：封口树的 key 能列、能删，剩下的照样能开）；`LuluCoreTests` 的 `EyeDropsPruneTests.swift`
  （向量、`listDays` / `deleteDays` 的请求，自己的 Firebase 和中转各一遍）。
- **v0.30.3「边缘缓存」：旧客户端的小工具读取（只改中转的 Worker，`relay/worker/src/edge-cache.js`）**。
  - **为什么**：一台 Windows 0.25.2 每小时约 1,500 次 REST `GET …/tools/…`（老版本的重试循环，≤ 0.25 没有退避），占全中转约 22 %；
    每次都是 1 个 Worker 请求 + 1 个 DO 请求。
  - **做什么**：**只对认出来是 ≤ 0.25 的客户端**（`windows 0.25.x`、`linux 0.25.x` 等，按 §38 的客户端标签 / User-Agent；Mac ≤ 0.29.0
    只报 build 号，不算），**只对配对的 `tools/…` 的 REST GET**（不含 SSE、群、别的区），**只缓存 200**：同一个读 20 秒内再来，
    Worker 用这个机房的 Cache API 直接回答，不进 DO。键 = 中转自己的域名 + 保留前缀 + 完整路径（含房间 id）+ 查询参数 + 有没有
    `X-Firebase-ETag`，房间、路径、查询都不会串。内容就是 DO 的回答原样（hosted 模式下是封口的密文）；头照原样还原
    （`Content-Type`、`Cache-Control: no-store`、CORS、`ETag`），客户端看到的回答和以前一样。新客户端（≥ 0.26，以及认不出版本的网页
    / 安卓 / iOS / Mac）**从来拿不到缓存**，每次都进 DO，所以总能读到自己刚写的（REST 或 socket 都一样）。
  - **失效**：Cache API 是每个机房各一份，Worker 没法全网清。所以任何客户端经 REST 写这个配对的 `tools/…`（或整个配对）时，Worker
    在回答写请求**之前**在本机房留一个「这间房 x 时写过」的标记；在那之前开始的读存下的缓存一律当作没命中。≤ 0.25 只走 REST（没有
    socket），读写都在同一个机房，所以**旧客户端写完马上读一定是新的**。
  - **时效上限**：Worker 看不到的写（对方新客户端走 socket 的写、别的机房的 REST 写）最多晚 **20 秒**到旧客户端。旧客户端自己最快
    每 60 秒才读一次（提醒气泡开着时的当天打卡；设置 10 分钟），所以 20 秒不到它自己轮询间隔的三分之一。为什么 20 秒：那个循环约
    2.4 秒一次，20 秒把每小时约 1,500 个 DO 请求降到 ≤ 180（−88 %）；30 秒也只是 −92 %，却要多 50 % 的延迟。
  - **开关**：Worker 变量 `EDGE_CACHE_S`（秒，默认 20，最多 60，`0` = 关）。没有 Cache API 的运行环境（Node 版中转）不缓存。
  - **统计**：缓存回答的请求照样记，结果类是 `2xxedge`（§38 v0.30.3 补充）；日报的小工具读取里写着缓存答了多少次。
  - **兼容**：线上格式、规则、限额都没变；客户端一个字节没改；回滚 Worker 就是回到以前（缓存条目 20 秒后自然过期）。
  - 测试：`relay/test/edgecache.test.mjs`（命中不进 DO、房间 / 路径 / 查询不串、新客户端写完马上读、旧客户端自己写完马上读、
    看不到的写 ≤ 窗口、慢读不会把旧值存成新的、统计里的 `2xxedge`）；`npm run test:worker`（本地 workerd 真的 Cache API）。

## 43. 多个配对：`pairs`、个人角色 `character`、每个配对自己的记录（Mac，多个配对第 1 期）

**做了什么**：一个 profile 最多 5 个配对（`PairsState.maxPairs`），每个配对仍是原来那个房间、原来的消息 / 在线状态 / 座位。
**线上格式和中转都没变**，对面不管是哪个版本都不受影响。「客厅」（群）不动。只有一个配对时界面跟以前一样，唯一新增的是设置里的「配对」页；
有 2 个以上才出现「和谁玩」子菜单。

- **新的偏好键**（每个 profile 一份，`ConfigStore`）：
  - `pairs`：`{"v":1,"current":"<id>","items":[{"id","config","alias"?,"addedAt"}]}`。最多 5 个；`items[0]` 是**主配对**；
    `config` 就是旧的 `AppConfig`（字段一个没改）。读的时候宽松：某一项读不出来就跳过，`alias` / `addedAt` 缺了用默认。
    写入非空列表时，如果 `config` 键里的值跟主配对不同，会把主配对的 config 同步写回 `config`；相同就不动（字节不变）。
  - `character`：这个 profile 的「我的角色」，对所有配对生效；情侣配对的座位跟着它走（`setCharacter`）。
  - 每个**额外**配对自己的 `pairs/<id>/lastReadTs`、`pairs/<id>/upgradeNudgedFor`、`pairs/<id>/upgradePingSent`
    （对应旧键 `lastReadTs`、`upgradeNudgedFor`、`upgradePingSent`，只有主配对用旧键）。
- **新目录**：额外配对的本地文件在 `<profile 目录>/pairs/<id>/`（`history.jsonl`、`history.pruned.json`、`outbox.json`）；
  主配对的还是 profile 根目录下原来那三个文件，路径和内容都不变。
  晋升（见下）用的日志是 `<profile 目录>/pairs/promote.json`，做完就删。
- **配对 `id`**：噜噜中转 = 路由 id（`PairKeys.routingId`）；自己的 Firebase = `fb` + 30 位十六进制，取自
  SHA-256(`lulupet/pair-id/v1|<数据库地址>|<配对码>`) 的前 30 位。**id 永远不是配对码**（也推不回配对码）；
  日志里一律写 `Redact.pairId`（`pair-` + 6 位哈希），不写 id、配对码或地址。
- **迁移 `schemaVersion` 2**（`ConfigStore.migrations = [.pairsV1]`）：已有的 `config` 变成唯一的主配对（`config` 的字节不动），
  `current` 指它，`character` 取自它；一个人（solo）或没配完的 config → **零个配对**，`character` 照样写。
  只加数据，不删任何东西，不动历史。启动时迁移之后还会跑一遍 `reconcilePairs`（见降级）。
- **主配对永远保留旧键和旧文件**：`config`、`lastReadTs`、`upgradeNudgedFor`、`upgradePingSent` 和根目录的 `history.jsonl` /
  `history.pruned.json` / `outbox.json`。眼药水、自定义提醒（`tools/{座位}`）和它们的同步也只跟主配对，不跟「当前配对」。
- **降级**（回到不认识 `pairs` 的老版本）：老版本只读 `config` / 根目录文件 = 只看到主配对和它完整的历史；
  其他配对的房间在它那里只是安静了（没人再在那边上线、收发）。`pairs/<id>/` 下的东西老版本不碰，也不会被删。
  - 老版本期间如果改了 `config`（重新配对、换了座位，或选了「一个人」），下次升级时 `reconcilePairs` **以旧 `config` 为准**：
    主配对换成新的 config（id 变了就跟着换；它跟另一个已有配对撞了就合并成一个）；选了「一个人」就把主配对拿掉；
    一个配对都没有、而 `config` 是完整的情侣 / 朋友配对（一个人迁移之后老版本又配了对），就把它收为唯一的主配对，不会让人看到「配对没了」。
    主配对被换掉的那一步里，如果原来的第二个配对成了新主配对，走下面同一套「晋升」。
  - 老版本只有一个配对时没有区别；`character` 老版本不读（它用 `config` 里的 `character`）。
- **解除一个配对**（设置 → 配对，或 🍊 菜单；只有 1 个配对时就是原来的「解除配对」，回欢迎页）：
  - **解除额外配对**：先在中转 / 对面那边下线（座位发「空了」），停掉它的通道，从 `pairs` 里拿掉；它的 `pairs/<id>/…` 偏好键删掉。
    **本地聊天记录默认留在 `pairs/<id>/`，不删**；只有用户勾了「同时删掉这台电脑上和…的聊天记录」才会把那个目录里的记录清空（`prune`，永久）。
    勾了「同时删除我们在中转上的数据」（噜噜中转）时先删云端，删失败就什么都不改、让它继续跑。
  - **解除主配对（还有别的配对）**：下一个配对**晋升**为主配对。顺序是：先把新的 `pairs` 存下来，再记日志 `pairs/promote.json`，
    再搬文件（崩溃后下次启动 `PairFiles.resumePromotion` 接着做，可重放）：
    1. 旧主配对的三个文件**归档**到 `pairs/<旧 id>/`（不删）；它的 `lastReadTs` / `upgradeNudgedFor` / `upgradePingSent` 先搬到 `pairs/<旧 id>/…` 键，随后跟其他被解除的配对一样**删掉**（只留文件，不留这三个键）；
    2. 晋升配对的键和 `pairs/<新 id>/` 下的文件搬到旧键 / 根目录，那个空目录删掉；晋升配对原来没有记录就给它一个空的 `history.jsonl`，
       不会把旧主配对的消息当成它的；
    3. `config` 跟着换成新主配对的（`pairs` 的 setter 同步）。
    旧主配对的记录留在 `pairs/<旧 id>/`，只有勾了这个框才清空（同样是 `prune`）。
  - **解除最后一个配对**：跟以前一样回欢迎页：`config` 键删掉、`pairs` 存成空列表、`lastReadTs` 清零；
    **根目录的聊天记录留着**（没勾删除的话），之后重新配对还在。`pairs/<id>/` 下归档的记录也都留着。
  - 解除后，这个配对已经排队、还没显示的消息会丢掉（不会以别的配对的名字出现）。
- **晋升后眼药水 / 自定义提醒怎么办**：它们只跟主配对，新主配对的房间里没有这台 Mac 的数据。
  眼药水：本地的打卡和设置**不**用新房间的（空的）内容重建，而是整份排队写到新房间（`EyeDrops.republishPending`）；
  自定义提醒：列表保留，重新指向新房间，下一次刷新合并并上传，写给旧房间的出现记录丢掉。
  日志只记「primary changed, … re-published」，没有 id。
- **「等会儿」的记录多了可选字段 `pair`**（`PersonalToolsStore` 的 `remindSnooze.<kind>`，`RemindSnoozeOrigin`）：
  记下是哪个配对来的提醒，之后补发「终于喝啦 / 终于起来动啦」回执时回给**那个配对**；老记录没有这个字段（解码是可选的），
  老版本读新记录时多出的字段忽略。回给谁：记了配对且它还在 → 它；它已经被解除 → **不发**（绝不发给别人）；
  没记 → 用 `ackOf` 去各配对的历史里找；找不到时只有 ≤ 1 个配对才发给当前配对，多个配对就不发。
- **多个配对时的行为**（Mac）：每个配对一条自己的通道（一个配对一个 WebSocket，最多 5 + 群 1 个），都一直收、一直发自己的在线状态，
  收到的消息 / 串门 / 提醒在主界面照常出现，带上是哪个配对来的；自动行为（串门、天气、提醒的发送）只跟当前配对；
  手动发送去当前配对，**回复**一条气泡 / 提醒去它来的那个配对。未读数每个配对各记各的（🍊 N 是总数，「和谁玩」里各配对有自己的数）。
  同时来两个配对的访客是第 3 期的事，第 1 期把第二个的事件放在家里的宠物上。退出时各配对的下线并行做（5 个配对也在 2.5 秒内）。
- **旧版对面不受影响**：线上的房间 / 路径 / 座位 / 消息格式都没变，对面是任何旧版本都照常。网页 / Windows / Linux / 安卓这一期不变
  （它们的多配对另见网页分支的那一节）。
- 测试：`LuluCoreTests` 的 `PairsTests.swift`（id、上限、重复、迁移、`reconcilePairs`、`PairFiles.promote` 与崩溃重放、未读）和 `main.swift`（`pair` 字段与回执去向）；
  端到端用 `--profile tmp-*` 的离屏实例走了迁移、添加、切换、回复、晋升和全新安装（`PairHooks`）。
- **第 3 期（Mac）**：
  - **没有新的存储键**，线上格式和中转都没变。
  - 「记录」的「看谁的记录」（2 个以上配对才出现）只读：读 `pairs/<id>/history.jsonl` 和根目录的 `history.jsonl`，不写任何东西；
    看别人的记录不会改「当前配对」。聊天框发给正在看的那一位，不弹「发给谁？」。
  - 看了就算读过：面板开在「记录」上时，正在看的那个配对（打开时、切换时、开着时它又来了消息）的未读全部读掉，和点掉每个气泡一样
    （各自的 `lastReadTs` 照常前移，只是那个配对的；只有一个配对时打开「记录」也一样）。它还排在勿扰 / 隐藏 / 专注批次或「在TA那边的时候」卡里的消息
    一起拿掉（🍊 N 跟着变）；屏幕上已有的气泡不动。没有新的存储键。
  - 访客队列只在内存里：第二个配对的访客等第一个走了再进来（最多 3 个配对排队，等 120 秒，超时的话留在家里的宠物上）。
    退出就丢掉队列，那些消息在历史里照旧是未读，下次打开还在。
  - 设置现在是双击面板里的「设置」页（标签写「设置」，和标题在同一行；🍊「设置…」和各处「打开设置」都进它；手动隐藏宠物或配置没配完时
    才开独立的设置窗口）；「通用」页有没保存的修改时面板不会收起，「设置」标签上有个小点。全屏自动隐藏时不开窗口、不激活 App：没改动的设置随面板关掉，
    有改动的先停在内存里，宠物回来后面板不会自己弹出，下次打开面板（双击 / ⌃⌥M / 🍊「设置…」）时接着用，「设置」标签上带着小点。这个页**没有存任何状态**，草稿只在内存里（退出就没了）。
  - **降级不丢任何东西**：老版本不认识这些，只是没有切换栏、访客不排队、设置回到独立窗口；偏好和文件都是第 1 期的样子。

## 44. 多个配对（网页版 / Windows / Linux / 安卓）（phase 1）

一个浏览器档案（Windows / Linux / 安卓的壳是同一份网页）可以同时有最多 5 个配对（`MAX_PAIRS = 5`）。第一个叫主配对，沿用所有旧名字；
其余的配对用带配对 id 的新名字。**房间路径、线上格式、中转都没改**，伙伴用旧版本照样正常；除了今天就会写的东西（在线状态 / 消息 / 推送 / 设备 / 工具），
没有任何新东西写进房间。配对 id 是中转的 routingId（中转）或 `f` + url 加配对码的 32 位哈希（自己的 Firebase），不是配对码。

- **localStorage**：
  - `lulupet.pairs` = `{v: 1, current: <id>|null, items: [{id, config, alias?, mode?, addedAt}]}`，`config` 和 `lulupet.config` 是同一个存储形式（`storedConfig()`）；
    `items[0]` 是主配对；`mode`（`couple` / `friend`）只有网页自己加的配对才存（Mac 的座位决定的不动）。
  - `lulupet.config` **始终等于 `items[0].config`**（单人档案继续是 `{server:"solo", character}`，没有配对）。
  - `lulupet.character`（`lulu` / `lumei`）= 档案的角色，加配对时不再问。
  - 其余的配对每对一份：`lulupet.pair.<id>.<键>`，键是 `lastReadTs`、`outbox`、`sentKeys`、`answeredReminds`、`seatUnverified`、`push`，以及 `upgradeNoticedFor`、`upgradePingSent`（第 45 节）。
    `lulupet.remindPairs`（「等会儿」的提醒是哪个配对发的）是整个档案一份，删掉或提升主配对时不动；没记下配对、又有 2 个以上配对时不替你回。
    主配对仍用原来不带前缀的 `lulupet.<键>`。眼药水、自定义提醒、`tools/{座位}`、座位让位（造型跟着 Mac）只属于主配对，没有每对一份。
- **IndexedDB**：主配对的聊天记录仍在 `lulupet`；其余配对每对一个库 `lulupet-pair-<id>`。`lulupet-push` / `keys` 里主配对的记录 id 仍是 `"pair"`
  （`sw.js` 和旧版读的就是它），其余配对是 `"pair:<id>"`；`sw.js` 读出 `lulupet-push` / `keys` 里所有记录（主配对的排第一），按推送里的 `routingId` 找能打开这条推送的那把钥匙。
- **Web Locks**：主配对 `lulupet-channel`（和旧版同名，所以新旧标签页不会同时占着主配对的通道）；其余配对 `lulupet-channel:<id>`。每个配对一把，同一个配对同一时间只有一个标签页连着。
  其余配对的通道只在这个标签页占着主配对的锁时才连（显示「在别的标签页打开」的标签页一个配对都不连、也不排队等锁）。
  另一个标签页加 / 删 / 提升 / 改备注后（`lulupet.pairs` / `lulupet.config` 的 `storage` 事件，前后有 2 个以上配对时），这个标签页停掉所有通道并重新加载；
  删主配对（提升）时，先用 `{steal: true}` 拿住 `lulupet-channel` 直到重新加载，等着的标签页不会拿着旧配置连上。
- **提升**：删掉主配对时，下一个配对「升」成主配对：旧主配对的记录先从 `lulupet` 复制到 `lulupet-pair-<旧 id>`（留在这台设备上，和 Mac 把它挪到
  `pairs/<旧 id>/` 一样），再把新主配对 `lulupet-pair-<id>` 里的记录搬进 `lulupet`、删掉那个库；它的 `lulupet.pair.<id>.*` 搬回 `lulupet.*`，
  推送钥匙 `"pair:<id>"` 改成 `"pair"`，`lulupet.config` 跟着换。
  只剩的一个配对被删时，档案回到没有配对，本地记录保留在 `lulupet`（和今天解除配对一样）。
- **删掉的配对的聊天记录留在本机（存档）**：删掉其余配对时它的 `lulupet-pair-<id>` 库不删；删掉主配对时如上复制过去。存档库只在 IndexedDB 里，
  不在 `lulupet.pairs` 里，所以不开通道、不拿锁、不收发。以后再加回同一个配对（配对 id 由配对码 / 地址算出，所以不变）：作为其余配对直接用这个库；
  作为主配对（比如在欢迎页重新配对）时，`lulupet` 里不是它的记录、存档里是（配对码和座位都对得上），就把存档复制进 `lulupet`（存档原样留着）。
  座位或配对码对不上的存档不用，照旧从空开始。
- **推送**：一个浏览器只有一个推送订阅（一把 VAPID 密钥），在每个配对的房间里各记一份（`push/{座位}/{订阅 id}`）。设置里一个开关管所有配对，
  但只覆盖和主配对推送发送方相同的配对（同一个中转 / 同一套 Firebase）；在另一台服务器上的配对没有后台推送（页面开着时照常提示）。
  通知里带的配对决定回复发给谁；有 2 个以上配对又认不出是哪一个时，点通知只打开页面，不替你回。
- **清除本机设置**：除了 `lulupet.*` 和 `lulupet` 库，其余配对的 `lulupet-pair-<id>` 库、浏览器列得出的所有 `lulupet-pair-*` 库（删掉的配对的存档）
  和 `lulupet-push` 里所有 `"pair:<id>"` 记录也一起删，其余配对的推送先关掉；主配对的推送记录和以前一样不动。只有一个配对、也没有存档时和以前完全一样。
- **Windows / Linux**：`lulupet.winIdentity`（「设置 → 我」）和「座位上有没有 Mac」只属于主配对；其余配对（`identityDefaults.extra`）和网页版一样照抄座位、用加配对时选的模式。
- **降级**：旧版只认 `lulupet.config`，也就是主配对和它的记录（`lulupet` 库、`lulupet.<键>`、`lulupet-channel`、`"pair"` 钥匙），其余的 `lulupet.pairs` / `lulupet.pair.*` /
  `lulupet-pair-*` / `"pair:<id>"` / `lulupet-channel:<id>` 都不认识、不会碰，所以只是看不到别的配对；再升级回来，一切还在。
  旧版里换了配对（改 `lulupet.config`）后再升级，启动时 `reconcilePairs` 会让 `lulupet.pairs` 的主配对跟上 `lulupet.config`。
- **每个配对的行为**：每个配对的消息、贴纸、声音、来访都完整播放并写上发送者的名字（备注，否则角色名）；天气、「TA 在线」、世界里的思考 / 欢呼只跟着当前配对。
- **第 3 期（记录切换、来访排队）**：**没有新的存储键**，也没有新的库、锁或线上格式。「看谁的记录」选中的配对和来访排队（最多 3 位、最多等 120 秒）都只在内存里，
  关掉页面就没了，所以降级什么都不会丢。有 2 个以上配对时，记录页上方多一排名字（没有图片），点谁只是读那个配对的库、不改 `lulupet.pairs` 的当前配对；
  只有 1 个配对时和以前完全一样。
  - 行为说明：极简模式里点别人的「去看看」改成只看 TA 的聊天（不再把 TA 设为当前）；极简模式看别人的聊天时，「发给谁？」仍会弹出，并预先选好正在看的那位。
  - 删掉主配对时，旧主配对的记录存档到本机（见上面「提升」），不会被丢掉。
  - 桌宠模式里只为「发给谁？」打开的小传话窗，问完就关；已经开着的窗口不动。
  - **看记录 = 读过**（网页 / Windows / Linux / 安卓）：「记录」真的在眼前时（它是当前显示的标签页、面板开着、所在窗口可见且在前台），
    正在看的那个配对的未读全部算读过：打开记录、用「看谁的记录」切过去、或者看着它的时候来了新消息，都一样。做的事和点掉一个气泡完全相同
    （每条走 `markRead`：本机 `lastReadTs` 前进、节流写本座位自己的 `read/{seat}`、关掉那条系统通知、🍊「和谁玩」/ 托盘 / 标题的数字跟着变），
    **没有新的线上行为**；`read/{seat}` 只有本座位的设备读写，TA 看不到「已读」。只清正在看的那一位，别的配对不动；页面在后台、窗口不在前台、
    或者记录不是当前标签页时不清。极简模式本来就这样（看着谁的聊天就读谁的，同一条件）。只有 1 个配对时也一样：打开记录就把未读清掉
    （标题 / 托盘的数字和那几条系统通知一起消失；重新打开页面时这些消息不会再作为未读重放），宠物身上的气泡照旧留着等你点。
    规则在 `web/js/core/history-view.js`（`historyOnScreen`、`readOnView`）。
- 测试：`web/tests/pairs.test.mjs`、`pairs-runtime.test.mjs`、`pairs-section.test.mjs`、`multi-pair-app.test.mjs`、`windows-pairs.test.mjs`、`history-view.test.mjs`、`visitor-queue.test.mjs`、`petmode-sheet.test.mjs`；e2e `tools/e2e_multi_pair.mjs`（迁移、三个配对、锁、贴纸进各自的库、提升（旧主配对的记录存档）、删掉的配对再加回来找回记录、降级后的 `lulupet.config`、第二个标签页、清除本机设置、看记录只清正在看的那位的未读）。

## 45. 叫 TA 升级：网页版 / Windows / Linux / 安卓（每个配对各自一份）

Mac 从 v0.11.2 / v0.15.5 起会提示「TA 还在用 vX · 📣 叫 TA 升级」（第 8、14 节）；网页这一份（Windows / Linux / 安卓的壳同一份）现在也有，**线上格式一点没变**。

- **网页 / Windows / Linux / 安卓也写 `app` 了（纯加）**：和 Mac 同一个字段、同一个格式（`"0.33.0"`，不带平台；平台已经在 `client` / `device` 里），
  值来自 `version.json`（各平台打包时都写成 VERSION）。跟着每次心跳和下线一起写（整对象 PUT 里多一个键），版本还没读到时那次心跳不带，
  下一次再带——**不额外写**。开发版（`0.0.0-dev`）/ 读不到 → 不写。噜噜中转上它和其它字段一样封在密文里（外层只有 `lastSeen` / `device` / `q` / `n` / `c`），
  中转规则不用改；自己的 Firebase 对 presence 本来就没有字段限制（Mac 早就写 `app`）。
  老客户端：Mac（v0.11.2 起）本来就读 TA 的 `app`，读到网页伙伴比自己新会出「TA 已经升级到 vX 啦…点「一键更新」」气泡，比自己旧会出「TA 还在用 vX · 📣 叫 TA 升级」——
  对网页伙伴和对 Mac 伙伴一样；更老的 Mac 按键取值，忽略不认识的键。v0.25 及以前的网页本来就解析 `app`，只用在「家里的 Mac」那一项，
  而且排除了 `web-` 设备，所以自己座位上网页写的 `app` 不会被当成 Mac；噜噜中转的「TA 太旧」门槛（0.23.0）比任何会写 `app` 的网页版本都低。
  于是从这一版起，网页 / Windows 伙伴落后时，Mac 和网页都能看出来并提醒；**这一版之前的网页 / Windows 不写 `app`，仍然看不出来**（当作未知，不提醒）。
- **怎么知道 TA 的版本**：只看 TA 的 presence `app`（第 1 节）。不写 `app` 的伙伴（旧的网页 / Windows / Linux / 安卓）永远不算「旧」，
  也不会被提醒；`app` 解析不了（空、`mac b412`、`0.0.0-dev`、四段、字母）或是 `0.0.0`（开发版）都当作未知，不提醒。我自己的版本是 `version.json`
  （仓库里是 `0.0.0-dev` = 未知，开发时永远不提醒）。比较按数字（`0.32.10` > `0.32.9`），规则和 Mac 的 `AppVersion` 一样，在 `web/js/core/upgrade.js`。
  顺便：噜噜中转的「TA 需要升级」判断（`hosted.partnerTooOld`）也改成同一个解析，解析不了的 `app` 不再误报（和 Mac `HostedRelay.partnerTooOld` 一致）。
- **什么时候提示**：某个配对的 TA 在线、TA 的 `app` 比我旧、而且我还没从当前版本叫过 TA 升级时，宠物旁边出一个气泡
  「<名字>还在用 vX，叫 TA 升级一下吧～」（📣 叫 TA 升级 / 知道啦；极简模式是一张卡片）。**每个 TA 版本只提示一次**：真的显示出来时记下
  `upgradeNoticedFor` = TA 的版本（排队等着时不记，所以关掉页面不会丢）；TA 换到另一个仍然旧的版本才会再提示一次。宠物藏起来、页面在后台、
  我开着勿扰或在专注时先不提示，下次读到 TA 的 presence 再看。噜噜中转上 TA 旧到连中转都用不了时只出原来那句「TA 需要升级…」，不叠加。
  「待设置」里多一项「TA 的版本比你旧」（当前配对），能点「📣 叫 TA 升级」，叫过后移到「已设置」。
- **发出去的是什么**：和 Mac 完全一样的一条**普通文字消息**（`kind: "text"`），`text` =「我升级到 v<我的版本> 啦，你也更新一下吧～」（Mac 和网页同一句，v0.33 起不再提「点 🍊 →「检查更新…」」：TA 可能在 Mac、Windows / Linux（托盘 🍊 里的「更新到 vX（一键）」）、网页（刷新）或安卓上，各自升级的方法不同），
  外加可选字段 `upgradeTo` = 我的版本（第 14 节）。每个配对、我的每个版本最多一次（`upgradePingSent` = 我当时的版本；我升级后可以再叫一次）。
  老版本照常当文字显示，`upgradeTo` 留在 `extra` 里原样写回。没有新的消息种类，不需要迁移。
- **存储**：`upgradeNoticedFor`、`upgradePingSent` 是每个配对一份的键（第 44 节：主配对 `lulupet.<键>`，其余 `lulupet.pair.<id>.<键>`），删除 / 提升配对时跟着走。
  旧版不认识这两个键，降级不受影响。
- 测试：`web/tests/upgrade.test.mjs`、`net.channel.test.mjs`（心跳 / 下线带 `app`，开发版不带，不多写）、`LuluCoreTests`（Mac 读网页伙伴的 `app` 并照常提醒）；端到端 `tools/e2e_upgrade_nudge.mjs`（本地中转，旧版本的网页伙伴真的发布自己的版本：提示只出现一次，重新加载后不再出现，📣 发出 Mac 同款消息）。
- 注意：网页 / Windows / Linux / 安卓收到 📣 时只当普通文字显示，不带 Mac 那样的「一键更新」按钮（`upgradeTo` 留在 `extra` 里）。

## 46. 网页版部署打包 + 缓存（只改部署出去的网页，线上格式不变）

国内打开 app.richzlulupet.com 很慢：源码是 ~140 个 ES 模块，浏览器一层层 import 发现，每层一个 ~300 ms 的往返；而且除 `assets/` 外全是 `no-cache`，回访也要逐个重新验证。

- **打包**：`scripts/lib/web_build.sh` 的 `web_bundle`（`scripts/lib/web_bundle.mjs`，esbuild，版本钉在 `relay/package.json`，缺了会在 `relay/` 里 `npm ci`）。
  `deploy_web.sh` 和 `deploy_web_public.sh` 都在 `web_stage` 之后调用（公开版在改写 `js/site.js` 之后）。每个 HTML 页面一个压缩的 JS（不拆分，懒加载的部分照样懒执行），
  CSS、`js/ui/world/world.css`、tick worker、HTML 里直接用的图标都复制成带内容 hash 的文件，全部在 `build/`；`index.html` / `help.html` / `sw.js` 的预缓存列表 / JS 里的 `"css/x.css"` 都改指向它们。
  `import.meta.url` 在打包时改写成「原模块自己的地址」，所以 `sw.js` 的地址和 scope、`version.json`、`assets/`、图标都和以前一样。没打包的 `js/`、`css/` 仍然部署（没人加载，留着无害）。
- **缓存**：`build/` 和 `assets/`（`assets/manifest.json` 除外）`public, max-age=31536000, immutable`；其余（HTML、`sw.js`、`version.json`、manifest、`icons/`）`no-cache`。
  Cloudflare 用 `_headers`，Firebase 用生成的 `firebase.json`。
- **Service worker**：所有 `build/` 请求都 cache-first，放在自己的缓存 `lulupet-build`（没命中就正常请求，可以用浏览器的 HTTP 缓存）；`sw.js` 里的 `BUILD_FILES` 由打包填写，所以每次打包 `sw.js` 都会变、浏览器会装新的。
  安装时把 `BUILD_FILES` 全部预缓存，`index.html` 或任何一个 `build/` 文件拿不到 → 安装失败，旧 worker 继续用、什么都不删。激活时**保留这一版和上一版**的文件（记录在缓存里的 `build/.generations`），更早的删掉：
  部署前开着的标签页之后再开桌宠小窗 / PiP、加载 world.css、起 tick worker，仍然从缓存拿到旧文件名的文件（服务器上已经没有了）。壳缓存升到 `lulupet-shell-v3`，v2（以前缓存的 ~140 个模块）激活时删除。源码里 `BUILD_FILES = []`（没打包时不预缓存、不清理）。
- **找不到 bundle 时自救**：`index.html` 多一个不带 hash 的 `js/boot.js`（async，外部文件，CSP 允许）；`app.js` 第一句设 `window.__luluBooted`。`load` 时没设上或有样式表没加载 → 刷新一次（sessionStorage 记时间，一分钟内最多一次，不会循环），拿到最新的 HTML。
  Windows / 安卓按 `<script type="module" src="js/app.js">` 这一行注入，不受影响。
- **老页面 / 老 service worker**：HTML 一直是 network-first + `no-cache`，部署后第一次打开就拿到新 HTML 和新文件名，不会卡在旧 bundle 上。
- **Windows / Linux / 安卓不受影响**：它们打包的是没打包的 `web/`（overrides 按模块替换），不经过 `web_bundle`。
- **怎么量**：`node tools/measure_web_load.mjs`（HTTP/2 + 每个请求 300 ms + 1.5 Mbit/s 共享带宽，首次 / 回访）；e2e 用 `LULU_WEB_BUILD=1` 跑打包后的版本（`tools/web_build_dir.mjs`）。
  测量：首次打开 142 个请求 / 480 KB / 4.0 s → 11 个请求 / 273 KB / 2.4 s（之后 service worker 预缓存其余 `build/`，共 26 个 / 335 KB）；回访 141 个 304 / 2.3 s → 4 个 304（含 `js/boot.js`）/ 0.7 s。
- 测试：`web/tests/bundle.test.mjs`（没有 esbuild 时跳过打包那一项）、`web/tests/sw-build.test.mjs`（预缓存失败、两代保留、v2 清理）；
  `node tools/e2e_web_deploy.mjs`：开着 A 的标签页时换成 B，旧标签页照样拿到 A 的 css / worker；过时的 HTML 自己刷新一次。


## 47. 停用旧版本（2026-12-28 起（原定 12-29，2026-12-17 提前一天）噜噜中转不再服务 ≤ 0.25；线上格式只加不改）

决定：从 2026-12-28 起（2026-12-17 由 12-29 提前到这个周一），作者的噜噜中转不再服务 0.25 及更早的客户端（它们占设备的约 18%，却占中转请求的约 55%）。这一节是「怎么做」的记录；
**拒绝开关默认关，打开要作者当天明确同意。**

- **中转拒绝（`relay/core/cutoff.js`，`worker/src/index.js`）**：环境变量 `REJECT_OLD_CLIENTS` = `1` / `on` / `true`（默认没有 = 关，行为和以前完全一样）时，
  对**明确认出是 ≤ 0.25** 的客户端的房间请求（REST、SSE、WebSocket 升级；配对和群）回 **403**，不碰 Durable Object。
  旧客户端对 401 / 403 显示「未连接：数据库规则拒绝访问」（至少不像网络抖动），不看响应体。认法：`core/stats.js clientOfRequest`（客户端自己的标签，否则 User-Agent）：
  `windows|linux|mac 0.x.y`（x ≤ 25，Electron 的 User-Agent 里就有版本）；v0.29.1 以前的 Mac 只报 build 号（`mac b<N>`）：
  100 ≤ N ≤ 427 算旧（v0.26.0 的发版提交是 430、它自己的构建是 429，留 2 个 build 的余量：个别 0.25 末尾的 build 仍被服务，0.26 绝不会被拒；N < 100 是公开仓库的源码构建，不拒）。
  **认不出来的一律不拒**：没有 / 空 User-Agent、脚本、爬虫、浏览器（`web`）、没有版本的 `android app` / `ios app`、`mac dev`、所有 ≥ 0.26 的版本。
  不碰：`/`、`/_relay/health`、`/notice.json`、推送公钥、OPTIONS 预检、意见反馈、统计（它们在房间路由之前或之外）。
  **怎么安全地打开**：开关放在填好的 `wrangler.toml` 的 `[vars]` 里（模板里已有一行 `REJECT_OLD_CLIENTS = "0"`）。当天经作者明确同意后把它改成 `"1"`，`cd relay/worker && npx wrangler deploy`，
  并把这次改动留在文件里。**不要只用 `npx wrangler deploy --var REJECT_OLD_CLIENTS:1`**：`--var` 只管这一次部署，之后任何不带它的普通 `wrangler deploy`（比如发别的修复）都会按 wrangler.toml 重新部署、把开关悄悄关回去
  （Cloudflare 面板里手填的变量同理会被覆盖）。关掉：改回 `"0"` 再部署。部署后用 `curl <中转>/notice.json` 看 `enforced` 是不是 `true`，它就是开关的当前状态。
- **公告（`GET /notice.json`）**：公开、可缓存（`Cache-Control: public, max-age=3600`）、不进 Durable Object：
  `{"minVersion":"0.26.0","cutoff":"2026-12-28","enforced":false}`；`enforced` = 拒绝开关现在开着；`CUTOFF_DATE`（YYYY-MM-DD）可以不改代码就把公告的日子挪走。
  日子按 Asia/Shanghai 当天 00:00。为什么放在中转而不写死在客户端：① 日期和开关是中转的事，客户端写死了日期，作者一推迟就说错话；② 只在用噜噜中转的配对才请求
  （自己的 Firebase 不受影响，所以不会看到提示）；③ 以后再有一次停用不用等用户升级。拿不到（离线 / 404 / 乱码）= 没有公告 = 不提示，已拿到的公告存在本机（网页 `lulupet.cutoffNotice`、Mac 档案的 `cutoffNotice`），启动时没网也知道。
- **客户端（0.33.1 之后的版本：Mac + 网页 / Windows / Linux / 安卓壳）**：启动时和之后每 6 小时读一次公告。
  ① 我自己的版本低于 `minVersion`：Mac 🍊 菜单里一行红字（点一下启动更新）+ 宠物旁一个红色提示；网页顶部一条红条，「更新」按钮（网页：刷新；Windows / Linux：一键更新）。
  ② TA（任何一个配对）的 presence `app` 低于 `minVersion`：红字「TA 的噜噜版本太旧，12 月 28 日起将无法连接，叫 TA 更新吧」（日子到了、开关还没开「…随时会连不上，叫 TA 更新吧」；开关开了「…已被停用，TA 更新后才能收到消息」），
  复用「📣 叫 TA 升级」（`upgradeTo` 消息、每个版本每个配对一次；文字和当天起的做法见下面一条）；有多个配对时每个配对一行、写名字。TA 在线时宠物旁再出一次提示，每个（TA 版本，阶段）一次（`cutoffNoticedFor`），日子一到再来一次；代替普通的「还在用 vX」那条。
  逻辑在 `web/js/core/cutoff.js` 和 `LuluCore/ClientCutoff.swift`（同样的规则、同样的字、两边测试一致，`now` 注入）；今天没有 ≥ 0.26 的客户端低于 0.26，所以 ① 是留给以后的停用的。
- **被停的人从哪里知道去哪里更新**：中转对旧客户端只能回 403（旧版只显示「未连接：数据库规则拒绝访问」），唯一能送到旧 App 的自由文字是伙伴发来的聊天消息。
  - **阶段**：`soon`（日子前）、`due`（日子到了、公告 `enforced=false`：旧版仍能收发）、`over`（`enforced=true`，中转真的在拒绝）。只凭日子不算停用。
  - TA 在停用名单里（`app` 低于 `minVersion`，或「老版本来过」标记）时，「📣 叫 TA 升级」发的不再是「我升级到 vX 啦…」，第一行按阶段：
    `soon`「你的噜噜太旧啦，12 月 28 日起连不上～」（日期来自公告）、`due`「你的噜噜太旧啦，随时会连不上～」、只有标记时的 `over`「你的噜噜要是还是旧版，记得更新哦～」；
    后两行都是「app.richzlulupet.com/download」「浏览器打开更新，配对记录都在」。线上格式不变（普通 `text` + `upgradeTo`，≤ 0.25 的 Mac 因此仍给「一键更新」按钮；没有任何地方按文字内容认这条消息）。其他伙伴照旧。
    ≤ 0.25 的显示：Mac 气泡整段可见、不可选中，记录里也不能选中；网页 / Windows / Linux / 安卓气泡最多 5 行、不可选中，「记录」里可以选中复制。地址不带 `https://`，独占一行。
  - `soon` / `due`：📣 照常发，同时有「复制提醒给 TA」（同一段话，用微信等发）。
  - `over` 且 TA 的版本确定是旧的：不再发 📣，红字「TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息」（消息存在中转上，更新后能收到），只复制「你的噜噜太旧啦，现在连不上了～…」；宠物旁提示、「待设置」、Mac 菜单和更新日志窗口在 TA 离线时也照样出现。
  - 只有「老版本来过」标记（TA 可能已升到不报 `app` 的 0.26–0.32，分不出来）：任何阶段都不拒绝 📣，同时给复制；`over` 时红字「TA 可能还在用已停用的旧版噜噜，那样的话更新后才能收到消息」。
  - 按钮按画出来时的字做事（开着很久的气泡也是）；按下时 TA 已经更新了就只提示「TA 已经更新啦，不用发了」。
  - 重新检查：网页每分钟重看红条和宠物旁提示（含勿扰 / 隐藏时压下的）；Mac 打开菜单时重看红字，已有的 30 分钟定时器重看红字和提示。公告本身：日子前一天起、还没看到 `enforced`、且自己看得到一个旧版伙伴的客户端，每 30 分钟多读一次（其他人仍是 6 小时）。
  - 关于 TA 的红字下面，停用日前后都有「复制下载地址」（网页红条上的小链接；Mac 菜单里多一项、宠物旁提示里一个小链接）。
  - 帮助页 `help.html#too-old`、README、firebase-setup 常见问题里有「显示『未连接：数据库规则拒绝访问』怎么办」（版本太旧 → 下载页覆盖安装；自建数据库 → 发布规则）。
- **怎么知道 TA 的版本，以及漏报**：先看 TA 的 presence `app`（再加上面的「老版本来过」标记）。Mac 从 0.11.2 起就写它，所以 TA 是 Mac ≤ 0.25 一定能认出来；网页 / Windows / Linux / 安卓从 0.33 才写，
  **0.26 – 0.32 和 ≤ 0.25 的这几个平台都不写 `app`，在 presence 里长得一样**，所以只看 `app` 时，不写 `app` = 不知道 = 不提醒；TA 是 Windows / Linux ≤ 0.25 时靠中转的「老版本来过」标记补上（TA 3 天内没开过就不会有，宁可漏报，不误报）。
  还没发过 presence 的 TA（刚配对、`app` 还没读到）同样不提醒。`app` 解析不了（空、`mac b412`、`0.0.0`、四段、字母）也不提醒。
- **「老版本来过」标记（补上 Windows / Linux ≤ 0.25 的漏报）**：中转对每个请求都认得客户端，所以由它按**座位**记下「最近一次 ≤ 0.25 的客户端在这个座位上写东西是什么时候」。
  座位只能从**写**判断：≤ 0.25 的客户端只写自己的座位（心跳 PUT `presence/<座位>`、`tools/<座位>/…`、`read/<座位>`、`devices/<座位>`），它的读却会碰到 TA 的座位，所以读、消息流、群都不记（没有座位 = 不提醒）。
  Worker 把这样的写转给配对的 Durable Object 时加一个只有 Worker 能设的内部头 `x-relay-old: <座位>`（客户端自己带的同名头一律丢掉）；对象把时间按座位记在内存里，**最多每小时写一次存储**，并且**用到才读**存储（只有来过旧客户端的房间才读，`core/cutoff.js OldMarker`），所以几乎不增加存储读写。
  成员读：`GET /pairs/<id>/oldclient.json` → `{"oldClientSeenAt": {"lulu": 毫秒|null, "lumei": 毫秒|null}}`（REST 和房间 WebSocket 都行，由 `core/relay.js` 在对象里直接回答；群不提供；只读）。
  新客户端（Mac + 网页 / Windows / Linux / 安卓壳）**只看 TA 的座位**：我自己另一台没升级的旧设备写的是我的座位，不会被当成 TA。
  **TA 的 `app` 能解析时只看 `app`**（≥ 最低版本 = 不提醒，不管标记多新，TA 已经升级了）；`app` 没有 / 解析不了 / `0.0.0` 时才用标记：3 天内 TA 的座位有标记就显示同一条「TA 的噜噜版本太旧…」，「📣 叫 TA 升级」照样可用（TA 的版本不知道也发，每个我的版本一次）。
  **读标记要省**：只在有公告、而且 TA 的版本不知道或低于最低版本时读，每 30 分钟一次，停用日之后一周停止；读失败保留上一次的值。群：成员不好分，客户端不提示。
  **边缘缓存不影响**：`edge-cache.js` 只缓存 ≤ 0.25 的 `tools` 读取，命中时确实不进 Durable Object；但旧客户端每 20 秒的 presence 心跳是写、没命中的请求也都照常进对象，请求头在命中检查之后才加，所以标记不会丢（`relay/test/cutoff.test.mjs` 里有一条覆盖）。
  **开关打开时**：403 在 Worker 里就回了、到不了对象（先验证房间 id：乱编的 id + 旧 User-Agent 不会造出 Durable Object），所以 Worker 自己替该房间的座位续标记：每个房间每个座位每个实例最多每小时给对象发一次内部请求（不是每次被拒的重试）。
  选这个而不是「标记冻结在停用那刻」，是因为冻结的话 3 天后 TA 的提醒就消失了，而 TA 其实还在被拒。标记和开关无关：开关关着也照常记。
- **没做**：群（客厅）成员的版本（成员记录里有 `app?`，但还没接到这条提醒上）；Node 版中转（自建的）不带公告。
- 测试：`relay/test/cutoff.test.mjs`（开 / 关 × 旧 / 新 / 认不出的 × REST / SSE / 升级；公告）；`web/tests/cutoff*.test.mjs`；`LuluCoreTests`（`CutoffTests.swift`）；
  端到端 `tools/e2e_upgrade_nudge.mjs`（第 5 段：网页红条、两个配对、当天前后、自己的版本、没有公告）、`tools/e2e_cutoff_mac.py`（Mac 的菜单红字、宠物旁提示、当天前后、自己的版本、没有公告）。

## 48. 旧版（≤ 0.25）降本：边缘缓存窗口 60 / 120 秒、热设备、预检（2026-12-17，只动 Worker，线上格式不变，**未部署**，等作者批准）

背景（2026-12-17 日报）：≤ 0.25 约占设备 16%、请求 48%（每台设备每天约 3,800 次，新版约 780）；一台 windows 0.25.5 一天 45k 次，大多是 `tools` 读取
（约 560 次 / 小时）；windows 0.25.0 的请求里 45–50% 是 CORS 预检。12-28 的停用开关打开之前，想在不弄坏这些用户的前提下省钱。

- **窗口 20 → 60 秒（`edge-cache.js`，`EDGE_CACHE_S`，上限 120）**。旧客户端读 `tools/<座位>/eyedrops` 只为眼药水提醒：设置每 10 分钟读一次，提醒气泡开着时
  每分钟读一次当天打卡（`getDay`）。所以 60 秒的过期最坏结果 = 另一台设备（对方新客户端走 socket，或别的机房）刚打的卡晚 ≤ 60 秒才被旧客户端看到、多提醒一次。
  **自己的 REST 写仍然立刻生效**（写过的房间留「写入时间」标记，更早开始的读不算数），所以「我刚打了卡」不会丢。
- **热设备 120 秒（`HotTracker`，`EDGE_HOT_S`）**：同一个 IP + 房间在这个 isolate 里一分钟内 `tools` 读取超过 6 次（健康的旧客户端 ≤ 1–2 次 / 分钟；那台 0.25.5 约 9 次 / 分钟）才用 120 秒的窗口。
  计数只在 isolate 内存里（键是 IP + 房间的 32 位哈希，不存原始 IP；不落盘、不外发、重启即清零；上限 5000 个键）。**没有加 429**：旧客户端不认 `Retry-After`、没有退避（0.25 的 `firebase.js` 对任何非 2xx 都抛
  `FirebaseError("http", status)`，界面显示错误，循环按原节奏重试），429 只会换来同样多的请求 + 错误提示；所以限流 = 「更久的缓存回答」，永远 200。
- **预检**：`OPTIONS` 本来就在 Worker 里直接回 204（不进 Durable Object），`Access-Control-Max-Age: 86400`，`Allow-Headers` 含旧客户端会带的所有头——没有什么能再从服务端省。
  0.25.0 的预检多是因为它的 PUT / PATCH 带 `cache: "no-store"`，Chromium 因此跳过预检缓存（v0.25.1 起修了，见第 26 节），服务端无法影响；Chromium 的预检缓存最多 2 小时、按 URL 分
  （每个 `days/<日>/<时间>` 是不同的 URL）。已加回归测试，确认 OPTIONS 不进 Durable Object、Max-Age 与 Allow-Headers 不会被改坏。**Worker 请求数不会因这些改动减少**（命中缓存、预检仍算一次
  Worker 请求）；只能省 Durable Object 请求（和它的行读取）。
- **不受影响**：≥ 0.26、网页、认不出的客户端（缓存与限流都只对 `isOldClient`）；`tools` 以外的路径、SSE、群、携带消息的写（写永远进对象，只留标记）。
- **估算（日报 12-17）**：`tools` 读取共约 32.1k / 天，18.9k 命中，约 13.2k 进 DO。其中两台 0.25.5 一天约 27k 次（约 6.4 秒一次）：20 秒窗口下每台约 4.3k 次进 DO，
  60 秒窗口约 1.4k，热设备 120 秒窗口约 0.7k；两台合计 8.6k → 1.4k（普通 60 秒）→ 约 1.4k。其余旧设备读得很稀（每小时几次），几乎不变。**估计每天少约 5–7k 次 Durable Object 请求（热设备计数按 isolate，分散在几个 isolate 的设备可能只享受 60 秒窗口；效果持续到 12-28 停用）
  （约 −50% 的 tools DO 读取，约占全部 DO 请求的几个百分点）、Worker 请求 ±0**。（0.25.5 的循环到底是每 6 秒还是更快，要部署后看日报「小工具读取」一节的 2xxedge 比例：目标 > 90%。）
- 测试：`relay/test/edgecache.test.mjs`（窗口 / 热设备 / 120 秒 / 绝不 429 / 新版与网页与未知客户端不受影响 / 写消息不缓存 / HotTracker / OPTIONS）。

## 49. 噜噜中转只供官方客户端：`BLOCK_UNOFFICIAL_CLIENTS`（2026-12-18，只动 Worker，线上格式不变，**未部署**，等作者批准）

决定（作者）：作者运行的噜噜中转只为官方噜噜桌宠提供服务。别的 App、脚本、别人的网页不能直接用它（已经看到两个：`Lulu/33 CFNetwork/…` 每 ~11 秒 REST 心跳；`小狗来信/1 CFNetwork/…` 走 WebSocket）。
想改客户端或自己另做的，请用自建数据库（Firebase）。

- **开关（`relay/core/official.js`，`worker/src/index.js`）**：`[vars]` 里 `BLOCK_UNOFFICIAL_CLIENTS`，三档：`"0"`（或没有这一项、`""`、乱写）= 关，行为和以前完全一样；**`"report"` = 观察模式（模板默认）**：什么都不拒，只把「如果开了会被挡」的请求记成状态 `wouldblock`（挂在它自己的标签下，和已有的「认不出的 User-Agent 样本」一起看；日报概览多一行「非官方请求（观察模式，没拦）」），先看一两天确认没有误伤；**`"1"`（`on` / `true`）= 真拦**。
  真拦时，房间请求（配对和群；REST、SSE、WebSocket 升级；推送订阅也是房间路径）不是官方客户端的回 **403**
  `{"error":"unofficial client","message":"噜噜中转只为官方噜噜桌宠提供服务"}`（带 CORS，网页读得到），**不碰 Durable Object**（在房间 id 检查之后、`REJECT_OLD_CLIENTS` 之前）。
  不碰：`/`、`/_relay/health`、`/notice.json`、`/_relay/push/key`、意见反馈、统计（有令牌）、OPTIONS 预检。
- **谁算官方**（认法同 `core/stats.js clientOf / clientOfRequest`；证据在 `relay/test/official.test.mjs` 的 `OFFICIAL` 表，每一项开关开 / 关 / 观察各测一遍）。**先看 User-Agent，标签不能给浏览器作保**：
  - **浏览器 UA**（`web` / `web mobile`）：Origin（WebSocket 看升级请求的 `Origin` 头）必须是官方的，**不管带什么标签**（外人的网页自己加个 `?c=android-1.0.0` 没用）。没有 Origin、`null`、别的 Origin 一律拒。
  - **Mac**（`LuluPet/<build> CFNetwork/…`，含公开仓库的小 build 号；`mac dev`；0.29.1 起的 `X-LuluPet-Client: mac/x.y.z`）：原生 URLSession、没有页面，认，不看 Origin。
  - **Windows / Linux（Electron）**：User-Agent 里 `lulupet-windows|linux/<版本> … Electron/…`，0.21 起每个版本都一样，开发时的 `electron-mac` / `electron`。Origin 没有，或是它自己的本地服务 `http://127.0.0.1:<端口>`（`localhost` 同），或官方 Origin。（读了 `windows/main.js` 的历史：从来没用过 `file://`。）
  - **安卓 / iOS 壳**（WebView `; wv)`，WKWebView 没有 `Safari/`）：Origin 没有，或是壳的源（`https://appassets.androidplatform.net`、`lulupet://app`），或别的官方 Origin（微信这类内置浏览器打开官方网页版也是这个 UA，所以要放行）；**外来 Origin 拒**。
    注意 `clientOf` 现在**先**认这两种 WebView、再认爬虫：机型名里带 bot（CUBOT、Robot）的手机上的安卓 App 以前会被认成 `bot`。真爬虫的标签不变。
  - **其它 UA（脚本 / 认不出 / 爬虫）**：带有效的**非 web** 客户端标签（`mac|windows|linux|android|ios`-版本）认（原生客户端自报家门）；web 标签要官方 Origin。
  - **自己的工具**：带 `X-LuluPet-Test-Key` 头、值等于 Worker 密钥 `RELAY_TEST_KEY`（见下）。进 Durable Object 之前这个头会删掉。
  - **官方 Origin** = `https://app.richzlulupet.com`、两个壳的源、再加 `ALLOWED_ORIGINS`（逗号分隔的**精确** Origin；可以有一个 `*` 代替主机名里的一段，例如 `https://<项目>--*.web.app` 给 Firebase 预览频道；只认 https）。
    **没有**泛泛的 `*.web.app` / `*.firebaseapp.com`：以前自己部署在 Firebase Hosting 上的网页版副本（用噜噜中转的配对，哪个网址都能用）要把自己的 Origin 写进 `ALLOWED_ORIGINS`，否则真拦时会被挡。
  - **关于 `Origin: null`**：网页的 `fetch` 设了 `referrerPolicy: "no-referrer"`（`web/js/net/firebase.js`），页面也有 `<meta name="referrer" content="no-referrer">`。按 Fetch 规范，跨域 CORS 请求（`response tainting = cors`）和 WebSocket 一定带真实 Origin，只有同源 / no-cors 的 POST 才会因 no-referrer 变成 `null`；
    中转总是跨域，所以不受影响。**这是照规范推的，没有在 WebKit / Firefox 真机上测**（本机只有 Chromium）；观察模式正好用来在真拦之前发现这种情况（`wouldblock` 里出现 `web`）。
  - 拒：`unknown cfnetwork`、`unknown`、`unknown empty`、`bot`、`script *`（curl / node / python / Go / okhttp …）、别人网页里的浏览器、外来 Origin 的 App WebView。
  - ≤ 0.25 的老客户端也是官方的，**这个开关不拦它们**；它们归 `REJECT_OLD_CLIENTS`（§47）管。
- **统计**：被挡的请求记成状态 **`blocked`**（观察模式下是 **`wouldblock`**，请求照常服务）（挂在它自己的标签下，如 `unknown cfnetwork`、`script curl`），不混进 `4xx`，不算活跃房间 / 设备 / 来源。
  日报（`scripts/relay_daily_report.mjs`）概览多一行「拦下的非官方请求（403）」（不算进「出错」），「错误与限速」里有 `blocked` 一行和「被挡掉的非官方请求 … 最多的：…」。
- **测试用的钥匙（给我们自己的脚本放行）**：作者做一次：
  1. `mkdir -p ~/LuluPet-keys && openssl rand -hex 24 > ~/LuluPet-keys/relay-test-key && chmod 600 ~/LuluPet-keys/relay-test-key`（值不要打印、不要提交）；
  2. `cd relay/worker && npx wrangler secret put RELAY_TEST_KEY < ~/LuluPet-keys/relay-test-key`；
  3. 部署：`npx wrangler deploy`。建议先 `BLOCK_UNOFFICIAL_CLIENTS = "report"`（模板默认）看日报一两天，没有误伤再改 `"1"` 再部署。
  `relay/scripts/live-smoke.mjs` 通过 `relay/scripts/test-key.mjs` 读 `~/LuluPet-keys/relay-test-key`（`$LULUPET_RELAY_TEST_KEY_FILE` 可改），放进 `X-LuluPet-Test-Key` 头；没有这个文件就什么都不加。
  其它 e2e（`tools/e2e_*`）都跑本地的中转，不经过这里。**关掉**：`BLOCK_UNOFFICIAL_CLIENTS = "0"` 再部署；和 §47 一样，别只用 `--var`。
- **这是「君子协定」，不是认证**：User-Agent、标签、Origin 都是请求里自己写的，想伪造的人写得出来。它挡的是「别的 App 顺手指向我们的中转」，挡不住有心人。
  真要硬挡得靠客户端密钥 / 签名，那会让开源的客户端没法自己编译，所以没做。
- **本地 wrangler e2e**（`relay/worker/test/worker.e2e.test.mjs`）：模板默认是 `report`，那些测试用的是 node 客户端，为了干净 `startWorker` 默认传 `BLOCK_UNOFFICIAL_CLIENTS:0`，有一条专门测开着的 workerd。
- Node 版中转（自建、`relay/node/server.mjs`）不带这个开关：自建的随便谁用。
- 测试：`relay/test/official.test.mjs`（官方客户端清单 × 开 / 关；外来客户端 × REST / SSE / 升级 × 配对 / 群；公开接口；钥匙；`ALLOWED_ORIGINS`；`blocked` 统计）、`relay/test/report.test.mjs`、`relay/worker/test/worker.e2e.test.mjs`。

## 50. 获批的第三方 App：App 钥匙 + 每日额度 + 申请入口（2026-12-18，只动 Worker，线上格式不变，**未部署**，等作者批准）

决定（作者）：§49 之后，改版 / 第三方 App 如果不是恶意的、又想用我们的中转，要有一条**申请 → 审核 → 批准**的路，而不是只能被 403。默认还是「请用自己的数据库」。
公开说明：`docs/relay-access.md`（双语，规则）、issue 表单 `.github/ISSUE_TEMPLATE/relay-access.yml`、README「噜噜中转」一节的链接。（`.publicignore` 没有排除 `.github/` 和 `docs/relay-access.md`，随下一次发版进公开树。）

- **钥匙怎么带**（`relay/core/apps.js`）：请求头 `X-LuluPet-App-Key: <钥匙>`；浏览器的 WebSocket / EventSource 设不了头，用网址参数 `?k=<钥匙>`（和客户端标签 `?c=` 一个思路）。参数名按**解码后**比较（`?%6B=…` 也算 `k`，也会被去掉）；边缘缓存（旧版小工具读取）的缓存键用的也是去掉钥匙的网址。
  Worker 在进 Durable Object **之前**把头删掉、把 `k` 从转发的网址里去掉（别的参数一字不动）；钥匙不进统计、不进日志，统计里只出现标签 **`app <id>`**（被认出的 App 不算「认不出的 User-Agent」，也不留 UA 样本）。
  CORS 的 `Access-Control-Allow-Headers` 加了 `X-LuluPet-App-Key`。
- **名单**：Worker 密钥 `APPROVED_APPS`，JSON：`[{"id":"lulu-fork","name":"Lulu","keyHash":"<钥匙的 sha256 十六进制>","dailyLimit":20000,"minBeatS":55,"revoked":false}]`。**只存哈希**。
  `minBeatS` 只是记录它答应的心跳下限（日报里看），**不强制**。没有这个密钥 = 没有任何获批 App，行为和 §49 一模一样。
- **三档开关与钥匙**：`"1"`（拦截）和 `"report"`（观察）都认钥匙，**有效钥匙超额度在两档里都是 429**；撤销 / 不认识 / 没带的钥匙在 `"1"` 下 403，在 `"report"` 下照常服务、记 `wouldblock`（只有拦截档才 403，公开文档里写明了）；`"0"` 下钥匙被忽略，没有额度、没有 `app <id>` 标签。
- **判定**（`worker/src/index.js route()`，房间请求，在 `BLOCK_UNOFFICIAL_CLIENTS` 判断的位置）：有效且没撤销的钥匙 → 放行（`"1"` 也放行，观察模式下不记 `wouldblock`），并记在 `app <id>` 下；
  撤销 / 不认识 / 空 / 超过 128 字符的钥匙 = 没带钥匙，走原来的官方判断。**钥匙只放行「官方判断」这一关**：房间 id 检查、≤ 0.25 旧版截止（§47；只有它自报是旧版官方客户端时才会被截，例如带 `?c=windows-0.25.0`）、限流、房间规则一律照旧。
- **每日额度**：数请求（REST、SSE、长连接建立；**不含长连接上的帧**，帧归各房间自己的限流管）。单个 isolate 的计数器管不住一天，所以搭统计这条已有的路：
  isolate 把 `app <id>` 的计数随 60 秒一次的统计 flush 发给 `RelayStats`，`RelayStats` 在 ingest 的回答里带上当天每个 App 的总数（只有这种批次才回 200 + JSON，其余仍是 204），isolate 记下来；之后判断 = 「上次同步时的总数 + 自己之后数的」≥ `dailyLimit` → **429** `{"error":"app quota exceeded","app","dailyLimit","message"}` + `Retry-After`（到北京时间 0 点），记为状态 **`overquota`**（不进 DO、不算活跃房间、不算出错）。
  **不会多出 Durable Object 请求**：isolate 每天第一次见到某 App 时立刻 flush 一次来拿总数（拿不到时最多每 60 秒重试，和平时的 flush 一个节奏，不会丢别的客户端的计数），平时就是原来的 60 秒 flush。flush 进行中又数到的请求不会被同步抹掉（本地计数 → 「在途」→ 回答回来后只扣掉已发出去的那部分，失败则记回本地）。`app <id>` 标签不受「每小时 2000 个键」合并成 other 的限制（个数由获批名单限定），额度才不会因为别的流量而失灵。
  **误差（slack）**：一个 App 可能超出约「同时服务它的 isolate 数 × 每个 isolate 在约 60 秒里收到的它的请求数」，再加最后一次同步到现在的在途请求；一个新 isolate 在第一次同步回来前（一次往返）按 0 算。所以它是**防意外刷量的成本护栏，不是精确计量**。没开统计（没有 `STATS` / `STATS_TOKEN`）时只有单 isolate 计数，不可靠。
- **403 的内容**（`BLOCK_BODY`）：`error` 不变，`message` 中英一句（噜噜中转只为官方噜噜桌宠提供服务；改版或其它 App 可以申请使用，或改用自己的数据库），新增 **`apply`**：`https://github.com/richardzhuang0412/LuluConnect/issues/new?template=relay-access.yml`。
- **工具 `relay/scripts/app-key.mjs`**（不跑 wrangler、不部署）：`new <id> <名字> [--limit N] [--beat S]` 生成钥匙（`lla_` + 32 个随机字符），**只打印一次**，把带哈希的条目写进 `~/LuluPet-keys/approved-apps.json`（600，只有哈希）；`revoke <id>`（条目留着、`revoked:true`，**id 不会释放**）；`rotate <id>`（给已有 id 换一把新钥匙，旧钥匙推送后失效，同时取消撤销；钥匙泄露 / 想让撤销过的 App 恢复就用它）；`list`；`push` 只打印命令。`--file` / `$LULUPET_APPS_FILE` 可换文件（测试用临时目录）。
- **日报**（`scripts/relay_daily_report.mjs`）：新一节「获批的第三方 App」：每个 App 当天的请求、占额度的百分比（额度从上面那个文件读，没有就只显示请求数）、超额被拒次数、最多的请求种类；「错误与限速」里 `overquota` 一行，不算「出错」。
- **作者的流程（审核一个申请）**：
  1. 看 GitHub 上的「申请使用噜噜中转」issue：它改了什么、心跳是否 ≥ 55 秒、预计用户数、规则都勾了没。不合适就回复，建议自建数据库，关掉。
  2. 合适：`node relay/scripts/app-key.mjs new <id> "<名字>" --limit <每天次数>`，把屏幕上打印的钥匙**私下**发给申请人（不要贴在 issue 里）；issue 里回「已批准，id = `<id>`，额度 N/天」。
  3. `node relay/scripts/app-key.mjs push` 会打印命令（文件路径已加引号），自己执行：`cd relay/worker && npx wrangler secret put APPROVED_APPS < '<文件>'`。按 Cloudflare 的文档，`wrangler secret put` 会立即生成并上线一个新版本，**不用另外 deploy 名单就生效**（这一点没有在这里实际跑过，第一次做完用一个钥匙请求验一下）；但包含 §50 的 Worker 代码本身要先 `npx wrangler deploy` 过一次。
  4. 撤销：`app-key.mjs revoke <id>` → 再 `push`；它的钥匙立刻等同于没有钥匙（观察档下照常服务、记 `wouldblock`，拦截档下 403）。换钥匙：`rotate <id>` → `push`。额度不够 / 要调整：改 `approved-apps.json` 里的 `dailyLimit` 再 push。
  5. 日报里「获批的第三方 App」一节看它的用量是否守规矩。
  **没有在这次改动里部署，也没有设密钥**；现在线上仍是 §49 的 `report` 模式。
- **仍然是君子协定**：钥匙是共享秘密，泄露了就撤销换新的；它防的是「别的 App 顺手连上来」和「申请的人超量」，不是防有心人。
- **诊断：被拦（或观察模式下「会被拦」）的请求从哪来**（中转 v0.36.2，只动 Worker 和统计，线上格式只加不改，**未部署**）。起因：观察模式第一周，一个标签只有 `web` 的浏览器客户端一天 3,485 次 `wouldblock`（`rest.r.presence` / `rest.r.messages` 约每分钟一次），多半是真用户在用自己部署的官方网页版，但统计里没有 Origin，认不出来。
  现在每个 `blocked` / `wouldblock` 请求会按（客户端标签，原因码，来源）记一份**每天最多 30 组**的样本（新表 `stats_why`，留 14 天，和 `stats_ua` 一样；有计数和请求类型分布，**没有 IP、房间、设备**），`/_relay/stats` 的每天多一个 `blockedWhy: [{label, reason, origin, n, kinds}]`，日报多一节「会被拦 / 被拦的请求从哪来」（并且「会被挡掉的非官方请求」那一行列出**所有**标签，不再只列前几个）。
  原因码来自 `core/official.js refusalReason`（`blockDecision` 多返回 `reason`）：`origin`（浏览器，或 Electron / App 内置网页，带了不在名单里的 Origin）、`no-origin`、`null-origin`（`Origin: null`）、`bot`、`script`、`unknown-client`。
  来源只记**浏览器标签**请求的 Origin 的协议 + 域名（小写，默认端口去掉，非默认端口保留，≤ 80 字，去掉路径、账号和长 hex / token 样的一段，`sanitizeOrigin`）；`null` 记 `null`，没带记 `(none)`，本机 / 内网地址原样；非浏览器标签一律记 `-`。模式 `0` 什么都不记。
  **规则（作者定）**：有人把**没改过的官方网页版**部署在自己的网站上、又想继续用噜噜中转，要**告诉我们**：用同一张 relay-access 表（新增可选栏「网页版的网址」），我们把地址加进 `ALLOWED_ORIGINS`（可以用一个 `*`，见上）。**不需要 App 钥匙**，网页不用改；不想登记就用自己的数据库。已写进 `docs/relay-access.md`、README 的网页版一节和表单。看到日报里某个 `web` / `origin` / 陌生域名每天很多，先看它是不是这种用户，再决定要不要加进名单、改 `"1"` 之前一定先处理。
  测试：`relay/test/blocked-why.test.mjs`。
- 测试：`relay/test/apps.test.mjs`（有钥匙 / 没钥匙 / 撤销 / 未知；头和 `?k=`；钥匙不到 DO、不进统计；每日额度 429 + 换天；`appTotals`；旧版截止照旧；工具的 new / revoke / list / push 在临时目录）、`relay/test/report.test.mjs`（日报那一节）、`relay/test/official.test.mjs`（403 的内容）。

## 51. 「意见反馈」可以回复：回复码、三个公开接口之外的新路径、三张新表（中转 + 全部客户端，**未部署、未发版**）

- **回复码**：客户端发反馈时现生成 32 字节随机数（base64url），正文多一个 `"reply": base64url(SHA-256(回复码字符串))`。中转只存这个哈希；
  回复码只留在设备上（Mac 偏好 `feedbackThreads` / `feedbackChecked`，网页等 `lulupet.feedbackThreads` / `lulupet.feedbackChecked`），
  之后只放在 POST 正文里（不进网址、不进日志）。和配对、设备、推送 id 没有任何关系。
- **老客户端**：不带 `reply`，存法和回答（`{"ok":true}`）一个字节没变；这些条目不能回复（`canReply: false`）。
- **老中转**：忽略 `reply`，回 `{"ok":true}`。新客户端只有收到 `{"ok":true,"reply":true}` 才记下回复码、说「作者回复后会在这里告诉你」，
  否则和以前一样说「已经收到啦」，以后也不会去查。中转回滚到老代码：查 / 追问得到 404，客户端当作失败，本地记录不丢。
- **路径**：公开（CORS 任何来源，限速）`POST /_relay/feedback/thread`、`POST /_relay/feedback/followup`；作者（Bearer `STATS_TOKEN`，否则 404）
  `POST /_relay/feedback/<id>/reply`、`GET /_relay/feedback/<id>`。`GET /_relay/feedback` 每条多了 `canReply` / `replies` / `followups`，
  顶层多了 `followups`（参数 `followupsSince`，不带时等于 `since`）。具体见 relay/README.md「意见反馈」。
- **存储**：新表 `feedback_reply(item, hash)`、`feedback_msgs(seq, item, ts, who, text)`（`CREATE TABLE IF NOT EXISTS`，`feedback` 表不改，
  Durable Object 不需要新迁移）。删条目、180 天清理时一起删；回滚期间老代码留下的孤儿行，新代码下次清理时删。
- **限制**：追问和新反馈共用同一个「每小时 5 条」和「每天 500 条」；查回复另算每个发送者每小时 60 次（同一出口 IP 的很多人会共用，超了下次再查）；
  每条最多 20 回复 + 20 追问；一次请求最多 10 个回复码。查回复时不认识的回复码和「还没回复」回答完全一样。
- **客户端什么时候请求**：只有手里有 30 天内有动静的回复码时，打开时一次、之后每 6 小时一次（打开反馈窗口时再查一次）。所有还开着的都查，每 10 个一个请求（最多 2 个）。
  设备上最多留 20 条记录。同一次查到的同一条下的几个新回复只提醒一次。
- **发送前先存回复码**（记录带 `state: "sending"`）：超时 / 断线 / 5xx 时保留，明确拒绝（4xx、确实没连上、老中转）才删；分类和正文都一样的重发沿用同一个回复码，别的内容用新的（原来那条保留）。
  201 即使正文读不出来也算已收下；重发到不支持回复的老中转后不再显示「还没确认」。
  中转一个哈希只对应一条：同样内容的重发不再存第二条（带了联系方式就更新上去，照样计入每小时 5 条），同一哈希换了内容回 400。
- **部署顺序**：先部署中转，再发客户端；反过来也不会坏（见「老中转」）。
- 测试：`relay/test/feedback-reply.test.mjs`、`web/tests/feedback-threads.test.mjs`、`LuluCoreTests` 的 `runFeedbackTests`。

## 52. 房间连接数满了时先清掉失联的连接（只动中转；Mac 客户端一处修复；线上格式不变，**未部署、未发版**）

- 原因：睡眠、换网络、进程被杀留下的 socket / SSE 流没有关闭握手，中转从不回收，一直算进 `maxStreams`（配对 20、群 48），满了新连接就收到 429 `Too many streams`。Mac 客户端另有一处：请求超时后丢开 socket 但没关它。
- 现在只在**要拒绝时**清理（`relay.makeRoom`），上限不变，不加定时器和 alarm：**一次只关一条，有空位就停**，而且只关 `staleStreamMs`（3 分钟）内中转没收到过任何东西的。**没动静不等于死了**：让位给 Mac 的网页标签、群里不活跃的设备从不写数据，旧网页只在收不到东西时才 ping，旧 Mac 的协议层 ping 对象看不到。所以顺序是：同一座位同一设备已有更新 socket 的 → 以前写过 presence 的 → 其余；同类里最久没动静的先关（`1001 stale`，暂存的 presence 照常写入）。socket 之后才轮到超过 3 分钟的 SSE（单向，分不出死活，从最老的开始）。活着的客户端被关了会自己重连。
- 新的网页和 Mac 客户端：60 秒没**发**过东西（或没收到东西）就发 `{"op":"ping"}`，由运行时自动回复并记下时间，不唤醒对象；Mac 不再用协议层 ping。
- 统计里的状态多了 `429streams`（清理后仍然满）和 `429subs`（一条 socket 超过 4 个订阅）；响应头 `X-Relay-Throttle` 对应 `streams`（Worker 只缓存 `room` / `writes`，不受影响）。

## 53. 噜妹六套新造型（全部客户端，只多造型名，线上格式不变，**未发版**，计划 0.37.0）

- 噜妹 16 → 22 套：`whitesweater` `bunnyhood` `furcoat` `dino` `queen` `wedding`，`since` 0.37，普通造型（不限季节、参加自动换装、衣橱里带「新」），排在原来的造型后面。
- **老版本收到这些造型名**（TA 穿着它串门、发消息、在群里）：和第 33 节一样。串门 `OutfitRules.visitorOutfit` / 网页 `visitorOutfit` 退回本机记的 TA 造型或默认造型，群里 `GroupController` / 网页 `catalog.outfitOf` 只用本机有的造型。不会崩、不会空白。
- 同一批试做过、没有选上的 12 套（`sailor` `tiger` `ghost` `penguin` `caveman` `bee` `mummy` `santa` `sheep` `rapunzel` `courtbride` `sunflower`，都是噜妹）在 0.37 没有发，已从素材和生成文件里去掉（分支历史里还有）。

## 54. 噜妹再加四套造型（全部客户端，只多造型名，线上格式不变，随 v0.38.0 发布）

- 噜妹 22 → 26 套：`caveman` `ghost` `penguin` `tiger`（第 53 节里没选上的四套，重新采帧、重新抠图），`since` 0.38，普通造型，排在 `wedding` 后面。衣橱里的「新」因此从 0.37 的六套移到这四套。
- 老版本收到这些造型名：和第 53 节一样。

## 55. 停用旧版后的日报口径；外接屏拔掉后宠物回来（中转统计 + 日报 + Mac，线上格式不变，中转 2026-12-30 已部署，Mac 随 v0.38.1 发布）

- **中转**：被 `REJECT_OLD_CLIENTS` 拒掉的 ≤ 0.25 请求记成状态 **`cutoff`**（以前混在 `4xx`），不算活跃房间 / 设备，仍算来源（看得到谁在重试）。回给客户端的 403 不变。
- **日报**：这些请求单独一行，不算消息、心跳、出错、长连接占比，也不算 DO 请求。中转没部署新版时，按「旧版 + 房间请求 + 4xx」认，只有活跃房间分不出来（日报里会注明）。
- **Mac**：屏幕变化 1.5 秒后（等屏幕列表稳定；串门、跑动、拥抱、拖动时每 5 秒再看），宠物中间部分不在任何屏幕上就滑到最近的屏幕；不改保存的位置，那块屏幕接回来就回原处。

## 56. 噜妹再加四套造型（全部客户端，只多造型名，线上格式不变，随 v0.39.0 发布）

- 噜妹 26 → 30 套：`newyear` `sheep` `xmas` `sailor`，`since` 0.39，排在 `tiger` 后面。`newyear`（`springFestival`）和 `xmas`（`christmas`）是噜妹第一批节日造型，规则和噜噜的 `xingshi` / `xmastree` 一样。
- 节日造型 0.39 起随时都能手动换上 / 固定；`season` 只决定 App 自己什么时候挑它（启动默认、自动换装的权重），日期不变。0.38 及更早的客户端过季时仍然不能自己换上，但 TA 穿着来串门时照常显示。
- `sheep` `sailor` 这两个名字在 0.37 试做过但从未发版，现在是新画的。发出后不能改名 / 复用。
- 老版本收到这些造型名：和第 53 节一样。

## 57. 噜妹再加两套造型（全部客户端，只多造型名，线上格式不变，随 v0.40.0 发布）

- 噜妹 30 → 32 套：`thief` `swordgirl`，`since` 0.40，普通造型，排在 `sailor` 后面。发出后不能改名 / 复用。
- 老版本收到这些造型名：和第 53 节一样。
