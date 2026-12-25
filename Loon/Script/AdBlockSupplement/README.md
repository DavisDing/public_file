# 去广告补充规则

[插件](../../Plugin/AdBlockSupplement.plugin) · [离线测试](../../Tests/adblock-supplement.test.js)

独立于原去广告插件的补充规则，**原插件需要保持启用**。只新增或修正原插件没有覆盖到的域名与规则，不改原插件文件，也不改 DNS、代理或路由设置。插件名不绑定具体 App，后续补充其他 App 继续加在这里。

## 补充了什么

| App | 原插件的问题 | 本插件补充 |
| --- | --- | --- |
| 航旅纵横 | `URL-REGEX` 写成 `^http?://`，只匹配 `http://`；开屏来自 `sns.umetrip.com` 的 native 响应（`rpid: 1000019`「开屏页」，广告 `advertId: 1017905`，落地页 `opactivity.umetrip.com/app/my2026/...`） | 把规则改为 `https?` 并保留 `discardrp` 的 `REJECT`；新增 `sns.umetrip.com` 的 MITM，并在请求头 `rpid == "1000019"` 时 `reject(404)`（只拦开屏页，不影响其它 sns 页面） |

### 汽水音乐已移除（v2026.12.26.6）

2026-12-26 通过 Loon MCP 核对用户 iPhone 上的实际状态：

- 启用本插件后，`api5-hl.qishui.com` 的请求全部 `mitm_failed`（TLS 握手失败），本插件针对它的 7 条 `request ... reject_dict(200)` 从未命中（请求统计 `rewrite = 0`）。
- 暂停抓包后，`api5-hl.qishui.com` 仍记录 72 次 `mitm_failed`（此时 `loon_mitm_match` 显示命中来源是本插件，而不是抓包）；App 改走 `api3-hl.qishui.com` 后才恢复正常，但广告也回来了。
- 原「汽水音乐去广告」插件的 `api5-lq.qishui.com`、`webcast-open.douyin.com`、`tnc*-*.zijieapi.com` 也记录到握手失败。

也就是说，当前版本下汽水音乐不能靠 Loon MITM 改写去广告：把 `api5-hl.qishui.com` 加进 MITM，主 API 就全部失败；不加 MITM，按 URL 的 Rewrite 又不会生效。因此本插件不再包含汽水音乐的 MITM 和 Rewrite，避免继续制造失败请求。原「汽水音乐去广告」插件同样建议停用，直到握手失败问题解决。

补充：`红果短剧广告拦截`（`hgdj.lpx`）的 `DOMAIN-SUFFIX,zijieapi.com,REJECT` 会先拒掉 `tnc*.zijieapi.com`，使原「汽水音乐去广告」对 TNC 的 response 改写拿不到响应。即使放行 TNC，其主机也已记录到 MITM 握手失败，不能只靠修这条冲突恢复。

### 抓包会临时 MITM 所有域名

在 Loon 开启「抓包」时，`loon_capture_status` 显示 `extraMitmHosts: ["*", "-*.apple.com", "-*.icloud.com"]`。此时几乎所有域名都会被临时加入 MITM，证书校验严格的 App（汽水音乐等）会大量 `mitm_failed`，表现为「网络出错，请检查网络」、封面丢失、发现页报错。判断去广告插件效果前必须先暂停抓包；暂停后当前会话的请求记录仍可用来核对（需要保留记录时用请求记录，而不是抓包）。

## 变更记录

