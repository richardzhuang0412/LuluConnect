# 国内下载镜像（download mirror）

GitHub 在中国大陆经常打不开，release 附件的下载尤其容易卡住。所以每个版本的安装包同时放一份在我们自己的域名上
（Cloudflare R2 存文件，lulupet-web 这个 Worker 提供下载；`app.richzlulupet.com` 国内能连，中转流量里大约一半来自国内）。

## 组成

| 东西 | 在哪 | 做什么 |
|---|---|---|
| R2 桶 `lulupet-downloads` | Cloudflare 账号 | 存文件：`v<版本>/<固定文件名>`（含 `.sig`；带版本号的副本不存，见下）、`latest.json`、`index.json` |
| `web-worker/`（`dl.mjs` + `index.mjs`） | lulupet-web Worker，绑定名 `DL` | `GET/HEAD /dl/<路径>` 直接从 R2 读：支持 Range（断点续传）、ETag / If-None-Match / If-Range、正确的 Content-Type / Length / Disposition（下载时保存成带版本号的名字：`v0.34.0/LuluPet.zip` → `LuluPet-v0.34.0-Mac.zip`，只改白名单里的固定名，从路径推出，不回显任何用户输入）；`v<版本>/` 下的文件永久缓存（immutable），`latest.json` / `index.json` 缓存 60 秒；不存在 → 404。只有 `/dl` 和 `/dl/*` 会跑这段代码（`assets.run_worker_first` 是路径数组；按 Cloudflare 文档，不匹配的请求直接由静态资源回答、不会调用 Worker，所以加了 `main` 不会让每个静态文件都计一次 Worker 调用——部署后可在 Workers 的请求数里确认），网页其它部分仍是纯静态资源 |
| `web/download.html`（`js/download-page.js`、`css/download.css`） | 网页版一起部署，`/download` | 下载页：认系统、一个大按钮、三步图文教程；读 `/dl/latest.json`，读不到就退回 GitHub 链接并提醒「可能比较慢」 |
| `scripts/release_mirror.sh <版本>` | 发版机 | 把某个版本的文件传到 R2、写 `index.json`、最后写 `latest.json`、只留最新 2 个版本 |
| 更新器 | Mac `Sources/LuluCore/Updater.swift` + `Sources/LuluPet/AppUpdater.swift`；Windows / Linux `windows/update-check.js`；安卓 `UpdateCheck.kt` | 先问镜像、再问 GitHub；下载先镜像、后 GitHub；**签名检查不变** |

`web/sw.js` 不拦截 `/dl/` 和 `/download`（它们直接走网络）；页面是 `html_handling: auto-trailing-slash`，`/download` 即 `download.html`。

## latest.json

```json
{ "version": "0.34.0", "date": "2026-12-15", "items": ["更新日志条目…"],
  "assets": { "LuluPet.zip": {"size": 236978176, "sha256": "…"}, "LuluPet.zip.sig": {…}, "LuluPet-v0.34.0-Mac.zip": {…}, … } }
```

文件地址永远是 `/dl/v<version>/<assets 里的名字>`。`latest.json` 总是**最后**写，所以它从不指向还没传上去的文件。

## 开启（第一次，作者做）

1. Cloudflare 控制台 → R2 → 开通（需要绑一次付款方式；免费额度够用：出站流量免费，存 2 个版本约 1.5 GB）。
2. 建桶：`cd relay && npx wrangler r2 bucket create lulupet-downloads`
3. 部署网页版：`scripts/deploy_web_public.sh`（会把桶绑定成 `DL`，并打开 `/dl/*`）。部署前桶必须已经存在，否则 wrangler 会报错并提示建桶；想暂时不带镜像部署：`LULU_WEB_NO_DOWNLOADS=1 scripts/deploy_web_public.sh`。
4. 把已经发布的版本传上去：`scripts/release_mirror.sh 0.34.0`（没给 `--from-dir` 时从 GitHub release 下载文件再上传）。
5. 检查：`curl -sI https://app.richzlulupet.com/dl/latest.json`，然后用浏览器打开 `https://app.richzlulupet.com/download`。

以后每次 `scripts/release.sh` 发版，GitHub release 建好以后会自动调用 `release_mirror.sh --from-dir <同一批文件>`；
它失败（没登录、R2 出问题、断网）**只警告**，并打印要重跑的命令 `scripts/release_mirror.sh <版本>`。

