# VelarOS Desktop 架构地图

> 本文件回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。

## 先看结论

重生批次后，代码分成两半：Electron 宿主壳 `apps/desktop/src/**`（批 0b 由旧 `src/` 平移而来）和可独立安装、host 无关的 `packages/**` 簇。九大装配件 + 32 个 generic 工具实体已吸收进 `@velaros/agent-runtime`（agent loop、执行三件套、派发、tool-library），主进程 `apps/desktop/src/main/**` 降为宿主装配壳。

> **包位置提醒**：拆仓单源硬切后，本文下方仍以 `packages/agent-runtime/**`、`packages/kernel-protocol/**`、`packages/model-runtime/**`、`packages/core/**`、`packages/workspace/**`、`packages/system-tools/**`、`packages/office-tools/**`、`packages/computer-tools/**`、`packages/computer-runtime/**`、`packages/cli/**` 这类相对路径描述 kernel 簇代码——这些包已整体迁出至 sibling 仓 `../velaros-kernel/packages/<pkg>`；`packages/browser-tools/**`、`packages/browser-runtime/**`、`packages/browser-core/**`、`packages/browser-composition/**` 已迁出至 `../velaros-browser/packages/<pkg>`；`packages/ui/**`、`packages/conversation-ui/**` 已迁出至 `../velaros-ui/packages/<pkg>`；Workbench 已迁出至 `../velaros-workbench`。下文路径是这些包内部的相对结构，已不在本仓可达；仍在本仓的是 `packages/memory`、`packages/memory-adapter-kernel`、`packages/ipc`、`packages/arch-guard(-velaros)`。详见 [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)。

```text
renderer -> preload -> feature IPC -> feature service/runtime -> packages（kernel/memory/browser）/ main domain -> storage
                                  tools -> ToolRegistry -> tool-library（包）/ package tools / main collection 壳
shared + packages/core 被 main / preload / renderer / packages 共享
```

当前读代码优先抓五条链：

1. 启动装配：`apps/desktop/src/main/index.ts` -> `bootstrap/Bootstrap.ts` -> `bootstrap/Composition.ts`（270 行编排器）-> `bootstrap/composition/<domain>.ts`（每域一文件）。
2. 聊天执行：`apps/desktop/src/main/chat/Ipc.ts` -> `chat/Service.ts` -> `chat/ExecutionCoordinator.ts` -> `packages/agent-runtime/src/kernel/execution/**` -> `AgentRunner`。
3. Agent loop：宿主 `apps/desktop/src/main/agent/AgentRunner.ts` 装配宿主上下文，核心 loop 在 `packages/agent-runtime/src/agent/**`（含 `agent/runner/AgentRunner.ts`）。
4. 工具执行：`apps/desktop/src/main/tools/ToolRegistry.ts` / `ToolCollections.ts` 聚合工具，generic 工具实体在 `packages/agent-runtime/src/tool-library/**`，执行策略在 `packages/agent-runtime/src/tools/**`。
5. Workspace 修改：`apps/desktop/src/main/tools/collections/workspace` 的装配壳 -> 实体 `packages/agent-runtime/src/tool-library/workspace/**` -> `apps/desktop/src/main/agent/context/WorkspaceTools.ts` -> `apps/desktop/src/main/workspace/domain/**` -> storage/command/git。

## 目录入口

