# VelarOS Desktop 架构地图

> 本文件回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。

## 先看结论

主进程已经从旧的 `services/domain/infrastructure` 大目录，升级成按能力聚合的目录和可独立安装的 packages：

```text
renderer -> preload -> feature IPC -> feature service/runtime -> packages / main domain -> storage
                                  tools -> ToolRegistry -> package tools / main tools
shared + packages/core 被 main / preload / renderer / packages 共享
```

当前读代码优先抓五条链：

1. 启动装配：`src/main/index.ts` -> `src/main/bootstrap/Bootstrap.ts` -> `Composition.ts`。
2. 聊天执行：`src/main/chat/Ipc.ts` -> `chat/Service.ts` -> `chat/ExecutionCoordinator.ts` -> `execution/*` -> `AgentRunner`。
3. Agent loop：`src/main/agent/AgentRunner.ts` 装配宿主上下文，核心 loop 在 `packages/agent-runtime/src/agent/**`。
4. 工具执行：`src/main/tools/ToolRegistry.ts` / `ToolCollections.ts` 聚合包工具，执行策略在 `packages/agent-runtime/src/tools/**`。
5. Workspace 修改：`src/main/tools/collections/workspace` 的工具 -> `src/main/agent/context/WorkspaceTools.ts` -> `src/main/workspace/domain/**` -> storage/command/git。

## 目录入口

| 目录 / 包                              | 人类入口                                                         | 职责                                                                               | 不该承担                                             |
| -------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `src/main/bootstrap/`                  | `Composition.ts`                                                 | 主进程对象图、runtime/service/store/provider 装配                                  | 业务规则、工具 schema                                |
| `src/main/chat/`                       | `Service.ts`、`ExecutionCoordinator.ts`                          | 聊天 IPC 后的请求级编排                                                            | 模型 loop 细节                                       |
| `src/main/execution/`                  | `Runtime.ts`、`domain/ExecutionService.ts`                       | execution 生命周期、solo/team 服务、事件总线                                       | prompt、工具实现                                     |
| `src/main/agent/`                      | `AgentRunner.ts`、`context/ToolContext.ts`                       | 宿主上下文装配、角色、skills、main 能力桥接                                        | 通用 loop 算法和模型 adapter                         |
| `src/main/security/`                   | `RendererIpcAdmission.ts`、`RendererPermissionRequestGateway.ts` | renderer IPC 权限准入、defaultSession permission request 单一派发入口              | agent tool 权限策略、browser pending permission 交互 |
| `packages/agent-runtime/`              | `src/index.ts`                                                   | agent loop、turn、history、execution helpers、team planning、tool execution policy | Electron / main service                              |
| `packages/model-runtime/`              | `src/index.ts`                                                   | 模型解析、provider adapter、请求路由与 embedding factory                           | prompt / tool schema                                 |
| `src/main/tools/`                      | `ToolCollections.ts`、`ToolRegistry.ts`                          | 工具注册、分类、AI SDK 转换、main 本地工具                                         | 长期业务状态                                         |
| `packages/browser-tools`               | `src/Collection.ts`                                              | browser 工具集合                                                                   | Electron browser session 实现                        |
| `packages/browser-runtime`             | `src/ElectronBrowserRuntime.ts`                                  | 内嵌 WebView / 外部 CDP browser session、脚本构建、artifact 管理                   | LLM 工具 schema、renderer IPC 权限准入               |
| `src/main/tools/collections/workspace` | `src/Collection.ts`                                              | workspace inspect/edit/execute/refactor 工具                                       | workspace root/session 状态                          |
| `packages/memory`                      | `src/runtime/Runtime.ts`                                         | memory/knowledge domain、storage、ingestion、工具集合                              | Electron IPC                                         |
| `src/main/workspace/`                  | `Runtime.ts`、`domain/Service.ts`                                | workspace root、kernel、文件/git/命令域能力                                        | agent prompt                                         |
| `src/main/system/`                     | `Runtime.ts`、`domain/Service.ts`                                | 系统概览、项目发现、Git/Browser/System façade                                      | 工具 schema                                          |
| `src/renderer/`                        | `pages/ChatPage.tsx`、feature hooks                              | 产品 UI、stream 状态归并、工具结果展示                                             | 直接读写 main/domain                                 |

- Memory curation pipeline and merge policy: `packages/memory/src/memory/curation/**`

## 启动装配

