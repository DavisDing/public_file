# Loon 后台自动签到

[SignInAuto.plugin](../../Plugin/SignInAuto.plugin) 引用本目录中的 11 个脚本，包含三类规则。

- 六条 Cron 签到任务（对应 `bilibili.js`、`ithome.js`、`baidupan.js`、`aliyundrive.js`、`pinduoduo.js`）——始终启用，不拦截网页、不依赖 MITM；其中 B站任务会在开始前按需自动刷新登录态。
- 五条 MITM 登录态采集规则（对应五个 `cookie-*.js`）——受插件内的「采集登录态」开关控制，首次使用或授权失效时打开，采集完成后关闭。
- 一个通用脚本 `login-status.js`——在 Loon 中手动运行，显示五个平台是否保存过登录态及采集时间，并联网检查是否有效；阿里云盘是否自动刷新授权由 `check_auto_refresh` 开关控制，默认关闭。

需要 Loon 3.5.1 (983)+。仅采集登录态期间需要 MITM 和证书；日常签到无需 MITM（采集开关关闭后，签到照常运行）。

## 范围和边界

| 目标 | 后台执行的检查与动作 | 不做 |
| --- | --- | --- |
| B站主站每日登录 | 先按需刷新登录态；查询 `/x/member/web/exp/reward`；`login=false` 时读取经验流水 `/x/member/web/exp/log`，再访问一次主站（访问主页、`nav/stat` 和账号信息各一次），随后用经验流水和奖励状态交叉复查是否入账 | 看视频、投币、分享 |
| 大会员特权领取 | 先查 `/x/vip/privilege/my` 的卡券状态；只对 `type=1` B币券、`type=2` 会员购优惠券中 `state=0` 的项发一次领取请求 | 漫画券、包邮券、装扮、课堂等其它类型；消费或兑换 |
| IT之家签到 | 用本机 `userHash` 生成现有签名参数并请求签到；随后读取连续天数、累计天数和金币 | 阅读、分享、答题 |
| 百度网盘签到 | 会员成长值先查 `signinlist` 再签到并复查；签到返回 421003 时查询会员信息，非会员按不适用处理；之后单独查、签 PC 网盘积分并复查 | 每日答题、任务中心签到、补签、额外领奖 |
| 阿里云盘签到 | 用本机 refresh_token 刷新授权，调用 v2 签到列表接口并提交 `isReward=false`，检查今日记录状态是否为 `normal`；读取当日奖励明细，领取状态为可领取的签到奖励、已完成任务奖励（VIP 日奖励先查会员资格），领取后复查 | 代为完成任务、组队、其它活动 |
| 拼多多每日打卡 | 用本机采集的网页登录态查询百亿补贴会员打卡状态；只有明确可打卡时才调用一次签到接口，并复查为已打卡 | 自动抽奖、消费券点亮、浏览任务和其它任务 |

百度积分只使用 PC 积分通道 `/coins/pc/signinlist`、`/coins/pc/signin`。任务中心的设备指纹通道不在本轮范围。大会员卡券如果有其它可领取类型，脚本也不会顺带领取。

阿里云盘只领取签到活动页当日奖励里状态为 `finished` 的签到奖励和任务奖励，跳过 `verification`（已领取）和 `unfinished`（未达成）。`vipDay` 奖励先调用 `vip_day_info` 确认 `isVip=true` 后才调用 `vip_day_reward`。领取成功以复查列表中的奖励状态变为 `verification` 为准；任一次领取请求异常都会停止后续领取并只报“未确认”。脚本不会代为完成任何任务，也不参与组队。

阿里云盘签到和领奖请求的 `Authorization` 直接使用 access token，不加 `Bearer` 前缀；签到列表接口提交 `isReward=false`。`signInInfos` 的 `day` 是活动第几天，`date` 才是当月日期：脚本按 `date` 定位今日记录，签到奖励接口的 `signInDay` 仍使用 `day`。旧版没有 `date` 字段的响应才退回按 `day` 匹配。`exp/reward` 的 `login` 布尔值可能滞后，B站主站会用 `exp/log` 中当天是否有“登录奖励”记录来交叉核验。

