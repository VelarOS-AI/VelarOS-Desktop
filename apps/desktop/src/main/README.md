# src/main 目录地图

`src/main` 是 Electron 主进程，也是各 npm-style package 与桌面宿主能力的装配层。阅读时优先从主线入口走，不要从旧的 services/domain 目录模型反推。

## 启动主线

1. `index.ts` 只做入口装载，然后调用 `Bootstrap.start()`。
2. `bootstrap/Bootstrap.ts` 接管 Electron 生命周期：配置路径/日志/调试端口，等待 `app.whenReady()`，注册 IPC，创建窗口。
3. `bootstrap/Composition.ts` 创建 service/runtime/store/provider 对象图。
4. `bootstrap/Services.ts` 负责 `warmup()`、`registerHandlers()`、`dispose()`。
5. Feature runtime 工厂就地放置：`workspace/Runtime.ts`、`system/Runtime.ts`、`memory/Runtime.ts`、`knowledge/Runtime.ts`、`execution/Runtime.ts`。

## 聊天与执行流程

1. Renderer 通过 preload 和 feature IPC 进入主进程，例如 `chat/Ipc.ts`。
2. `chat/Service.ts` 接收聊天/中断/输入/确认请求。
3. `chat/ExecutionCoordinator.ts` 组装统一 execution 参数并进入 solo execution service。
4. `execution/domain/ExecutionService.ts` 管理 execution 生命周期、abort/input/confirmation。
5. Solo 模式走 `execution/Solo.ts`，再进入 `agent/AgentRunner.ts`。
6. 复杂任务由主 Agent 通过 `dispatch_agent` 进入 `agent/SubAgentDispatcher.ts`，通用子 Agent 路由 helper 来自 `@velaros-ai/agent`（`../VelarOS-Platform/packages/agent/src/team/**`）。
7. LLM 调工具时进入 `@velaros-ai/agent` 的 `tools/Executor.ts`（`../VelarOS-Platform/packages/agent/src/tools/Executor.ts`），由 `tools/ToolRegistry.ts` 查找工具并执行。

## 主要分区

- `agent/`：main 宿主装配、角色、skills、ToolContext bridge。
- `bootstrap/`：主进程启动、依赖组装和生命周期。
- `chat/`：聊天应用 façade、执行协调和 chat IPC。
- `execution/`：execution runtime、solo execution 入口、事件总线和 execution service。
- `workspace/`：workspace root/domain/storage 与聊天页轻量项目表面。
- `system/`：系统 domain、system service、system IPC、system storage。`system/storage/commands/ProcessRunner.ts` 是 workspace/system 命令共享的 spawn、输出缓冲、完整日志、超时和后台 pid 解析核心；后台任务由 `system/storage/commands/BackgroundTasks.ts` 持久化，并通过 `system/storage/process/ProcessIdentity.ts` 按 pid + 启动时间校验真实进程。
- `memory/`、`knowledge/`：main façade 和 runtime provider 注入；领域实现通过已发布的
  `@velaros-ai/memory`、`@velaros-ai/knowledge` 与 `@velaros-ai/memory-adapter-kernel`
  包接入，Desktop 不读取 Memory 仓源码。renderer 与 IPC 只读取两个包的 `/contracts`
  子入口。
- `model/`：模型配置 IPC/service；跨进程类型来自
  `@velaros-ai/model-runtime/contracts`，纯目录查询来自
  `@velaros-ai/model-runtime/catalog`；主进程专属 composition、adapter registry 与
  provider-script 宿主来自 `@velaros-ai/model-runtime/node`。renderer 禁止导入包根入口和
  Node 专属子路径。
- renderer、`src/shared` 与 renderer IPC 只从
  `@velaros-ai/workspace/contracts`、`@velaros-ai/browser-core/contracts` 和
  `@velaros-ai/system-tools/contracts` 读取跨进程契约；平台路径规则使用
  `@velaros-ai/system-tools/platform-compatibility`。能力包根入口保留给主进程及 Node 宿主。
- `tools/`：工具注册、分类、本地 builtin/widget/rich-output 工具。
- `storage/`：主进程基础设施，如数据库、路径、HTTP、shell env、迁移。

## 阅读建议

先看 `bootstrap/Composition.ts` 理清对象怎么被创建，再看 `chat/ExecutionCoordinator.ts` 和 `execution/domain/ExecutionService.ts` 理清一次用户请求怎么执行。通用 agent loop、模型 runtime、browser runtime、memory/knowledge、workspace/system/browser/office tools 优先去 `packages/*` 看。
