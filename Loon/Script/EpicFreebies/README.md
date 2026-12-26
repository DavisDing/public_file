# Loon Epic 喜加一助手

[EpicFreebies.plugin](../../Plugin/EpicFreebies.plugin) 引用本目录的两个脚本：`cookie-epic.js` 负责一次性换取并保存 OAuth 登录态，`epic-free-games.js` 负责每日领取和手动状态检查。需要 Loon 3.5.1 (983)+。

首次采集登录态时需要 MITM 和证书；看到“登录态已保存”后关闭插件内的「采集 Epic 登录态」开关，日常自动领取不需要 MITM。**脚本不会索要或保存 Epic 密码、邮箱验证码或双重验证码。**

## 范围与边界

| 目标 | 脚本行为 | 不做 |
| --- | --- | --- |
| 获取当前免费游戏 | 读取 Epic 公开的 `freeGamesPromotions` 列表（`zh-CN` / `CN`），只保留正在活动期内、`discountPrice=0` 且 `discountPercentage=0` 的条目，按 `offerId` 去重 | 不抓取付费游戏、预告或已结束活动 |
| 自动领取 | 对普通 0 元优惠，用本机保存的 Epic Launcher OAuth 令牌调用 Launcher 的 `quickPurchase`；成功后只在本机记录该 `offerId`，下次自动运行不再重复下单 | 不保存支付方式、不充值、不领取付费内容、不处理订阅或兑换码 |
| 保留手动路径 | 对 `isCodeRedemptionOnly` 的条目（例如节日神秘游戏占位）不调用领取接口，通知到 Epic 商店或启动器手动领取；接口返回验证码或网页确认要求时同样提示手动处理 | 不绕过验证码、区域限制、家长控制或 Epic 风控 |
| 登录态维护 | 登录跳转响应中的一次性授权码在本机换取 OAuth 令牌；访问令牌临期时用刷新令牌续期并保存轮换后的令牌 | 不自动输入密码，不代替用户完成登录或二次验证 |

当前接口和真实账号结果尚未验收。若通知显示“未确认”或“领取失败”，请先到 Epic 启动器或账户的“库”核对，不要连续重复运行。仅在本人账号上使用，并自行评估自动化领取的账号风险。

## 安装与首次采集

1. 将 [EpicFreebies.plugin](../../Plugin/EpicFreebies.plugin) 和本目录两个 JS 发布到同一仓库的 `main` 分支。[插件地址](https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Plugin/EpicFreebies.plugin) 可在 Loon 中安装；使用其他仓库、分支或目录时同步修改插件内的 Raw 地址。
2. 确认 Loon 的 MITM 已开启且证书已在本机信任。插件声明需要 MITM 的主机只有 `www.epicgames.com`。
3. 打开插件参数「采集 Epic 登录态」，然后在同一台设备的浏览器中打开下面的 Epic 登录地址并登录：

   https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode

   登录成功后页面会跳转到 `www.epicgames.com/id/api/redirect`。插件的响应规则会在本机把这个响应里的 32 位 `authorizationCode` 换成 OAuth 令牌；成功后会出现“登录态已保存”通知，页面本身保持原样。
4. 收到保存成功通知后，**关闭「采集 Epic 登录态」开关**。之后采集规则不再执行，自动领取任务继续运行。插件声明的 `www.epicgames.com` 仍会保留在该插件的 MITM 列表中；如需完全取消对其的 MITM，可在 Loon 的 MITM 设置中手动移除该主机或停用本插件。
5. 在 Loon 中手动运行“立即检查并领取 Epic 喜加一”一次，按通知到 Epic 启动器或官方账户页面核对；再运行“查看 Epic 登录态”确认状态。

如果登录后没有出现通知，先确认采集开关已打开、MITM 与证书有效，再重新打开上面的登录地址登录一次。授权失效后重复第 3～4 步即可覆盖旧的登录态；不要向他人发送登录页显示的 JSON、授权码、Cookie 或令牌。

## 日常使用

- 自动任务：`20 8,20 * * *`，即设备本地时间每日 08:20 和 20:20 各检查一次。Loon 需要保持运行，系统可能延后或合并后台定时任务。
- 手动检查并领取：“立即检查并领取 Epic 喜加一”。无免费游戏或全已拥有时也会显示结果。
- 查看登录态：“查看 Epic 登录态”。只调用 OAuth 校验接口，不刷新令牌、不领取游戏；显示保存的采集时间。
- 自动运行在“没有新游戏”“全部已拥有或本机已记录领取”时静默；有领取、需手动处理或未确认结果时通知。手动运行始终显示结果。

## 登录态、令牌和本机记录

- `loon.epic.session`：只保存 `accessToken`、`refreshToken`、`accountId`、`expiresAt`、`capturedAt` 五个字段，均为本机 Loon 持久化存储。不保存密码、邮箱、显示名或原始登录响应。
- `loon.epic.claimed.v1`：本机领取记录，结构为 `{ accountId, offers: { offerId: 领取时间戳 } }`。只保留最近 30 天、最多 60 条，并且只在 `accountId` 一致时生效。换账号重新采集后旧账号记录自动失效，不需要手动清空。
- 访问令牌在到期前 5 分钟内才刷新；刷新令牌轮换后新令牌与新刷新令牌一起保存。刷新请求、领取请求遇到网络错误或 5xx 不重试；只有只读的免费列表和状态校验最多重试一次。领取返回 HTTP 401（尚未下单）时刷新一次访问令牌并重试同一项。
- 刷新或保存新令牌失败时立即停止本次领取，不把“刷新成功但未写入”当作可用会话。若长时间没有待领取游戏，脚本不会主动刷新，刷新令牌过期后重新采集即可。
- 通知和日志只包含固定状态、HTTP 状态码、计数、清洗后的游戏标题与时间；不输出令牌、刷新令牌、授权码、请求头或原始响应。游戏标题会去除控制字符并截断，通知最多列出 6 个，余下只显示数量。
- 需要清理本机数据时，在 Loon 的脚本数据管理中删除上述键（入口以客户端版本为准）。删除领取记录是安全的：下次会对当前免费游戏重新查询，已拥有时按接口结果跳过。删除会话则需要重新采集。