## 脚本细节

- 文件和 GitHub release 里的**完全一样**（同样的名字、同样的签名和隐私扫描状态）：release.sh 调用时直接用它准备好的上传文件夹；手动跑时用 `gh release download` 取回已发布的文件。上传前每个 `.sig` 都用 `scripts/update_signing_key.sh verify`（App 里编进去的公钥）验过，对不上就整个停下来、什么都不上传。
- `wrangler r2 object put` 单个文件上限 300 MiB（Mac 的 zip 约 225 MB）；超过会停下并说明（那时要改用 S3 兼容接口 / rclone）。
- 幂等：`index.json` 记着每个文件的 size + sha256，相同的文件跳过；`--force` 全部重传。
- 只有已知名字的固定名文件（和 `.sig`）会被镜像；带版本号的副本 `LuluPet-v<版本>-*` 不存（Worker 下载时自己换名），别的一律跳过并提示。
- 「已经传过」的判断不只信 `index.json`：还要对象真的在桶里、大小一致（HEAD 公开地址；本地模式直接读），否则重传。读桶状态用公开地址的 HTTP 状态（404 = 空桶），不再靠解析 wrangler 的报错文字（所以要先部署带 `/dl/` 的网页版，再跑镜像脚本）。
- `latest.json` 只在这个版本不比桶里记录的最新版旧时才写（手动补传旧版本不会把「最新」拨回去；要拨用 `--force-latest`）。
- 清理：只保留最新 2 个版本，更旧的 `v<版本>/` 对象删掉（删不掉只警告）；`latest.json` 指的版本永远不会被删。
- `--dry-run`：只检查文件和签名并打印计划，不连网络、不跑 wrangler。
- `LULU_MIRROR_LOCAL=<目录>`：用 wrangler 的本地（Miniflare）R2 代替 Cloudflare，试用和测试用（`web/tests/release-mirror.test.mjs`）。`LULU_MIRROR_BUCKET` 换桶名。

## 更新器的顺序

1. **问版本**：`https://app.richzlulupet.com/dl/latest.json`，6 秒超时；它说的版本**比当前新**才算数。连不上 / 404（桶是空的）/ 读不懂 / 它说「不比我新」（可能是镜像落后：某次发版镜像没传成功）→ 再问 GitHub API（正常超时，镜像已有答案时 GitHub 失败就忽略），取两边较高的版本，所以落后的镜像冻结不了更新。release.sh 里镜像失败会打一大块红字提醒，重跑 `scripts/release_mirror.sh <版本>`。
2. **下载**：镜像的 `v<版本>/<文件>` + 同一处的 `.sig`；任何一步失败（连不上、HTTP 错误、30 秒没有数据、没有签名、**签名对不上**）→ 换 GitHub 的那一对文件。签名和文件永远来自同一个来源，验过才用；所有来源都不行就不装，提示去下载页。
3. `--update-feed`（测试源）只用它自己的地址，不碰镜像也不碰 GitHub。自建数据库的用户不受影响：更新器本来就不依赖他们的数据库，离线时两个来源都连不上，行为和以前一样（静默失败，下次再查）。
4. 「去下载」按钮现在打开下载页（`/download`），不再直接打开 GitHub 的页面。

测试：`web/tests/dl-worker.test.mjs`（Worker，假桶）、`dl-worker.e2e.test.mjs`（真 wrangler dev + Miniflare R2）、`download-page.test.mjs`、`update-mirror.test.mjs`（顺序和超时）、`release-mirror.test.mjs`；Mac：`swift run LuluCoreTests`；渲染：`node tools/e2e_download_page.mjs`（手机 / 电脑宽度，空桶和假的 latest.json）。

## 已知限制 / 以后可以做

- **降级风险（Windows / Linux）**：安装包的 `.sig` 只签文件字节、不含版本号。镜像（或 GitHub）被攻破的人只能提供「作者签过名的」文件，但可能是一个签过名的**旧**安装包，客户端会照装（降级）。Mac 版装之前会检查新包的版本比当前新，没有这个问题。以后的做法：发版时额外签一份带版本号的清单（`{version, files: {name: sha256}}`），客户端先验清单签名、再比对版本和文件哈希。现在不做。
