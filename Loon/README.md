# Loon

本目录收录 iOS、macOS 和 tvOS 的 Loon 资源。优先支持 iPhone 和 iPad。

## 后台自动签到

[使用说明](Script/SignIn/README.md) · [插件文件](Plugin/SignInAuto.plugin) · [第三方声明](Script/SignIn/NOTICE.md)

当前维护的插件覆盖 B站、IT之家、百度网盘、阿里云盘和拼多多。首次采集登录态时需要 MITM，采集完成后请关闭插件内的采集开关。日常签到无需 MITM。实际效果仍需在各平台客户端验证。

## 目录

| 目录 | 内容 |
| --- | --- |
| [Config](Config/) | 通用与平台配置，包括节点筛选、策略组、代理链和全局 DNS |
| [Rule](Rule/) | 可供独立订阅的分流规则 |
| [Plugin](Plugin/) | 可安装的插件文件，复写可随插件发布 |
| [Script](Script/) | 按功能分组的 JavaScript、使用说明及许可文件 |

**当前配置文件为空，分流规则目录也仅作预留。请勿用空配置覆盖已有配置。**

[Tests](Tests/) 存放离线测试和脱敏样例。[项目上下文](docs/AI_CONTEXT.md)、[需求](docs/REQUIREMENT.md)和[设计](docs/DESIGN.md)位于 `docs/`。

## 旧订阅迁移

新安装请使用 [Plugin/SignInAuto.plugin](Plugin/SignInAuto.plugin)。旧版 [插件地址](Sign_In/auto/SignInAuto.plugin) 仍提供相同内容。若已订阅旧地址，发布后请先在 Loon 中更新插件，使其使用新脚本地址。若客户端仍引用原路径，请改订新地址，并停用旧实例，避免重复执行。单独订阅旧 JS 的用户需将脚本路径从 `Sign_In/auto/` 改为 `Script/SignIn/`。

`Sign_In/` 仅用于兼容旧链接，同时保留 [Get_Cookie.conf](Sign_In/Get_Cookie.conf)、[Sign_In.conf](Sign_In/Sign_In.conf) 和 [历史帮助](Sign_In/Sign_In_Help.md)。

## 维护与发布

在仓库的 `Loon/` 目录运行 `node --test Tests/*.test.js`。测试使用本地样例，不会访问真实账户。

将 `Plugin/SignInAuto.plugin` 和 `Script/SignIn/` 一起发布。插件中的 Raw 地址指向 `DavisDing/public_file` 的 `main` 分支，区分大小写。提交前请确认变更列表不含本地发布包、私有配置或凭据。

[Loon 官网](https://nsloon.app) · [官方文档](https://nsloon.app/docs/intro)