百度网盘成长值签到返回 421003 时，脚本会只读查询 `membership/user` 的 `user_tag`。`is_vip`、`is_svip`、`is_vipv2`、`is_vip_v2` 都为 0 时按“未开通会员，不适用”处理，不把这一项算作失败；仍会独立查询和签到网盘积分。

2026-12-25 在本机 Loon 对本人账号实测：v2 `sign_in_list` 能签到并按 `date` 找到今日 `normal` 记录，但 `/v1/activity/sign_in_reward` 返回 HTTP 403（服务端提示“请升级最新客户端访问”），奖励状态仍是 `finished`，并未领取成功。脚本会停止后续领取并报“未确认（HTTP 403，需在阿里云盘 App 领取）”；当天仍需在官方 App 手动领取。

拼多多只执行每日打卡：已打卡时不再请求写接口；抽奖日或状态不明确时跳过；签到成功以复查状态为已打卡为准。脚本不会自动抽奖、点亮消费券或完成浏览任务。

B站直播签到活动已经下线，自动签到中已移除对应功能：没有直播签到 Cron，也没有 `live` 手动入口，`bilibili.js` 只负责主站每日登录与大会员特权领取。

## B站登录态自动刷新

B站主站签到和大会员任务开始前，如果本机 B站 Cookie 含 `ac_time_value` 和 `bili_jct`，会先调用 `/x/passport-login/web/cookie/info` 检查 `refresh`。`refresh=false` 时只做检查，不改写登录态。`refresh=true` 时依次：

1. 用 RSA-OAEP-SHA256 生成 `correspondPath`，请求 `/correspond/1/{correspondPath}` 读取 `refresh_csrf`；
2. 用旧 Cookie、旧 `ac_time_value` 和 `refresh_csrf` 请求 `/x/passport-login/web/cookie/refresh`，保存 `Set-Cookie` 中的新 Cookie 和响应里的新 `refresh_token`；
3. 用新 Cookie 和新 `bili_jct`、旧 `ac_time_value` 请求 `/x/passport-login/web/confirm/refresh`，随后用新登录态继续原签到。

检查和获取刷新参数属于只读请求，瞬时网络错误或 429/5xx 最多重试一次；`cookie/refresh` 和 `confirm/refresh` 不自动重试。检查或准备阶段失败会提示并沿用旧登录态继续签到；刷新请求失败、缺少新登录态或保存失败会停止本次签到并提示。确认失败时新登录态已经保存，会提示并继续签到。`ac_time_value` 缺失时不会调用刷新接口。

旧版 B站采集白名单不含 `ac_time_value`。更新插件后请重新打开「采集登录态」，在已登录的浏览器打开 `https://www.bilibili.com/` 一次，等待“登录态已保存”，再关闭开关；否则仍会按旧方式只使用 Cookie，无法调用刷新接口。

## 安装和首次采集

1. 确认 [插件](../../Plugin/SignInAuto.plugin) 和本目录的 11 个 JS 已发布到同一仓库的 `main` 分支。
2. 先停用旧签到订阅和旧插件中会执行点赞、弹幕、答题或额外领奖的任务，避免重复或越界执行。不要用旧订阅替换整份 Loon 配置。
3. 在 Loon 中安装 `SignInAuto.plugin`。插件内置一个「采集登录态」开关（默认关闭），以及 `api.bilibili.com`、`napi.ithome.com`、`pan.baidu.com`、`auth.alipan.com`、`auth.aliyundrive.com`、`m.pinduoduo.net`、`api.pinduoduo.com`、`mobile.yangkeduo.com` 的 MITM 声明；首次采集前请确认已信任 Loon 的证书。

插件地址：

```text
https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Plugin/SignInAuto.plugin
```

发布时请一并提交 `Loon/Plugin/SignInAuto.plugin` 和 `Loon/Script/SignIn/`，确认插件和 11 个 JS 的 Raw 地址均返回 HTTP 200 后再导入。使用其他仓库、分支或目录时，需同步修改插件中的脚本地址。

## 首次获取登录态

登录态只保存在当前 Loon 的持久化存储里，不写入仓库、通知或本脚本日志。脚本按需只保存以下字段：