## 失败与边界说明

- **仅兑换码**：这类免费条目标记为 `isCodeRedemptionOnly=true`，脚本不会调用快速领取，通知“需手动领取（仅兑换码）”。2026-12-26 查询时，Epic 的节日神秘游戏 `DEATHLOOP` 正是这种占位条目，需要到官方商店或启动器手动处理。其它需要网页确认或验证码的响应也只提示手动处理。
- **已在库**：`quickPurchase` 响应明确表示已拥有时计入“已拥有”，并写入本机记录；不报告为新领取。
- **领取失败/未确认**：出现网络错误、HTTP 5xx、未知业务错误或结果不明确时停止后续条目，只报“领取失败”或“未确认”，不显示服务端自由文本。**HTTP 2xx 且响应体没有错误标记才记为已领取**；脚本没有额外查询游戏库来二次验证，最终以 Epic 官方账户记录为准。
- **区域**：免费列表固定使用 `country=CN&allowCountries=CN`；账号所在地区不可领取的条目会由 Epic 拒绝。本插件不绕过区域限制。
- **单账号**：插件只维护一个 Epic 会话。多账号需要分别安装实例；重新采集会覆盖当前会话，领取记录按账号隔离。
- **接口稳定性**：`quickPurchase` 和登录跳转换取令牌使用的是 Epic 客户端/网页流程，不是面向第三方开发者的稳定公开 API；Epic 更新后可能失效。脚本只对通过活动时间和 0 元检查的条目提交请求，不包含任何支付信息；若对自动化行为有顾虑或因接口变化导致未确认，请停止使用并手动领取。

## 验证与已知未验证项

2026-12-26 的离线测试与无凭据探测：

- `node --test Tests/*.test.js`：全套 89 项通过，其中本插件新增 19 项；两个脚本通过 `node --check` 语法检查。离线测试使用脱敏夹具模拟 `$httpClient`、`$persistentStore` 和通知回调，覆盖授权码换取、令牌刷新/轮换/保存失败、免费列表活动与 0 元过滤、仅兑换码/验证码/已拥有/网络/5xx、只读重试一次、写操作不重试、本机记录按账号隔离、标题清洗与凭据不泄漏。测试不访问网络，不代表 iOS、macOS 或 tvOS Loon 运行时验收。
- 无凭据公开探测：`freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN` 返回 HTTP 200 和当前免费/即将开始条目；Epic 登录跳转 API 未登录时返回 JSON，`authorizationCode` 为 `null`；OAuth 令牌端点用公开 Launcher 客户端标识和无效 refresh token 返回 `invalid_refresh_token`（不是 `invalid_client`）；`quickPurchase` 用无效 Bearer 返回 HTTP 401 的令牌校验失败。以上均未使用真实 Epic 账号，也没有创建订单。用命令行请求登录页时遇到 Cloudflare 403，不能据此判断真实浏览器行为。
- 本机 macOS Loon 运行时：2026-12-26 通过 Loon MCP 以临时本地 HTTP 地址运行两个脚本，`epic-free-games.js` 的“未登录领取”和“状态未保存”分支、`cookie-epic.js` 的无响应分支都正常输出日志并按预期结束；未安装或修改客户端配置、未使用真实账号。

| 环境 | 静态/离线 | 客户端真机或真实账号 |
| --- | --- | --- |
| iOS | 通过 JavaScript 语法检查与 Node 离线测试 | 未在独立 iOS 设备或真实 Epic 账号上验收；这是首要目标平台 |
| macOS | 通过 JavaScript 语法检查与 Node 离线测试 | 本机 Loon MCP 已运行未登录/无响应分支；真实会话、授权码换取和领取未运行 |
| tvOS | 通过 JavaScript 语法检查与 Node 离线测试 | 未运行；Loon 的定时任务、后台执行和 Safari 登录采集可用性需单独确认 |

**未完成的关键验收**：真实 Epic 账号的授权码换取、刷新令牌轮换、`quickPurchase` 成功响应与到账核对均未执行。首次使用务必在 iOS 上的 Loon 手动运行并核对官方库；若接口字段与社区参考不同，以“未确认”为准并停止自动运行。

## 停用

- 只停止采集：关闭「采集 Epic 登录态」开关。
- 停止全部自动领取：停用或移除 `EpicFreebies.plugin`；脚本不会自动删除已经保存的会话或领取记录。
- 清理本机数据：在 Loon 数据管理中删除 `loon.epic.session` 和 `loon.epic.claimed.v1`。

## 参考

- [Loon Script 新语法](https://nsloon.app/docs/Script/script_v2/) 与 [插件格式](https://nsloon.app/docs/Plugin/)
- [FaserF/ha-gamesfree：Epic Launcher OAuth 与 quickPurchase 流程参考](https://github.com/FaserF/ha-gamesfree)（MIT，见 [第三方声明](NOTICE.md)）
- [vogler/free-games-claimer：Epic 喜加一浏览流程与限制说明](https://github.com/vogler/free-games-claimer)
