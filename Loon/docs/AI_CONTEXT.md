# 项目上下文

项目面向 iOS、macOS 和 tvOS 的 Loon 客户端。目录用途见 [README](../README.md)。

本项目位于 GitHub 仓库 `DavisDing/public_file` 的 `main` 分支下。本文以 `Loon/` 为项目根目录。公共分流规则按业务分类放在 `Rule/`。自动签到入口为 [Plugin/SignInAuto.plugin](../Plugin/SignInAuto.plugin)，通过 Raw 地址引用 `Script/SignIn/` 中的脚本。说明和许可文件与脚本一同维护。`dist/` 只用于本地打包。

## 配置维护

Loon 客户端维护实际配置。仓库不生成、托管或同步整份配置。公共规则通过订阅更新，策略绑定、节点筛选、代理链、DNS 和本地规则在客户端维护。个人域名、NAS 地址、公司内部域名及 IP、节点订阅地址、凭据和私钥均不得写入公开文件。

通过 Loon MCP 调整客户端时，先只读核对当前配置，逐项讨论并确认后再修改。修改后检查生效状态。

## 平台优先级

**iOS（iPhone/iPad）> macOS > tvOS，iOS 是最主要目标。** 新增或修改插件、脚本时，先保证 iOS 端可用，再适配 macOS，最后 tvOS。功能取舍、交互、通知或兼容性发生冲突时以 iOS 为准，不得为了 macOS 或 tvOS 牺牲 iOS 主路径。平台差异和验证结果按 iOS、macOS、tvOS 分别记录。

## DNS 质量检测

自动测速默认保留基础八组。开启「自动加测国际 DNS」后，额外测试 Cloudflare 与 Google DoH，仍使用国内样本。手动可独立选择国内或国际域名、Cloudflare 与 Google DoH 以及两个本机自定义 DNS 端点。历史和 CSV 按栏位及协议标记，地址只在客户端参数中填写。

[DNSQuality.plugin](../Plugin/DNSQuality.plugin) 通过网络变化事件和通用脚本调用 [DNS 测速与报告](../Script/DNSQuality/README.md)，要求 Loon Build 988+。默认一轮，可选两轮，无周期测速。结果仅在 Loon 本机存储，手动结果及执行日志显示网络编号和可识别的 SSID。CSV 文本附加 ssid 列，未知时留空，不生成文件。手动清理需 30 秒内再次运行，保留编号和名称。客户端继续维护真实 DNS 和内网映射。插件不修改配置或上传结果。

## 后台自动签到

[后台自动签到](../Script/SignIn/README.md)是当前维护的签到实现：一个插件 `SignInAuto.plugin` 内置「采集登录态」开关，含六条签到 Cron（对应五个签到 JS，其中 B站大会员任务每月 1、15 日运行）、五条受开关控制的 MITM 登录态采集规则（对应五个 `cookie-*.js`）和一个手动状态与有效性检查入口 `login-status.js`。采集完成后关闭开关即停用采集，签到任务继续运行。登录态使用本机持久化存储；`login-status.js` 同时显示是否保存过、采集时间并联网检查有效性，网络错误和风控只报暂时无法判断。B站每日签到任务开始前会在保存了 `ac_time_value` 时检查并按需刷新登录态，保存轮换后的 Cookie 和 refresh token 后继续签到；旧版采集的 B站登录态需重新采集一次以取得刷新凭据。插件参数 `check_auto_refresh` 默认关闭，开启后仅阿里云盘检查会刷新并轮换 refresh token。Loon 插件页参数控件是静态的，不能由脚本回写动态状态，因此状态通过通用脚本通知展示。脚本头部含版本与修改时间，插件 `#!desc` 显示当前版本。脚本目录说明见 [Script 目录](../Script/README.md)。

B站直播签到活动已下线，自动签到中已移除该功能：没有直播签到 Cron，也没有 `live` 手动入口。

阿里云盘签到后还会读取当日奖励明细：只领取状态明确为可领取的签到奖励、已完成任务奖励和 VIP 日奖励（VIP 日奖励先查会员资格），不代为完成任务、不组队，领取后再查一次列表。

