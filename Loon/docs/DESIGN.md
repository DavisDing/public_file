# 设计

## 公共资源与本地配置

`Rule/` 按业务维护可独立订阅的公共规则文件。客户端订阅对应文件，在本地指定策略组和匹配顺序。同一业务需要不同策略时，按策略拆分规则文件。更新已有订阅只需刷新对应资源，无需合并或替换客户端配置。

节点筛选、策略组、代理链、全局 DNS 和私有规则保留在 Loon 客户端。复写可在客户端设置，也可随公开插件发布。插件入口集中在 `Plugin/`，引用的 JS 按功能放在 `Script/`。

平台优先级固定为 **iOS（iPhone/iPad）> macOS > tvOS**。设计或修改插件、脚本时，先保证 iOS 的 Loon 能力与交互可用，再做 macOS 适配，最后处理 tvOS；出现兼容性或功能取舍时以 iOS 为准。验证和已知差异按此顺序分别记录。

## DNS 质量检测

自动和手动测速扩展均以可选 extra 数组存储栏位、协议及样本，基础八组保留原顺序。旧记录缺省为国内样本，CSV v3 按最近记录合并可选列，未测留空。自定义地址只传给 DNS 查询，不写入历史或报告。

[DNSQuality.plugin](../Plugin/DNSQuality.plugin) 的 network-changed 和三个 generic 入口共享一个脚本。自动入口等待 15 秒，使用持久化任务标识合并连续事件，同网络短时间内跳过重复测试。每批最多两轮，最多三个并发。「自动加测国际 DNS」默认关闭。开启后每轮增加六次查询，分别使用 Cloudflare 和 Google DoH 解析同一组国内域名。检测过程中发现网络名称变化则放弃该批。只在测速入口使用 `$dns.query`，不设 Cron。完整非缓存样本按中位耗时比较，失败和缓存单列。通知展示关键数字，脚本输出记录网络编号、可识别的 SSID 和测速明细，查看与导出共用入口并在日志末尾给出可复制的 CSV。

历史按本机网络编号分组，最近 30 天最多 60 次。网络名称与编号独立保留最近 60 组，旧数据按原有分组值匹配。手动清理先预览，30 秒内再次执行才清空历史，新增记录后重新确认。报告和手动导出从本机读取。CSV 文本含最近 10 次的小时、编号、触发方式、轮数和数值样本，末列追加 ssid，不生成文件。详见[数据格式与使用说明](../Script/DNSQuality/README.md)。SSID 映射由客户端维护。

## 后台签到

[后台签到](../Script/SignIn/README.md) 由 [SignInAuto.plugin](../Plugin/SignInAuto.plugin) 引用 `Script/SignIn/` 下的 11 个脚本：内置 `[Argument]` 的 `capture_enabled` 开关（默认关闭）控制五条只匹配登录确认 URL 的 MITM 采集规则（对应五个 `cookie-*.js`），六条 Cron（对应五个签到 JS，其中 B站大会员每月 1、15 日运行）始终启用。采集成功后关闭开关即停用采集，签到任务继续运行，日常签到不依赖 MITM。B站主站和大会员任务开始前会在已保存 `ac_time_value` 时查询 `/cookie/info`，需要时依次调用 `/correspond/1/{correspondPath}`（RSA-OAEP-SHA256）、`/cookie/refresh` 和 `/confirm/refresh`，保存新的 Cookie、`ac_time_value` 后继续原签到；`cookie-*.js` 需把登录页下发的 `ac_time_value` 纳入 B站采集白名单。每次运行只用本机登录态调用对应服务：B站主站先查后触发再查，大会员每月 1、15 日先查卡券状态再只领两项，百度成长值和积分分别先查后签再查，IT之家按 UTC+8 生成签名并签到，阿里云盘用 v2 签到列表接口提交 `isReward=false`，再读取奖励明细：只领取状态为可领取的签到/任务奖励，VIP 日奖励先查会员资格，领取后复查；拼多多先查今日打卡状态，仅在明确可打卡时调用一次签到接口并复查，不自动抽奖、不点亮消费券。B站直播签到活动已下线，自动脚本中不再包含直播签到 Cron 或 `live` 入口。

