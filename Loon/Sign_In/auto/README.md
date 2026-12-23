# Loon 后台自动签到

本目录是真实的 Loon 后台签到脚本，不是“提醒你打开 App”。职责拆成两个可独立启停的插件：

- `SignInCookie.plugin`：**登录态采集插件**，激活四条 MITM 请求/响应规则，对应四个 `cookie-*.js`。首次使用或授权失效时启用，采集完成后直接停用，之后无需保留 MITM。
- `SignInAuto.plugin`：**后台签到插件**，只有六条每日 Cron 规则，对应四个签到 JS（`bilibili.js`、`ithome.js`、`baidupan.js`、`aliyundrive.js`）。不拦截网页，不要求 MITM，独立读取本机已保存的登录态。

需要 Loon 3.5.1 (983)+。仅在采集登录态期间需要开启 MITM 并信任证书；日常定时签到无需 MITM。

## 范围和边界

| 目标 | 后台执行的检查与动作 | 不做 |
| --- | --- | --- |
| B站主站每日登录 | 查询 `/x/member/web/exp/reward`；`login=false` 时访问一次主站，再查询是否入账 | 看视频、投币、分享 |
| B站直播签到 | 调用一次直播 `DoSign`；处理成功、今日已签、登录失效和未知状态 | 粉丝牌、点赞、分享、弹幕 |
| 大会员特权领取 | 先查 `/x/vip/privilege/my` 的卡券状态；只对 `type=1` B币券、`type=2` 会员购优惠券中 `state=0` 的项发一次领取请求 | 漫画券、包邮券、装扮、课堂等其它类型；消费或兑换 |
| IT之家签到 | 用本机 `userHash` 生成现有签名参数并请求签到；随后读取连续天数、累计天数和金币 | 阅读、分享、答题 |
| 百度网盘签到 | 会员成长值先查 `signinlist` 再签到并复查；之后单独查、签 PC 网盘积分并复查 | 每日答题、任务中心签到、补签、额外领奖 |
| 阿里云盘签到 | 用本机 refresh_token 刷新授权，调用签到列表，检查今日记录状态是否为 `normal` | 额外奖励领取、组队、其它活动 |

百度积分只使用 PC 积分通道 `/coins/pc/signinlist`、`/coins/pc/signin`。任务中心的设备指纹通道不在本轮范围。大会员卡券如果有其它可领取类型，脚本也不会顺带领取。

## 安装和首次采集

1. 将本目录四个签到 JS、四个 `cookie-*.js`、`SignInAuto.plugin` 和 `SignInCookie.plugin` 原样上传到 GitHub 仓库 `DavisDing/public_file` 的 `main` 分支，路径为 `Loon/Sign_In/auto/`。如果仓库、分支或目录不同，要同步替换两个插件内的 URL。
2. 先停用旧签到订阅和旧插件中会执行点赞、弹幕、答题或额外领奖的任务，避免重复或越界执行。旧提醒助手 [SignInHelper.conf](../SignInHelper.conf) 不需要留作后台任务。不要用它替换整份 Loon 配置。
3. 在 Loon 中先安装 `SignInCookie.plugin` 和 `SignInAuto.plugin`。确认采集插件允许 `api.bilibili.com`、`napi.ithome.com`、`pan.baidu.com`、`auth.alipan.com`、`auth.aliyundrive.com` 的 MITM，并信任 Loon 的证书。不开启 MITM 时采集插件收不到登录态；签到插件本身不依赖 MITM。

两个插件地址：

```text
https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Sign_In/auto/SignInAuto.plugin
https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Sign_In/auto/SignInCookie.plugin
```

上传后先确认两个插件和八个 JS 的 Raw 地址都可读（HTTP 200），再导入 Loon。

## 首次获取登录态

登录态只保存在当前 Loon 的持久化存储里，不写入仓库、通知或本脚本日志。脚本按需只保存以下字段：

| 服务 | 保存内容 | 触发获取 |
| --- | --- | --- |
| B站 | `SESSDATA`、`bili_jct`、`DedeUserID` 等白名单 Cookie | 在已登录的浏览器打开 `https://www.bilibili.com/`，等待“B站登录态已保存”通知 |
| IT之家 | `userHash` | 在 IT之家 App 打开签到页面，等待“登录信息已保存”通知 |
| 百度网盘 | `BDUSS` | 在已登录的浏览器打开 `https://pan.baidu.com/` 及会员/成长值页面，等待“登录态已保存”通知 |
| 阿里云盘 | `refresh_token` | 在已登录的阿里云盘 App 触发一次登录授权，等待“授权已保存”通知 |

通知未出现时，先确认 `SignInCookie.plugin` 已启用、MITM 已开启、证书已信任，再重新打开对应官方页面。采集规则只匹配用于确认登录身份的少量 URL。若已有其它插件占用相同请求脚本，需要自行调整启用顺序。授权过期后临时重新启用采集插件，重复上面的获取步骤，保存的新值会覆盖旧值。

### 采集完成后：停用采集，只保留签到

