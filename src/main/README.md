# Desktop 主进程

`platform/index.ts` 是 Electron ESM 入口。`platform/` 将成为新的 main 根；对象图统一在 `platform/bootstrap/assembly/Composition.ts` 接线，外围能力仍随接入逐步收束。

源码按抽象层组织，不以业务名建立顶层目录：

| 层         | 位置                                                   | 放什么                                                      |
| ---------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| 启动组装   | `platform/bootstrap/runtime/`                          | 应用启动、窗口与服务生命周期、环境校验                      |
| 能力组装   | `platform/bootstrap/assembly/`                         | `Composition.ts` 编排对象图，其余文件按装配关系组织         |
| IPC 注册   | `platform/bootstrap/ipc.ts`                            | 唯一的 IPC 适配器注册和释放入口                             |
| 应用协调   | `platform/application/runtime/`、`state/`、`services/` | 执行协调、状态所有者与服务编排                              |
| 数据与规则 | `platform/domain/types/`、`rules/`                     | 无运行依赖的类型与业务规则                                  |
| 纯工具     | `platform/utils/`                                      | 无状态的应用配置、路径、哈希与网络处理函数                  |
| 环境适配   | `platform/adapters/ipc/`、`hooks/`、`windows/`         | Electron IPC、外部 Hook 与窗口交互                          |
| 基础设施   | `platform/infrastructure/`                             | `storage/`、`network/`、`process/`、`resources/`、`native/` |

接口和类型随实际所有者放置。跨领域复用的纯函数集中在 `utils/`；业务规则由 `domain/rules/` 持有。`application/runtime/` 放执行会话与运行边界，`state/` 放状态和持久化所有者，`services/` 放服务流程。目录按代码性质划分，不再按账号、聊天等业务名建平级目录。

当前 `platform/` 外仍有三组源文件，按真实依赖继续处理：

| 目录 | 当前用途 | 收拢边界 |
| --- | --- | --- |
| `agent/` | Desktop 的 Agent 配置、上下文入口、技能和无人值守执行 | 主聊天所需的宿主适配逐步归入应用层；扩展能力随插件体系设计 |
| `tools/` | 工具注册、内置集合、MCP 与 Mod 工具提供者 | 通用能力优先归 Platform，Desktop 仅保留产品装配和适配 |
| `kernel/` | Mod 能力宿主、权限、市场、命令执行及其存储 | 随 Mod 插件体系单独重构 |

主聊天门面与流桥已归入 `platform/application/` 和 `platform/adapters/ipc/`。

主进程构建与 devFast 均从 `platform/index.ts` 生成 `build/electron/main/index.mjs`，由 Electron 直接加载。preload 因 Electron sandbox 的运行边界构建为 `build/electron/preload/index.js`。

日常类型核验使用 `bun run typecheck`。结构由 `scripts/checks/mainRuntimeBoundary.mjs` 检查；IPC 来源、风险等级和请求 schema 由 `scripts/checks/ipcRiskClassification.mjs` 检查。