Loon 插件参数控件是静态配置，脚本没有回写控件文字的接口，因此不把登录态状态伪装成插件参数。插件提供一个 `generic` 通用脚本 `login-status.js`：手动运行时显示五个平台的保存状态、采集时间，并联网检查有效性，区分“有效”“已失效”“暂时无法判断”“未保存”。`check_auto_refresh` 开关默认关闭，仅控制阿里云盘在检查时是否刷新并轮换 refresh token；`login-status.js` 对其余平台只做只读验证，B站签到任务中的按需刷新不受该开关控制。网络错误、HTTP 412 和风控响应只标为暂时无法判断，不误报失效，也不输出凭据。五个采集脚本只在凭据首次保存或变化时更新各自的时间戳。所有自动脚本头部写有版本和修改时间，插件 `#!desc` 显示版本，供更新后核对。

`$httpClient` 调用和响应状态通过本地测试替身验证；通知只写固定说明、状态码与计数，不包含服务端自由文本。只读状态查询遇到瞬时网络错误或 429/5xx 时最多重试一次，签到和领取等写操作不自动重试。登录态保存键为本机 Loon 持久化存储，不属于仓库配置。客户端证书、MitM 和实际账号结果需要在 iOS、macOS、tvOS 上分别验收。

## Epic 喜加一助手

[EpicFreebies.plugin](../Plugin/EpicFreebies.plugin) 内置默认关闭的「采集 Epic 登录态」开关，控制一条匹配 `www.epicgames.com/id/api/redirect` 且限定 Launcher `clientId` 的 MITM 响应规则。`cookie-epic.js` 只读响应体中的 32 位 `authorizationCode`，通过公开 Launcher OAuth 客户端换取令牌，保存 `loon.epic.session` 后始终用 `$done({})` 原样放行；采集失败只显示固定说明或 HTTP 状态码。开关关闭后不采集，自动任务不受影响。

`epic-free-games.js` 的 Cron（`20 8,20 * * *`）和两个 Generic 入口共用。领取流程先读公开 `freeGamesPromotions`（`zh-CN` / `CN`），只保留活动期内 `discountPrice=0`、`discountPercentage=0` 的条目并按 `offerId` 去重；`isCodeRedemptionOnly` 不进入快速领取。其它条目用 `loon.epic.session` 的访问令牌调用 Launcher `quickPurchase`，访问令牌在到期前 5 分钟内才刷新并保存轮换后的刷新令牌。成功后写入按 `accountId` 隔离的本机记录 `loon.epic.claimed.v1`（30 天、最多 60 条），自动运行对已拥有或本机已记录条目静默；手动入口始终给出结果。

错误处理优先停止而非重试写操作：免费列表和状态校验等只读 GET 遇到网络错误、429 或 5xx 最多等待后重试一次；令牌刷新、`quickPurchase` 的网络错误或 5xx 不重试并停止后续条目。领取遇到 401 时先刷新一次再重试同一项；刷新失败或新令牌保存失败立即中止。仅兑换码、验证码/网页确认要求计为手动；已拥有单独计数；只有 HTTP 2xx 且响应体没有错误标记才计为已领取，不额外虚构复查结果。通知最多列出 6 个清洗、截断后的游戏标题，其余只显示数量；凭据、授权码、请求头和原始响应不进通知和日志。

平台实现与验证顺序保持 iOS → macOS → tvOS。当前生态接口以社区参考的 Launcher OAuth 与 `quickPurchase` 流程为准；macOS Loon 仅运行了未登录/无响应分支，真实账号流程与 iOS、tvOS 客户端结果尚未验收，不能把 Node 离线模拟或未登录分支等同于真机领取成功。

## 去广告补充

[AdBlockSupplement.plugin](../Plugin/AdBlockSupplement.plugin) 只补原插件未覆盖的域名与规则：MITM hostname、URL-REGEX REJECT。插件名不绑定 App。当前保留航旅纵横的 `discardrp` https native `REJECT` 和 `sns.umetrip.com` 的 `rpid=1000019` 开屏 `reject(404)`；汽水音乐的 `api5-hl.qishui.com` MITM/Rewrite 因真机握手失败、Rewrite 从未命中已移除。航旅的 `umehome`／`umerp` response 脚本因真机报 `$request` 不可用已移除；不写 `[General]`、不改 DNS、无定时任务。番茄正文广告需要响应改写，暂未实现。详见[说明](../Script/AdBlockSupplement/README.md)。
