# Loon

本目录收录 iOS、macOS 和 tvOS 的 Loon 资源。优先支持 iPhone 和 iPad。

## DNS 质量检测

[使用说明](Script/DNSQuality/README.md) · [插件文件](Plugin/DNSQuality.plugin)

网络变化后测一轮或两轮，也可手动执行。测完即停，结果保存在本机，支持手动复制含 Wi-Fi 名称的分析摘要。不会自动修改 DNS。发布时一并发布 `Script/DNSQuality/dns-quality.js`。

## 去广告补充规则

[使用说明](Script/AdBlockSupplement/README.md) · [插件文件](Plugin/AdBlockSupplement.plugin)

独立补充原去广告插件没有覆盖的新域名，当前保留航旅纵横 `https` 的 native 接口与 `sns.umetrip.com` 开屏。汽水音乐的 MITM 改写因真机握手失败已移除。原插件需保持启用；番茄小说正文广告需要响应改写，暂未包含。插件名不绑定 App，后续可继续补充其他 App。

## 后台自动签到

[使用说明](Script/SignIn/README.md) · [插件文件](Plugin/SignInAuto.plugin) · [第三方声明](Script/SignIn/NOTICE.md)

当前维护的插件覆盖 B站、IT之家、百度网盘、阿里云盘和拼多多。首次采集登录态时需要 MITM，采集完成后请关闭插件内的采集开关。日常签到无需 MITM。实际效果仍需在各平台客户端验证。

## Epic 喜加一助手

[使用说明](Script/EpicFreebies/README.md) · [插件文件](Plugin/EpicFreebies.plugin) · [第三方声明](Script/EpicFreebies/NOTICE.md)

首次采集 Epic 登录态时需要 MITM，保存成功后关闭「采集 Epic 登录态」开关。每日 08:20、20:20 检查免费列表，并用 Epic Launcher OAuth 会话领取活动期内的 0 元优惠；仅兑换码或需要网页确认的条目会提示手动领取。真实账号领取与 iOS 真机效果尚未验收。

## 目录

| 目录 | 内容 |
| --- | --- |
| [Rule](Rule/) | 按业务分类的公共分流规则，目前仅预留目录 |
| [Plugin](Plugin/) | 可安装的插件文件，复写可随插件发布 |
| [Script](Script/) | 按功能分组的 JavaScript、使用说明及许可文件 |

[Tests](Tests/) 存放离线测试和脱敏样例。[项目上下文](docs/AI_CONTEXT.md)、[需求](docs/REQUIREMENT.md)和[设计](docs/DESIGN.md)位于 `docs/`。

## 客户端配置

直接在 Loon 中维护节点订阅、节点筛选、策略组、代理链、DNS 和其他全局设置。仓库不提供整份托管配置。

公共规则发布后，在 Loon 中按需订阅对应的规则文件并选择策略组。后续更新该订阅即可获取规则变更。个人域名、NAS 地址和公司内部域名或 IP 直接写入客户端本地规则，不提交到公共规则文件。

## 旧订阅迁移

如果仍在使用 `Sign_In/auto/` 下的旧入口，请改订 [Plugin/SignInAuto.plugin](Plugin/SignInAuto.plugin)，并停用旧实例，避免重复执行。单独引用旧 JS 的用户请改用 [Script/SignIn/](Script/SignIn/) 下的脚本。

## 维护与发布

在仓库的 `Loon/` 目录运行 `node --test Tests/*.test.js`。测试使用本地样例，不会访问真实账户。

将 `Plugin/SignInAuto.plugin` 和 `Script/SignIn/` 一起发布；将 `Plugin/EpicFreebies.plugin` 和 `Script/EpicFreebies/` 一起发布。插件中的 Raw 地址指向 `DavisDing/public_file` 的 `main` 分支，区分大小写。提交前请确认变更列表不含本地发布包、私有配置或凭据。

[Loon 官网](https://nsloon.app) · [官方文档](https://nsloon.app/docs/intro)
