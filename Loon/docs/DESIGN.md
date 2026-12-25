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

## 去广告补充

[AdBlockSupplement.plugin](../Plugin/AdBlockSupplement.plugin) 只补原插件未覆盖的域名与规则：MITM hostname、URL-REGEX REJECT。插件名不绑定 App。当前保留航旅纵横的 `discardrp` https native `REJECT` 和 `sns.umetrip.com` 的 `rpid=1000019` 开屏 `reject(404)`；汽水音乐的 `api5-hl.qishui.com` MITM/Rewrite 因真机握手失败、Rewrite 从未命中已移除。航旅的 `umehome`／`umerp` response 脚本因真机报 `$request` 不可用已移除；不写 `[General]`、不改 DNS、无定时任务。番茄正文广告需要响应改写，暂未实现。详见[说明](../Script/AdBlockSupplement/README.md)。

## 金融App绕过TUN

[FinanceBypassTun.plugin](../Plugin/FinanceBypassTun.plugin) 只有 `[General]` 的 `bypass-tun` 与 `skip-proxy`，二者使用同一组银行官方域名通配，不含 Rule、Rewrite、Script、Mitm、Cron 或 DNS 设置。插件值追加到主配置，不替换主配置已有条目；不改全局代理模式，也不承诺隐藏 VPN 接口。离线测试 `Tests/finance-bypass-tun.test.js` 校验两组列表一致、仅含约定域名。
