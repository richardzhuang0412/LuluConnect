# 使用噜噜中转：给改版和第三方 App / Hosted-relay access for modified and third-party apps

**噜噜中转（作者运行的服务器）默认只给官方噜噜桌宠用。** 别的 App、脚本、别人的网页直接连上来会收到 `403`。
*The hosted relay is for the official LuluPet builds. Other apps, scripts and foreign web pages get `403`.*

## 默认：用自己的数据库 / Default: use your own database

改过的客户端、fork、自己另做的 App，**默认请用自建数据库**：免费 Firebase，约 10 分钟，只需要一个人建一次，
见 [README：Firebase 设置](../README.md#两个人用firebase-设置) 和 [docs/firebase-setup.md](firebase-setup.md)。
自己的数据库没有额度、没有审核，也不用经过我们。
*Forks and modified apps should use their own (free) Firebase database by default: no quota, no review.*

## 想用我们的中转：申请 / Applying

确实想用，就开一个 issue：[申请使用噜噜中转 / Request hosted-relay access](https://github.com/richardzhuang0412/LuluConnect/issues/new?template=relay-access.yml)，
填 App 名字、改了什么、是否开源、预计用户数、心跳方式、联系方式，并勾选下面的规则。
批准后会**私下**给你一把 App 钥匙（不会贴在 issue 里）。
*Open the issue form above. If approved, you get an app key privately.*

## 自己部署的官方网页版 / Your own copy of the official web app

如果你把**没改过的官方网页版**部署在自己的网站上（比如自己的 Firebase Hosting：`https://<项目 ID>.web.app`），又想继续用噜噜中转：
**请告诉我们网页的地址**。开同一张表（[申请使用噜噜中转](https://github.com/richardzhuang0412/LuluConnect/issues/new?template=relay-access.yml)），只填「网页版的网址」那一栏（和 App 名字、联系方式；其它栏写「官方网页版，没改」即可），
我们会把这个地址加进允许名单（`ALLOWED_ORIGINS`）。**不需要 App 钥匙**，网页也不用改。没登记的网址，中转开启拦截后会拒绝它的请求。
不想登记的话，就用自己的数据库（上面「默认」）。
*If you host an unmodified copy of the official web app on your own site (e.g. your own Firebase Hosting) and want to keep using the hosted relay, tell us its address with the same form (fill in the web address field). We add it to the allow-list (`ALLOWED_ORIGINS`); no app key is needed and the page needs no change. Otherwise use your own database.*

## 规则 / Rules

1. **请求频率不高于官方客户端**：在线心跳（presence）至少隔 55 秒；能用长连接（WebSocket）就用长连接，不要轮询。
   *No more requests than the official client: presence at least 55 s apart; use the long connection, do not poll.*
2. **如实表明身份**：每个请求都带上钥匙，不冒充官方客户端（不要伪造官方的 User-Agent、客户端标签或网页的 Origin）。
   *Identify yourself honestly: send the app key on every request; never impersonate an official client.*
   - HTTP / SSE：请求头 `X-LuluPet-App-Key: <钥匙>`
   - 浏览器里的 WebSocket / EventSource（设不了请求头）：网址参数 `?k=<钥匙>`
   - 钥匙只用来认出你的 App，中转不会把它转给数据库、也不会记在统计里；统计里你的 App 只以 `app <id>` 这个名字出现。
3. **非商业**，并遵守[角色版权说明](../NOTICE.md)：「水豚噜噜」的形象不属于我们，不要拿去售卖、商业推广或上架商店。
   *Non-commercial, and respect the character IP notice in NOTICE.md.*
4. **每天有请求额度**（批准时定，默认每天 20000 次请求，北京时间 0 点重置）。超过以后返回 `429`，第二天自动恢复。
   额度是用来防止意外刷量的，数字是近似的（会略有超出）。
   *A daily request quota (default 20,000 per day, resets 00:00 Asia/Shanghai); beyond it you get `429`. The count is approximate.*
5. **许可可以随时撤销**；服务器容量紧张时，**官方用户优先**。撤销后你的钥匙等同于没有钥匙，请求按第一条处理（`403`）。
   *Access can be revoked at any time; official users come first when capacity is tight.*
6. **内容端到端加密，批准不改变这一点**：消息、昵称、位置都在你们的设备上加密，中转只转发密文。
   批准只是允许你们的 App 使用这台服务器，我们看不到内容，也不会替你们解密。
   *Content is end-to-end encrypted; approval does not change that.*

**说明（观察模式 / 拦截模式）**：中转有三档。**拦截**（`1`）时没有有效钥匙的非官方请求收到 `403`；**观察**（`report`，试运行阶段）时谁都不会被拒，
没有钥匙、钥匙已撤销或不认识的请求照常服务、只被记成「如果开了拦截会被挡」；**关**（`0`）时钥匙不起作用、也没有额度。
有效的钥匙在拦截和观察两档都受每日额度限制，超了就 `429`。
*Modes: with blocking on (`1`), a request without a valid key gets `403`. In observe mode (`report`, the trial phase) nobody is refused: a request without a key, or with a revoked or unknown key, is served and only counted as would-be-blocked. With the switch off (`0`) keys do nothing and there is no quota. A valid key is subject to the daily quota in both `1` and `report` modes (429 when exceeded).*

钥匙不等于别的权限：它不绕过房间规则、限流或「≤ 0.25 的旧版本不再服务」的规定。
*A key bypasses nothing else (rate limits, room rules, the old-version cutoff).*
