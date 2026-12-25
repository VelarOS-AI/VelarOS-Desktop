# VelarOS

VelarOS 是一个桌面 Agent 应用。你可以在会话中处理本地文件、编写代码和运行项目命令。启用相应的 Feature 后，还可以操作浏览器、生成办公文档、创建人员和安排定时任务。

**Lite** 内置聊天、项目、Node/npm 与功能中心，按需安装或启用其他能力。**Pro** 在同一应用中预置官方功能包，可离线准备 Office、浏览器和电脑操作。两个版本都优先复用本机 Python、rg、gh、lark-cli 和 gws，缺失时再按需安装。两种首装共用更新和用户数据。功能清单、导入导出与开发接口见 [Feature 指南](./docs/features.md)。

Desktop 负责界面、会话与本地存储、账号和模型配置；Agent 执行由 [VelarOS Platform](https://github.com/VelarOS-AI/VelarOS-Platform) 提供，界面组件由 [VelarOS UI](https://github.com/VelarOS-AI/VelarOS-UI) 提供。

## 使用与边界

- 官方安装包见 [VelarOS Releases](https://github.com/VelarOS-AI/VelarOS-Releases/releases)。当前发布目标为 Windows x64、macOS Apple Silicon 和 Linux x64。
- People 的人员管理与工作会话执行需要登录 VelarOS Cloud 账户；配置自有模型凭据不替代产品账号准入。
- 支持模型供应商配置、项目文件与 Git 状态、人员长期记忆、浏览器和 Feature 能力。记忆设置显式选择本地无向量库或 Mem0 Cloud，故障时跳过，不自动切换或混用。模型与第三方服务可能产生供应商费用。
- 源码不包含 VelarOS Cloud 服务端、官方发布凭据或模型 API Key。官方账号、更新和插件服务具有各自的服务端配置，源码构建不代表可离线使用全部功能。
- Agent 的 Node 程序及其子进程使用本机权限。运行不可信任务、Skill 或项目之前，请确认工作目录与授权范围；开发验证使用独立数据目录。
- 会话和设置保存在本机；发送给模型的内容会交由所配置的供应商处理。产品改进数据的同意机制与字段范围见 [产品使用指标](./docs/product-analytics.md)。

技术栈：Electron + electron-vite、React 19 + TypeScript、Tailwind CSS 4 + CSS Modules、zustand、zod、better-sqlite3。包管理只用 Bun。

## 从源码运行

准备 Git、Node 24.22.0、Bun 1.4.3 和 GitHub CLI（`gh`）。依赖版本以 [package.json](./package.json)、[锁文件](./bun.lock) 与 [依赖快照清单](./resources/runtime-snapshot.json) 为准。

Platform 与 UI 的固定 Release 归档公开下载，快照恢复核对实际版本与校验值。不要把访问令牌写入 `.npmrc`、源码或提交记录。

```bash
git clone https://github.com/VelarOS-AI/VelarOS-Desktop.git
cd VelarOS-Desktop
node scripts/publishing/platformSnapshot.mjs
bun install --frozen-lockfile
bun run dev
```

模型可以在应用设置中配置；环境变量名称见 [.env.example](./.env.example)，实际值只保存在本机。开发版数据在 `.velaros/data`，账号存储默认可能与同机其他实例共享；隔离启动、联调、测试与常见安装问题见 [开发指南](./docs/development.md)。

## 在磁盘上编辑模型连接

在「设置 → 模型」点击厂商选择框旁的文件夹图标，可在文件管理器中定位 `config/settings.json`。源码开发版默认放在 `.velaros/data/config/settings.json`。软件启动时读取该文件，运行期间保存有效的 JSON 后，设置页和后续模型请求也会采用新值。

在 `system.providerRuntimeConfigs` 中修改对应连接，或复制一项新增连接。`provider` 是稳定标识，同一协议下的新连接可以用 `openai-compatible-gateway:team`、`openai-responses:team` 或 `anthropic-messages:team`。`displayName` 是界面名称，`baseURL`、`apiKey` 和 `defaultModel` 分别是接口地址、密钥和默认模型。要切换当前对话默认选择，同时修改 `chat.provider` 和 `chat.model`。文件中填写的 API 密钥是明文，分享配置前请移除。

## 目录

```
src/main/      主进程（按抽象层分目录）
src/preload/   类型化 IPC 的 contextBridge
src/renderer/  渲染进程（React）
src/shared/    主进程与渲染进程共用的代码
packages/      @velaros/ipc（IPC 契约）、arch-guard-velaros（规则插件）
tests/         回归测试，镜像被测路径
scripts/       构建、检查、开发、发布与 velar-hooks CLI
docs/          文档
```

## 文档

- [docs/architecture.md](./docs/architecture.md)：架构与主线
- [docs/development.md](./docs/development.md)：开发、测试、门禁与验证
- [docs/code-standard.md](./docs/code-standard.md)：代码规范
- [docs/release.md](./docs/release.md)：打包与发布
- 其余专题见 [docs/readme.md](./docs/readme.md)

## 贡献与安全

提交问题或 PR 前请阅读 [贡献指南](./CONTRIBUTING.md)。普通问题通过 [Issues](https://github.com/VelarOS-AI/VelarOS-Desktop/issues) 反馈；漏洞和凭据泄露按 [安全政策](./SECURITY.md) 私下报告，不要在公开 Issue 中粘贴日志、密钥或账号数据。

## 许可证

本仓库按 [Apache License 2.0](./LICENSE) 分发；另有声明的目录保留原许可证，例如 [arch-guard-velaros 的 MIT 许可证](./packages/arch-guard-velaros/LICENSE)。依赖、第三方资源及独立仓库以各自许可证为准；官方服务与签名身份不随源码授予。