```text
src/main/index.ts
  -> bootstrap/Bootstrap.ts
  -> bootstrap/Composition.ts
  -> createWorkspaceRuntime / createSystemRuntime / createMemoryRuntime / createKnowledgeRuntime
  -> createExecutionRuntime
  -> bootstrap/Services.ts
  -> bootstrap/IpcAdapters.ts
```

读启动链时从 `Composition.ts` 往下走，不要从某个 feature service 反推全局对象图。

## 聊天执行主路径

```text
renderer
  -> preload chat API
  -> IpcChannel.Chat_Send
  -> src/main/chat/Ipc.ts
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> resolveChatRunPlan()
  -> SoloExecutionService
  -> ExecutionService.runManagedExecution()
  -> AgentRunner.streamSoloWorker() / AgentRunner.query() via dispatch_agent
```

事件回 UI：

```text
AgentRunner / ToolExecutor / SubAgentDispatcher
  -> ExecutionEventBus
  -> Chat stream bridge
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer chat stream state
```

## 普通 Agent Loop

```text
AgentRunner.streamSoloWorker()
  -> RunContext.prepare()
  -> ToolContextBuilder.buildToolContext()
  -> PrimaryAgentProfile.resolve()
  -> SoloStreamLoop.execute()                         packages/agent-runtime
  -> SoloRunPlanPreparer / AgentRunPlan control-plane packages/agent-runtime
  -> TurnRunner / StreamTurn / StreamConsumer          packages/agent-runtime
  -> ToolExecutor.enqueue()                            packages/agent-runtime
  -> ToolExecutionPolicy.prepareExecution()            packages/agent-runtime
  -> VelaTool.execute()
  -> history append / reminder / verification
```

`src/main/agent` 现在主要是宿主装配层：把 Electron/main 的 workspace、system、browser、execution、memory、knowledge 注入给包里的通用 loop。

Solo turn 的工具暴露、ContextOS 预算、prompt reminder、forced-discovery recovery 和 backend-only ledger 由
`packages/agent-runtime/src/agent/control-plane/**` 产出 `AgentRunPlan`，再通过
`SoloRunPlanPreparer` 应用到 `SoloStreamLoop`。这条 control-plane 是包内策略层，不直接依赖 Electron/main
service，也不直接渲染 UI。

## 子 Agent 派发

```text
SoloStreamLoop (main agent)
  -> dispatch_agent tool
  -> SubAgentDispatcher.dispatch()                     src/main/agent
  -> resolveSubAgentTypeConfig / TeamModelRouter       packages/agent-runtime/src/team
  -> AgentRunner.query() / QueryLoop                   packages/agent-runtime
  -> ExecutionEventBus.forWorkerExecution()            worker-thread UI
```

通用子 Agent 路由、模型选择与写租约在 `packages/agent-runtime/src/team/**`；主进程 `SubAgentDispatcher` 负责并发上界与宿主上下文。

## 工具系统

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

当前工具来源：

| 分类                                    | 来源                                      |
| --------------------------------------- | ----------------------------------------- |
| builtin / widget / rich output          | `src/main/tools/collections/**`           |
| browser                                 | `packages/browser-tools/src/**`           |
| workspace inspect/edit/execute/refactor | `src/main/tools/collections/workspace/**` |
| system-control                          | `packages/system-tools/src/**`            |
| memory / knowledge / recall             | `packages/memory/src/**`                  |
| office                                  | `packages/office-tools/src/**`            |

工具执行策略、orchestrator gate、result effects 在 `packages/agent-runtime/src/tools/**`。

- Tool capability policy directory: `packages/agent-runtime/src/tools/capability-registry.ts`

## 仍然偏重的真实模块

这些不是桥接壳，后续要拆也应该按真实能力抽包：

- `src/main/tools/ToolContextTypes.ts`
- `src/main/system/domain/Project.ts`
- `src/main/workspace/domain/Roots.ts`
- `src/main/execution/domain/ExecutionService.ts`
- `src/main/system/storage/commands/ProcessRunner.ts`
- `src/main/workspace/storage/commands/Runner.ts`
- `src/main/system/storage/commands/Runner.ts`
- `src/main/system/storage/commands/BackgroundTasks.ts`
- `src/main/system/storage/process/ProcessIdentity.ts`

## 文档同步触发点

改变启动装配、聊天执行、agent loop、工具集合、workspace 写入、team-agent 或 package 边界时，同步本文档和 `docs/modules/*` 对应文档。
