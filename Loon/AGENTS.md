# Loon 项目协作

- **平台优先级：iOS（iPhone/iPad）> macOS > tvOS，iOS 是首要目标。** 编写或修改插件、脚本时，先保证 iOS 端 Loon 的语法、API、交互、通知和权限可用，再适配 macOS，最后 tvOS。遇到功能取舍或兼容性冲突时按此顺序处理，不得为了 macOS 或 tvOS 牺牲 iOS 主路径；iOS 不支持的能力不纳入主方案，或在文档中明确标注为不可用。
- 开始任务前阅读 [项目上下文](docs/AI_CONTEXT.md)、[需求](docs/REQUIREMENT.md)、[设计](docs/DESIGN.md) 及相关配置。
- 保留已有未提交改动。配置示例、测试样例和日志应脱敏，不写入真实订阅、账户凭据或证书私钥。
- 验证按 iOS → macOS → tvOS 的顺序进行并分别记录静态检查与客户端验证结果；未执行的验证标明原因。