1. 收到四个“已保存”通知（或在 Loon 中确认任务手动运行能读到登录态）后，**停用或移除 `SignInCookie.plugin`**。
2. 不再需要采集时，可关闭上述五个域名的 MITM，并取消或关闭证书记录在本机的对应信任（仅当没有其它规则使用）。`SignInAuto.plugin` 不需要这些 MITM 主机，仍会照常运行。
3. 在 Loon 中手动运行 `SignInAuto.plugin` 的六条任务各一次。主站任务会先查状态；直播、会员券、IT之家、百度和阿里任务会显示各自的核对结果。统一以通知明细和官方客户端记录为准，不以“点按成功”作为验收。
4. 以后只需要保持 `SignInAuto.plugin` 启用。若某个平台授权失效，临时重新启用 `SignInCookie.plugin` 和对应 MITM，按上表刷新登录态，再停用采集插件即可。

与旧版单插件相比，`loon.signin.bili.cookie`、`senku_ithome_userHash`、`loon.signin.baidu.cookie`、`loon.signin.ali.refreshToken` 这四个存储键没有变化。如果旧插件已采集过，可直接替换为拆分后的文件，无需重新采集；如果旧单插件仍安装在 Loon 中，请移除它，避免它继续携带采集规则或重复定时任务。

## 定时规则

以下时间使用设备本地时间，六条任务错开两分钟：

| 时间 | 任务 |
| --- | --- |
| 每日 08:00 | B站主站每日登录 |
| 每日 08:02 | B站直播签到 |
| 每日 08:04 | B站大会员特权领取（先查状态，已领不写） |
| 每日 08:06 | IT之家签到 |
| 每日 08:08 | 百度网盘会员成长值和网盘积分 |
| 每日 08:10 | 阿里云盘签到 |

大会员任务改为每日查卡券状态，不再只在 1 日、15 日运行。这样能适配实际领取周期；只有状态明确为“未领取”的 B币券或会员购优惠券才会发写请求。

## 安全与失败处理

- 通知和代码只包含固定说明、状态码与经过校验的计数，不打印 Cookie、Token、请求头或原始响应。
- 登录态采集规则只在需要确认身份的具体 URL 上运行，不使用整域名写入。
- 只有 `cookie-*.js` 会读取 `$request` / `$response`，且成功或失败都会用 `$done({})` 原样放行请求/响应，不会因获取登录态而断开官方页面。四个签到 JS 不读取或改写请求/响应。
- 先读后写；已签或已领会短路。首个领取请求出现网络或响应异常时，不再继续第二项。
- 缺失必要字段、非 2xx、非 JSON、超时或未知业务码都只报“未确认”，不报成功。阿里云盘不以 `success=true` 单独证明今日签到，还会检查今日明细。
- `$httpClient` 由 Loon 发出请求，流量路径取决于 Loon 的代理配置；账号所属平台服务器可能据此识别自动化行为，请仅在本人账号上使用。

## 验证范围和已知风险

当前仅完成离线验证：`Tests/signin-auto.test.js` 使用脱敏夹具模拟 Loon 的 `$httpClient`、`$persistentStore` 和通知回调，覆盖成功、已签、重复运行、登录失效、网络异常、坏响应、字段缺失、额外动作保护、敏感值不进通知，以及“采集脚本不发起网络请求、签到脚本不含请求/响应采集逻辑、两个插件的职责隔离”。没有向真实服务发送账号请求。

| 环境 | 结果 |
| --- | --- |
| 静态检查 | JavaScript 语法检查和 Node 离线测试通过，不代表 Loon JavaScriptCore 运行通过 |
| iOS | 未运行，未接入设备 |
| macOS | 未运行 Loon 客户端，未获取真实登录态，未验证账号到账 |
| tvOS | 未运行；MITM 证书和网页登录态获取是否可用需单独确认 |

IT之家与百度网盘使用的不是面向第三方开发者的稳定公开 API；阿里云盘的签到接口、B站卡券状态码也需要真实账号确认。接口、风控或字段可能随客户端更新变化；如果改为“未确认”或失败，先看对应官方客户端当天的记录，再核对接口，不要连续重复运行。不得在公开 Issue、脚本、截图或日志中放真实 Cookie、Token、userHash 或响应正文。

## 停用

- 仅停止登录态采集：停用或移除 `SignInCookie.plugin`，签到任务不受影响。
- 停止全部后台签到：停用或移除 `SignInAuto.plugin`。两者都不会自动回退旧订阅，也不会自动清除已经写入的登录态；需要清理时，在 Loon 的脚本数据管理中处理本脚本的持久化存储，具体入口以客户端版本为准。停用后仍应在官方 App 核对当天记录。

## 参考

- [Loon Script 新语法](https://nsloon.app/docs/Script/script_v2/) 与 [插件格式](https://nsloon.app/docs/Plugin/)
- [B站卡券状态与领取接口说明（社区整理的归档快照）](https://raw.githubusercontent.com/SocialSisterYi/bilibili-API-collect/ab2762aeaa0aad65603478ca704cd4cbc3b9c425/docs/vip/action.md)
- [百度网盘签到接口逆向记录（2026-10）](https://forg.netlify.app/2026/10/28/crack/20261028-baidupan-checkin-crack/) 与 [公开实现](https://github.com/xvkong233/qlscript/blob/main/baidu_netdisk.py)
- [旧版脚本修复补丁说明](../repairs/README.md)
