# public_file

存放可通过 GitHub Raw 引用的公共分流规则、插件和脚本。

## Loon

- [目录与维护说明](Loon/README.md)
- [DNS 质量检测使用说明](Loon/Script/DNSQuality/README.md) · [插件文件](Loon/Plugin/DNSQuality.plugin)
- [后台自动签到使用说明](Loon/Script/SignIn/README.md) · [插件文件](Loon/Plugin/SignInAuto.plugin)

Loon 配置直接在客户端维护，不通过 GitHub 托管或同步。个人域名、公司内部规则、节点订阅地址、账户凭据和证书私钥仅保存在本机。

在仓库根目录运行离线测试。

```sh
node --test Loon/Tests/*.test.js
```
