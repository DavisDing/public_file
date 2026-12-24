# public_file

存放可通过 GitHub Raw 引用的公开配置、规则和脚本。

## Loon

- [目录与维护说明](Loon/README.md)
- [后台自动签到使用说明](Loon/Script/SignIn/README.md) · [插件文件](Loon/Plugin/SignInAuto.plugin)

`Loon/Config/` 下的文件均为空白占位，请保留客户端正在使用的配置。真实订阅、账户凭据和证书私钥请保存在本机。

在仓库根目录运行离线测试。

```sh
node --test Loon/Tests/*.test.js
```