| 目录 / 包                                                          | 人类入口                                                         | 职责                                                                                             | 不该承担                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `apps/desktop/src/main/bootstrap/`                                 | `Composition.ts` + `composition/<domain>.ts`                     | 主进程对象图、runtime/service/store/provider 装配（拆成每域一装配文件）                          | 业务规则、工具 schema                                |
| `apps/desktop/src/main/chat/`                                      | `Service.ts`、`ExecutionCoordinator.ts`、`RunPlan.ts`            | 聊天 IPC 后的请求级编排                                                                          | 模型 loop 细节                                       |
| `apps/desktop/src/main/execution/`                                 | `Runtime.ts`、`domain/KernelExecutionFacade.ts`                  | 宿主侧 execution 装配与 sandbox；执行三件套本体已入包                                            | prompt、工具实现、loop 算法                          |
| `apps/desktop/src/main/agent/`                                     | `AgentRunner.ts`、`context/ToolContext.ts`                       | 宿主上下文装配、角色、skills、main 能力桥接                                                      | 通用 loop 算法和模型 adapter                         |
| `apps/desktop/src/main/security/`                                  | `RendererIpcAdmission.ts`、`RendererPermissionRequestGateway.ts` | renderer IPC 权限准入、defaultSession permission request 单一派发入口                            | agent tool 权限策略、browser pending permission 交互 |
| `packages/agent-runtime/`（kernel 仓）                             | `src/index.ts`                                                   | agent loop、turn、history、execution 三件套、dispatch、team、tool-library、tool execution policy | Electron / main service                              |
| `packages/kernel-protocol/`（kernel 仓）                           | `src/index.ts`                                                   | transport 无关内核契约：执行信封、租约、会话 entry、schema 快照、握手                            | 实现、Electron、记忆表形状                           |
| `packages/model-runtime/`（kernel 仓）                             | `src/index.ts`                                                   | 模型解析、provider adapter、请求路由与 embedding factory                                         | prompt / tool schema                                 |
| `apps/desktop/src/main/tools/`                                     | `ToolCollections.ts`、`ToolRegistry.ts`                          | 工具注册、分类、AI SDK 转换、collection 装配壳                                                   | generic 工具实体（已入包）、长期业务状态             |
| `packages/browser-tools`（browser 仓）                             | `src/Collection.ts`                                              | browser 工具集合                                                                                 | browser session 实现                                 |
| `packages/browser-runtime` / `packages/browser-core`（browser 仓） | `src/ElectronBrowserRuntime.ts` / `src/CdpBrowserRuntime.ts`     | 内嵌 WebView / 外部 CDP browser session、脚本构建、artifact 管理（host 无关半壁在 browser-core） | LLM 工具 schema、renderer IPC 权限准入               |
| `packages/agent-runtime/src/tool-library/workspace`（kernel 仓）   | `Collection` 导出                                                | workspace inspect/edit/execute/refactor 工具实体                                                 | workspace root/session 状态                          |
| `packages/memory` / `packages/memory-adapter-kernel`               | `src/index.ts`                                                   | memory/knowledge domain、storage、ingestion、工具集合；adapter 提供 kernel 接线                  | Electron IPC                                         |
| `apps/desktop/src/main/workspace/`                                 | `Runtime.ts`、`domain/Service.ts`                                | workspace root、kernel、文件/git/命令域能力                                                      | agent prompt                                         |
| `apps/desktop/src/main/system/`                                    | `Runtime.ts`、`domain/Service.ts`                                | 系统概览、项目发现、Git/Browser/System façade                                                    | 工具 schema                                          |
| `apps/desktop/src/renderer/`                                       | `pages/ChatPage.tsx`、feature hooks                              | 产品 UI、stream 状态归并、工具结果展示                                                           | 直接读写 main/domain                                 |

- Memory curation pipeline and merge policy: `packages/memory/src/memory/curation/**`

## 启动装配

```text
apps/desktop/src/main/index.ts
  -> bootstrap/Bootstrap.ts
  -> bootstrap/Composition.ts（270 行编排器）
  -> bootstrap/composition/<domain>.ts（account/chat/config/memory/tools/... 每域一装配文件）
  -> createWorkspaceRuntime / createSystemRuntime / createMemoryRuntime / createKnowledgeRuntime
  -> createExecutionRuntime
  -> bootstrap/Services.ts
  -> bootstrap/IpcAdapters.ts
```

读启动链时从 `Composition.ts` 往下走，不要从某个 feature service 反推全局对象图。`Composition.ts` 只做 270 行编排，具体每簇的装配拆进 `bootstrap/composition/<domain>.ts`（既清架构也做并行防踩踏热区收缩）。

## 聊天执行主路径

```text
renderer
  -> preload chat API
  -> IpcChannel.Chat_Send
  -> apps/desktop/src/main/chat/Ipc.ts
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> resolveChatRunPlan()                                 apps/desktop/src/main/chat/RunPlan.ts
  -> SoloExecutionService                                 packages/agent-runtime/src/kernel/execution
  -> ExecutionService.runManagedExecution()               packages/agent-runtime/src/kernel/execution
  -> AgentRunner.streamSoloWorker() / AgentRunner.query() via dispatch_agent
```

会话入内核经 `packages/agent-runtime/src/kernel/bridge/ChatKernelSessionBridge.ts`；执行三件套（`ExecutionService` / `SoloExecutionService` / `ManagedExecutionRunner` / `ExecutionEventBus`）已从旧 `apps/desktop/src/main/execution/domain` 吸收进 `packages/agent-runtime/src/kernel/execution/**`，主进程 `apps/desktop/src/main/execution/` 只剩宿主装配（`Runtime.ts` + `domain/KernelExecutionFacade.ts` + `sandbox`）。

事件回 UI：

```text
AgentRunner / ToolExecutor / SubAgentDispatcher
  -> ExecutionEventBus                                    packages/agent-runtime/src/kernel/execution
  -> Chat stream bridge                                   apps/desktop/src/main/chat/StreamBridge.ts
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer chat stream state
```

## 普通 Agent Loop

```text
AgentRunner.streamSoloWorker()                       apps/desktop/src/main/agent（宿主）→ packages/agent-runtime/src/agent/runner
  -> RunContext.prepare()
  -> ToolContextBuilder.buildToolContext()
  -> PrimaryAgentProfile.resolve()
  -> SoloStreamLoop.execute()                         packages/agent-runtime/src/agent/SoloLoop.ts
  -> SoloRunPlanPreparer / AgentRunPlan control-plane packages/agent-runtime/src/agent/control-plane
  -> TurnRunner / StreamTurn / StreamConsumer          packages/agent-runtime/src/agent
  -> ToolExecutor.enqueue()                            packages/agent-runtime/src/tools
  -> ToolExecutionPolicy.prepareExecution()            packages/agent-runtime/src/tools
  -> VelaTool.execute()
  -> history append / reminder / verification
```