| 服务 | 保存内容 | 触发获取 |
| --- | --- | --- |
| B站 | `SESSDATA`、`bili_jct`、`DedeUserID`、`ac_time_value` 等白名单 Cookie | 在已登录的浏览器打开 `https://www.bilibili.com/`，等待“B站登录态已保存”通知 |
| IT之家 | `userHash` | 在 IT之家 App 打开签到页面，等待“登录信息已保存”通知 |
| 百度网盘 | `BDUSS` | 在已登录的浏览器打开 `https://pan.baidu.com/` 及会员/成长值页面，等待“登录态已保存”通知 |
| 阿里云盘 | `refresh_token` | 在已登录的阿里云盘 App 触发一次登录授权，等待“授权已保存”通知 |
| 拼多多 | 拼多多网页登录 Cookie、`PDDAccessToken`、`pdd_user_id`、`anti-token`、`ETag`、User-Agent 和打卡页 Referer | 在已登录的拼多多 App 打开百亿补贴会员打卡页一次，等待“拼多多登录态已保存”通知 |

通知未出现时，先确认插件内的「采集登录态」开关已打开、MITM 已开启、证书已信任，再重新打开对应官方页面。采集规则只匹配用于确认登录身份的少量 URL。若已有其它插件占用相同请求脚本，需要自行调整启用顺序。授权过期后重新打开「采集登录态」开关，重复上面的获取步骤，保存的新值会覆盖旧值。

### 查看登录态并检查有效性

Loon 的插件参数界面只显示静态的开关、输入框或选择项，脚本不能把运行结果回写到该控件，因此不能在插件页直接显示动态状态。插件中新增了标签为“查看登录态获取状态”的通用脚本：在 Loon 中手动运行一次，会显示五个平台的保存时间，并联网请求各平台的只读状态接口，结果显示为“有效”“已失效”“暂时无法判断”或“未保存”。B站 HTTP 412、网络异常、风控响应等不会误报为已失效；没有保存凭据的平台不发起请求。

采集成功后新增的五个时间键为 `loon.signin.capturedAt.bilibili`、`loon.signin.capturedAt.ithome`、`loon.signin.capturedAt.baidu`、`loon.signin.capturedAt.ali`、`loon.signin.capturedAt.pdd`，只保存毫秒时间戳。拼多多只有在会话含 token、uid 和网页 Cookie 时才显示为已保存。

插件参数“检查时自动刷新授权”默认关闭。关闭时阿里云盘显示“未检查（自动刷新关闭）”；开启后检查阿里云盘会调用 refresh_token 接口，成功时保存轮换后的 refresh token 并显示“有效（已刷新）”。这个开关只影响状态检查入口，不影响日常签到任务，也不控制 B站签到任务的按需自动刷新。

### 采集完成后：关闭采集开关，只留签到

1. 收到五个“已保存”通知（或在 Loon 中确认任务手动运行能读到登录态）后，把插件里的「采集登录态」开关**关掉**即可。
2. 关闭开关后，五条采集规则不再拦截网页，签到 cron 照常运行。插件声明的八个 MITM 域名仍会保留在配置里（基本无感）；如需彻底关闭这些域名的 MITM，可在 MITM 设置里手动去掉，或改用之前拆成两个插件的方案。
3. 在 Loon 中手动运行六条签到任务各一次。主站任务会先查状态；会员券、IT之家、百度、阿里和拼多多任务会显示各自的核对结果。统一以通知明细和官方客户端记录为准，不以“点按成功”作为验收。
4. 以后保持插件启用即可。若某个平台授权失效，重新打开「采集登录态」开关，按上表刷新登录态，再关闭开关。

`loon.signin.bili.cookie`、`senku_ithome_userHash`、`loon.signin.baidu.cookie`、`loon.signin.ali.refreshToken` 这四个存储键没有变化，已有登录态可直接沿用；拼多多使用新键 `loon.signin.pdd.session`，需要单独采集。

## 版本核对

当前包版本为 `v2026.12.25.2`。插件 `#!desc` 和状态通知会显示该版本；插件 `#!date` 显示 `2026-12-25`。十一个 JS 文件头部都写有“版本”和“修改时间”注释，更新后可打开对应脚本核对，避免把未上传成功误认为已经生效。