拼多多只执行每日打卡和复查：查询到明确可打卡时才调用一次签到接口，已打卡或抽奖日不写；不自动抽奖、不点亮消费券、不执行其它任务。它的登录态保存在 `loon.signin.pdd.session`，包含网页登录 Cookie 和打卡所需请求头。

在 `Loon/` 目录运行 `node --test Tests/*.test.js` 验证签到和 DNS 测速离线逻辑。测试不联网、不使用真实账号，也不代表 iOS、macOS、tvOS Loon 客户端验收。凭据、Cookie、Token、userHash、请求头和原始响应不得写入仓库或日志。

语法参考 [Loon 官方文档](https://nsloon.app/docs/intro)。涉及平台差异时分别核对客户端支持情况。

## Epic 喜加一助手

[Epic 喜加一助手](../Plugin/EpicFreebies.plugin) 引用 [EpicFreebies 脚本](../Script/EpicFreebies/README.md) 中的 `cookie-epic.js` 与 `epic-free-games.js`。插件内「采集 Epic 登录态」开关控制一条 `www.epicgames.com/id/api/redirect` 的 MITM 响应规则；`cookie-epic.js` 把登录跳转响应里的 32 位 `authorizationCode` 通过公开 Launcher OAuth 客户端换为令牌，只在本机保存 `loon.epic.session`（访问令牌、刷新令牌、账号 ID、到期时间、采集时间），不保存密码或显示名。采集成功后关闭开关，日常任务不需要 MITM。

`epic-free-games.js` 的 Cron（本地时间每日 08:20、20:20）与手动入口读取 `freeGamesPromotions` 的 `zh-CN` / `CN` 列表，只处理当前活动期内价格为 0 的条目；`isCodeRedemptionOnly` 或接口要求验证码/网页确认的条目只提示手动领取，不尝试绕过。普通 0 元条目调用 Launcher `quickPurchase`，成功后在本机 `loon.epic.claimed.v1` 按 `accountId` 记录 `offerId`（保留 30 天、最多 60 条），避免重复下单。访问令牌临期才刷新并以单键记录保存轮换后的令牌；只读列表与状态校验最多重试一次，刷新、领取写请求不自动重试；领取返回 401 时刷新一次后仅重试同一项。通知和日志只使用固定状态、计数、清洗后的游戏标题与时间，不输出令牌、授权码或原始响应。

离线测试为 [epic-freebies.test.js](../Tests/epic-freebies.test.js)。2026-12-26 已通过 Node 离线测试、无凭据公开端点探测，并在本机 macOS Loon MCP 运行未登录/无响应分支；但尚未用真实 Epic 账号验证授权码换取、刷新令牌轮换或 `quickPurchase` 到账，也未在 iOS、tvOS Loon 客户端或 macOS 真实会话中验收；`quickPurchase` 属客户端流程而非稳定公开 API，真实账号结果以 Epic 官方库为准。

## 去广告补充

[AdBlockSupplement.plugin](../Plugin/AdBlockSupplement.plugin) 是独立补充插件，需与原去广告插件同时启用，插件名不绑定 App。当前只保留航旅纵横：`discardrp` 的 `https` native `URL-REGEX` `REJECT`，以及 `sns.umetrip.com` 的 native 响应按请求头 `rpid == "1000019"` `reject(404)`。汽水音乐曾补 `api5-hl.qishui.com` 的 MITM 与 Rewrite，2026-12-26 通过 Loon MCP 实测该主机请求全部 `mitm_failed`、Rewrite 从未命中；暂停抓包后 App 改走 `api3-hl.qishui.com` 才恢复，但广告回来，因此已移除汽水规则。Loon 抓包开启时会临时把所有域名加入 MITM（`extraMitmHosts=*`），排查去广告前必须先暂停抓包。`红果短剧广告拦截` 的 `DOMAIN-SUFFIX,zijieapi.com,REJECT` 会拒掉 `tnc*.zijieapi.com`，原汽水插件的 TNC 改写无法生效；TNC 主机也已有 MITM 握手失败记录。真机曾反馈 response 脚本 `$request` 不可用，已移除 `umehome`、`umerp` 的 rpid 判断和对应 MITM 主机。番茄小说正文广告需要响应改写，不在本插件内。离线测试为 `Tests/adblock-supplement.test.js`，真机 MITM 与 App 行为未验收。