`apps/desktop/src/main/agent` 现在主要是宿主装配层：把 Electron/main 的 workspace、system、browser、execution、memory、knowledge 注入给包里的通用 loop；核心 loop 入口是 `packages/agent-runtime/src/agent/runner/AgentRunner.ts`。

Solo turn 的工具暴露、ContextOS 预算、prompt reminder、forced-discovery recovery 和 backend-only ledger 由
`packages/agent-runtime/src/agent/control-plane/**` 产出 `AgentRunPlan`，再通过
`SoloRunPlanPreparer` 应用到 `SoloStreamLoop`。这条 control-plane 是包内策略层，不直接依赖 Electron/main
service，也不直接渲染 UI。

## 子 Agent 派发

```text
SoloStreamLoop (main agent)
  -> dispatch_agent tool                               packages/agent-runtime/src/tool-library/builtin/DispatchAgent.tool.ts
  -> SubAgentDispatcher.dispatch()                     apps/desktop/src/main/agent（宿主）→ packages/agent-runtime/src/kernel/dispatch
  -> resolveSubAgentTypeConfig                         packages/agent-runtime/src/sub-agent/SubAgentTypeRegistry.ts
  -> model-router / model-selection                    packages/agent-runtime/src/team
  -> AgentRunner.query() / QueryLoop                   packages/agent-runtime/src/agent
  -> ExecutionEventBus.forWorkerExecution()            worker-thread UI
```

通用子 Agent 派发在 `packages/agent-runtime/src/kernel/dispatch/**`，类型路由在 `packages/agent-runtime/src/sub-agent/**`，模型选择与写租约在 `packages/agent-runtime/src/team/**`；主进程 `apps/desktop/src/main/agent/SubAgentDispatcher.ts` 负责并发上界与宿主上下文。

## 工具系统

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

32 个 generic 工具实体（builtin/workspace/context/network/richOutput）已入包 `packages/agent-runtime/src/tool-library/**`；主进程 `apps/desktop/src/main/tools/collections/**` 降为装配壳，从 `@velaros/agent-runtime` 引入实体、按类别重组，宿主专属工具（CLI connectors、pet butler、code-intelligence 等）仍留 collection 壳。当前工具来源：

| 分类                                    | 实体来源                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| builtin / widget / rich output          | `packages/agent-runtime/src/tool-library/{builtin,richOutput}/**` + `apps/desktop/src/main/tools/collections/**`（装配壳 + 宿主专属工具）        |
| browser                                 | `packages/browser-tools/src/**`                                                                                                                  |
| workspace inspect/edit/execute/refactor | `packages/agent-runtime/src/tool-library/workspace/**`（实体）+ `apps/desktop/src/main/tools/collections/workspace/**`（壳 + code-intelligence） |
| system-control                          | `packages/system-tools/src/**`                                                                                                                   |
| computer-control（插件式）              | `packages/computer-tools/src/**`（运行态三重门控）                                                                                               |
| memory / knowledge / recall             | `packages/memory/src/**`                                                                                                                         |
| office                                  | `packages/office-tools/src/**`                                                                                                                   |

工具执行策略、orchestrator gate、result effects 在 `packages/agent-runtime/src/tools/**`。执行层门面 `apps/desktop/src/main/execution/domain/KernelExecutionFacade.ts`（内核宪章 §3 执行层）复用 `ToolRegistry` / `ToolExecutionPolicy` / `ToolExecutor`，收口「只借手脚」host（web 桥 / 外部 agent，见 `apps/desktop/src/main/external-agent/**`）的单条工具执行路径，形状走 `@velaros/kernel-protocol`。

- Tool capability policy directory: `packages/agent-runtime/src/tools/capability-registry.ts`

## 仍然偏重的真实模块

这些不是桥接壳，后续要拆也应该按真实能力抽包：

- `apps/desktop/src/main/tools/ToolContextTypes.ts`
- `apps/desktop/src/main/system/domain/Project.ts`
- `apps/desktop/src/main/workspace/domain/Roots.ts`
- `packages/agent-runtime/src/kernel/execution/ExecutionService.ts`（已入包，作为治理/执行债的真实重心）
- `apps/desktop/src/main/system/storage/commands/ProcessRunner.ts`
- `apps/desktop/src/main/workspace/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/BackgroundTasks.ts`
- `apps/desktop/src/main/system/storage/process/ProcessIdentity.ts`

## 文档同步触发点

改变启动装配、聊天执行、agent loop、工具集合、workspace 写入、team-agent 或 package 边界时，同步本文档和 `docs/modules/*` 对应文档。