- **v2026.12.26.6**：移除汽水音乐的 `api5-hl.qishui.com` MITM 与 7 条 Rewrite（实测全部 `mitm_failed`，从未命中）。插件当前仅保留航旅纵横规则。
- **v2026.12.26.5**：定位到航旅开屏来自 `sns.umetrip.com` 的 native 响应（`rpid: 1000019`「开屏页」），新增按 `rpid` 请求头的 `reject(404)`；MITM 加入 `sns.umetrip.com`，移除临时探测域名（`umestartup`、`opactivity`、`static`、`oss`、`appmsg`、`memberequity`），不再拒绝 `umestartup`。
- **v2026.12.26.4**：临时放行 `umestartup.umetrip.com` 的 native 请求（保留 MITM），用捕获查看响应体，确认「2026年度飞行报告」开屏是否来自它；确认后再收紧。
- **v2026.12.26.3**：航旅开屏实际显示「2026年度飞行报告」，说明来源可能是运营活动接口或素材，而不是 native 接口。临时把 `opactivity.umetrip.com`、`static.umetrip.com`、`oss.umetrip.com`、`appmsg.umetrip.com`、`memberequity.umetrip.com` 加入 MITM 以从请求记录查看 URL，定位后再收紧规则。
- **v2026.12.26.2**：插件改为通用名「去广告补充规则」。真机反馈航旅 response 脚本报 `ReferenceError: Can't find variable: $request`，先移除对 `umehome`／`umerp` 的 response 脚本及对应 MITM 主机，只保留 https 的 `URL-REGEX` `REJECT`。此前记录显示 `umehome.umetrip.com/gateway/api/umetrip/native`（`rpid: 1000002`）被改成了 404，而该响应约 14.6 KB、疑似首页数据，也一并回退。
- **v2026.12.26.1**：初版。

## 不包含

- **汽水音乐**：已移除（见上）。
- **番茄小说正文广告**：原插件（`DragonRead_remove_ads.lpx`）只有 34 条域名 `REJECT`，没有 `[Script]` 和 `[Mitm]`，无法改写章节接口的响应；现有请求记录也没有可用的响应样本，所以本插件不猜字段。需要另做响应改写，见下方「下一步」。
- 航旅纵横 `umehome`／`umerp` 的 `native` 接口：`rpid` 判断在真机上遇到 `$request` 不可用的报错，已暂时移除，避免误伤。
- 未覆盖 `opactivity.umetrip.com` 等无法确认是否为广告的主机，避免误伤。
- 不改 `dns-server`、不设 `[General]`、不引入定时任务。

## 安装

1. 先确认原插件「航旅纵横去广告」仍然启用。
2. 在 Loon 插件页添加上方插件的 Raw 地址（发布后）：

```text
https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Plugin/AdBlockSupplement.plugin
```

3. 建议把本插件放在原插件之后。重复的 MITM hostname 会由 Loon 合并。
4. 先在 iOS 上测试，再考虑 macOS、tvOS。

## 已知风险

- 汽水音乐已不再包含。实测其 API 主机的 MITM 握手全部失败；不要再通过加 MITM 主机或 `URL-REGEX` 的方式尝试。
- 如果启用了「红果短剧广告拦截」之类的插件并带有 `DOMAIN-SUFFIX,zijieapi.com,REJECT`，它会在 DNS 阶段先拒掉 `tnc*.zijieapi.com`，使汽水原插件对 TNC 的改写无法生效；本插件无法覆盖这条规则，需要停用那条规则或调整插件顺序。
- 开屏广告可能来自本地缓存。改完规则后请杀掉 App 重开再验证。
- 离线测试只验证规则文本，真实 Loon 的 MITM、HTTP/2、证书校验和 App 行为仍需真机确认。

## 验证方法

- Loon「请求记录」中，`discardrp.umetrip.com`、`sns.umetrip.com` 的请求应出现 `mitm` 标签并命中 `REJECT`／Rewrite；没有命中时先看 MITM 是否失败。
- 打开航旅纵横，确认开屏广告是否消失，同时检查 App 主功能是否正常。
- 检查汽水音乐时确认「抓包」已暂停，请求记录里不应再出现本插件造成的 `api5-hl.qishui.com` `mitm_failed`。

## 下一步

番茄小说正文广告需要先取得响应样本：在 Loon 中为 `api5-normal-lq.fqnovel.com` 等 API 主机开启 MITM（并处理 QUIC 回退），用响应脚本记录 JSON 的字段名，再按实际结构删除广告节点。拿到样本前不建议直接 `DOMAIN-SUFFIX,fqnovel.com,REJECT`，那会连同正文接口一起拦掉。汽水音乐在握手失败问题解决前没有可靠的 MITM 方案，不再尝试。
