# 贡献指南

欢迎提交可复现的问题、文档修正和代码改进。较大的行为或接口变更先通过 Issue 描述问题、预期结果与影响范围。

## 开始开发

先阅读 [架构](./docs/architecture.md)、[开发指南](./docs/development.md) 和 [代码规范](./docs/code-standard.md)。使用 Bun 管理依赖；固定版本与安装步骤见开发指南。Platform 和 UI 是独立仓库，只通过包入口导入；需要修改它们的接口时先与维护者协调。

## 问题反馈

请提供应用版本、操作系统与架构、复现步骤、预期和实际行为。尽量使用最小示例；截图、日志和示例文件须先移除 API Key、访问令牌、账号、个人路径及不准备公开的对话和文件内容。安全问题使用 [安全报告流程](./SECURITY.md)。

## 提交 Pull Request

1. 从当前主分支建立独立分支，保持一次 PR 聚焦一个问题。
2. 修改行为时增加或更新对应回归测试，测试只放在 `tests/`，路径镜像被测代码。文档修正不需要增加无关测试。
3. 运行相关测试、`bun run format` 和 `bun run check`。完整测试只使用 `bun run test`；类型检查只使用 `bun run typecheck`，保留分区顺序与资源限制。
4. 验证真实运行使用隔离数据根和 `bun run scripts:run dev:smoke` 或 [无界面驱动](./docs/headless-driving.md)，不要使用真实账号做自动化测试。
5. 核对差异与暂存文件，只提交本次改动，不提交 `.env`、账号数据、私钥、日志、安装包或临时目录。
6. PR 说明问题、变更后的行为、验证结果与已知限制。提交标题使用 `type(scope): subject`，例如 `docs(readme): clarify setup requirements`。

提交前还应按 [开源检查](./docs/open-source.md) 运行凭据扫描。新增扫描例外必须说明依据，并限于具体的非敏感值或字段，不能整目录排除源码或测试。

贡献遵循对应目录已有的许可证，默认是仓库的 [Apache-2.0 许可证](./LICENSE)，`packages/arch-guard-velaros` 保留其 MIT 许可证。引入第三方代码、字体、图标或其他资源时，保留原有许可证及归属信息。
