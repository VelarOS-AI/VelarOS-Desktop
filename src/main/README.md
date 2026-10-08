# Desktop 主进程

`index.ts` 是 Electron ESM 入口；对象图统一在 `bootstrap/assembly/Composition.ts` 接线。源码按抽象层组织，不以业务名建顶层目录：

| 层         | 位置                                          | 放什么                                                           |
| ---------- | --------------------------------------------- | ---------------------------------------------------------------- |
| 启动组装   | `bootstrap/runtime/`                          | 应用启动、窗口与服务生命周期、环境校验                           |
| 能力组装   | `bootstrap/assembly/`                         | `Composition.ts` 编排对象图，其余文件按装配关系组织              |
| IPC 注册   | `bootstrap/ipc.ts`                            | 唯一的 IPC 适配器注册和释放入口                                  |
| 应用协调   | `application/runtime/`、`state/`、`services/` | 执行协调、状态所有者与服务编排                                   |
| 数据与规则 | `domain/types/`、`rules/`                     | 无运行依赖的类型与业务规则                                       |
| 纯工具     | `utils/`                                      | 无状态的应用配置、路径、哈希与网络处理函数                       |
| 环境适配   | `adapters/ipc/`、`hooks/`、`windows/`         | Electron IPC、外部 Hook 与窗口交互                               |
| 基础设施   | `infrastructure/`                             | `storage/`、`native/`、`HttpClient.ts`、`StandardNodeRuntime.ts` |

接口和类型随实际所有者放置。跨领域复用的纯函数集中在 `utils/`；业务规则由 `domain/rules/` 持有。`application/runtime/` 放执行会话与运行边界，`state/` 放状态和持久化所有者，`services/` 放服务流程。

主进程构建与 devFast 均从 `index.ts` 生成 `build/electron/main/index.mjs`，由 Electron 直接加载。preload 因 Electron sandbox 的运行边界构建为 `build/electron/preload/index.js`。

结构由 `scripts/checks/mainRuntimeBoundary.mjs` 检查；IPC 来源、风险等级和请求 schema 由 `scripts/checks/ipcRiskClassification.mjs` 检查。