插件内的远程脚本地址带有 `?v=2026.12.25.2` 参数，更新插件后会请求新的脚本 URL，避免继续命中旧缓存；更新后请刷新插件或重新导入，再手动运行一次当天任务。

## 定时规则

以下时间使用设备本地时间，六条任务错开：

| 时间 | 任务 |
| --- | --- |
| 每日 08:00 | B站主站每日登录 |
| 每月 1、15 日 08:04 | B站大会员特权领取（先查状态，已领不写） |
| 每日 08:06 | IT之家签到 |
| 每日 08:08 | 百度网盘会员成长值和网盘积分 |
| 每日 08:10 | 阿里云盘签到 |
| 每日 08:12 | 拼多多每日打卡 |

大会员任务在每月 1 日和 15 日运行，每次先查卡券状态；只有状态明确为“未领取”的 B币券或会员购优惠券才会发写请求。

## 安全与失败处理

- 通知和代码只包含固定说明、状态码与经过校验的计数，不打印 Cookie、Token、请求头或原始响应；百度网盘和拼多多也不回显服务端自由文本。
- 通知采用“短状态 + 少量结果”格式：标题固定为平台名，副标题写结果，正文只保留必要的天数、积分、余额或项目状态。
- 登录态采集规则只在需要确认身份的具体 URL 上运行，不使用整域名写入。
- 只有 `cookie-*.js` 会读取 `$request` / `$response`，且成功或失败都会用 `$done({})` 原样放行请求/响应，不会因获取登录态而断开官方页面。五个签到 JS 不读取或改写请求/响应。
- `login-status.js` 显示本机保存状态和采集时间，并访问各平台官方接口检查登录态；阿里云盘仅在开关开启时刷新授权。网络错误、HTTP 412 和风控响应只标为“暂时无法判断”，不当作失效，也不在通知或日志中输出凭据。
- 先读后写；已签或已领会短路。首个领取请求出现网络或响应异常时，不再继续第二项。
- 缺失必要字段、非 2xx、非 JSON、超时或未知业务码都只报“未确认”，不报成功。阿里云盘不以 `success=true` 单独证明今日签到或奖励领取成功：签到查今日明细，奖励查复查列表里的状态；拼多多签到成功后重新查询，只有复查为已打卡才报成功。
- 只读状态查询遇到网络错误或 429/5xx 时最多等待后重试一次；签到、领券、领奖励等写操作不自动重试。IT之家签名按 UTC+8 生成，不依赖设备时区。
- `$httpClient` 由 Loon 发出请求，流量路径取决于 Loon 的代理配置；账号所属平台服务器可能据此识别自动化行为，请仅在本人账号上使用。

## 验证范围和已知风险

[离线测试](../../Tests/signin-auto.test.js) 使用脱敏夹具模拟 Loon 的 `$httpClient`、`$persistentStore` 和通知回调，覆盖成功、已签、重复运行、登录失效、网络异常、坏响应、字段缺失、额外动作保护、敏感值不进通知、状态与有效性检查（含自动刷新开关）、脚本版本注释，B站 Cookie 按需自动刷新（RSA-OAEP 参数、Set-Cookie 回写、确认、无需刷新、检查重试与刷新写失败不重试、保存失败、旧凭据回退、大会员任务复用新登录态）、阿里云盘的签到奖励/任务奖励/VIP 日奖励领取、已领取与未达成跳过、领取失败停止、复查未确认，拼多多的采集、先查后签、复查、抽奖日跳过、风控与网络失败，以及“采集脚本不发起网络请求、签到脚本不含请求/响应采集逻辑、采集规则受开关控制、签到任务不受开关影响、只读查询最多重试一次、写操作不重试”。

2026-12-25 另通过本机 Loon MCP 在本人账号手动运行了更新后的三个脚本（仅输出状态与计数）：阿里云盘按 `date` 找今日记录后确认已签到，但 `sign_in_reward` 返回 HTTP 403，脚本报“部分未确认”并停止后续领奖；百度网盘显示“今日已签 / 成长值：未开通会员，不适用 / 积分：已签”；B站主站访问主页、`nav/stat` 和账号信息后，`exp/reward` 的 `login` 仍为 false，`exp/log` 仍无当天登录奖励，报“未确认”。

本轮新增的 B站 Cookie 自动刷新仅通过 Node 离线模拟验证（SHA-256 与 Node 一致，RSA-OAEP-SHA256 用临时 1024 位密钥回环解密通过）；另用无凭据的 Loon 脚本探测确认当前运行时支持 `BigInt`、`Uint8Array` 和 `crypto.getRandomValues`，未运行完整刷新流程或使用真实账号验证刷新成功。需要更新插件并重新采集含 `ac_time_value` 的 B站登录态后，在 iOS、macOS 等客户端分别实测。

| 环境 | 结果 |
| --- | --- |
| 静态检查 | JavaScript 语法检查和 Node 离线测试 47 项通过，不代表 Loon JavaScriptCore 运行通过 |
| iOS | 未在独立 iOS 设备验收；本次仅通过本机 Loon MCP 手动运行 |
| macOS | 2026-12-25 通过本机 Loon MCP 在本人账号手动运行更新后的三个脚本，结果见上；未在官方客户端核对到账 |
| tvOS | 未运行；MITM 证书和网页登录态获取是否可用需单独确认 |

IT之家与百度网盘使用的不是面向第三方开发者的稳定公开 API；阿里云盘的签到与奖励接口、B站卡券状态码和网页端 Cookie 刷新流程、拼多多打卡接口也需要真实账号确认。阿里云盘 `finished` 与 `unfinished` 状态已在本人账号观察到；`verification`、VIP 日资格字段以及任务奖励/VIP 日奖励的领取路径尚未实测成功，取自社区实现；拼多多的打卡状态、`anti-token` 与 `ETag` 取值参考社区实现，尚未用真实账号验证。如与官方客户端记录不一致，以官方记录为准并先停止重复运行。B站主站返回 HTTP 412 时属于请求受限，可能由风控触发，脚本会停止且不自动重试。B站主站访问主页后 `exp/reward` 的 `login` 仍可能为 false、经验流水也可能暂时没有当天登录奖励；脚本这时只报“未确认”，不会当作成功。百度网盘成长值返回 421003 时，脚本只在会员信息明确为非会员时报“未开通会员，不适用”；会员仍返回 421003 时只报告“未允许（421003）”，不当作成功，也不影响已独立成功的网盘积分通道。B站直播签到活动已下线，相关功能已从自动脚本移除。接口、风控或字段可能随客户端更新变化；如果改为“未确认”或失败，先看对应官方客户端当天的记录，再核对接口，不要连续重复运行。不得在公开 Issue、脚本、截图或日志中放真实 Cookie、Token、userHash 或响应正文。

## 停用

- 仅停止登录态采集：关闭插件内的「采集登录态」开关，签到任务不受影响。
- 停止全部后台签到：停用或移除 `SignInAuto.plugin`。插件不会自动回退旧订阅，也不会自动清除已经写入的登录态；需要清理时，在 Loon 的脚本数据管理中处理本脚本的持久化存储，具体入口以客户端版本为准。停用后仍应在官方 App 核对当天记录。

## 参考

- [Loon Script 新语法](https://nsloon.app/docs/Script/script_v2/) 与 [插件格式](https://nsloon.app/docs/Plugin/)
- [B站卡券状态与领取接口说明（社区整理的归档快照）](https://raw.githubusercontent.com/SocialSisterYi/bilibili-API-collect/ab2762aeaa0aad65603478ca704cd4cbc3b9c425/docs/vip/action.md)
- [百度网盘签到接口逆向记录（2026-10）](https://forg.netlify.app/2026/10/28/crack/20261028-baidupan-checkin-crack/) 与 [公开实现](https://github.com/xvkong233/qlscript/blob/main/baidu_netdisk.py)
- [阿里云盘签到与任务奖励领取的社区实现](https://github.com/Stonewuu/aliyundrive_autosign)
- [拼多多打卡协议与字段参考（ZenmoFeiShi/Qx，v1.2.0）](https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js)
