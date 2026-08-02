# VelarOS Desktop 架构地图

> 本文件回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。

## 先看结论

重生批次后，代码分成两半：Electron 宿主壳 `apps/desktop/src/**`（批 0b 由旧 `src/` 平移而来）和可独立安装、host 无关的 `packages/**` 簇。九大装配件 + tool-library 的 18 个通用工具实体（2026-07-30 实测）已吸收进 `@velaros-ai/agent`（agent loop、执行三件套、派发、tool-library），主进程 `apps/desktop/src/main/**` 降为宿主装配壳。

> **包位置提醒**（2026-07-29 平台侧七仓并入 Platform 后的实况）：所有 `@velaros-ai/*` 住 **VelarOS-Platform
> 单仓** `../VelarOS-Platform/packages/**`，按单版本火车整体发版；`../VelarOS-Kernel`、`../VelarOS-Capabilities`、
> `../VelarOS-Model`、`../VelarOS-Memory`、`../VelarOS-UI` 一类 sibling 路径**已不在磁盘上**，是死路径。
> 并仓时同步发生**合包 + subpath 分区**改名（`agent-runtime` → `@velaros-ai/agent`；`browser-*` 四包 →
> `@velaros-ai/browser` 的 `./core` `./runtime` `./tools` `./composition`；`conversation-ui` →
> `@velaros-ai/ui/conversation`；`kernel-protocol` → `@velaros-ai/core/kernel/protocol`；全表见
> [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §2）。Workbench 仍是独立 sibling 仓
> `../VelarOS-Workbench`（未并）。本仓只保留 Desktop 宿主与 `packages/ipc`、`packages/arch-guard-velaros`。
>
> **本文路径约定**：裸写的 `packages/<pkg>/...` 除上述两个本仓包外，一律指
> `../VelarOS-Platform/packages/<pkg>/...`。

```text
renderer -> preload -> feature IPC -> feature service/runtime -> packages（kernel/memory/browser）/ main domain -> storage
                                  tools -> ToolRegistry -> tool-library（包）/ package tools / main collection 壳
shared + packages/core 被 main / preload / renderer / packages 共享
```

当前读代码优先抓五条链：

1. 启动装配：`apps/desktop/src/main/index.ts` -> `bootstrap/Bootstrap.ts` -> `bootstrap/Composition.ts`（顶层编排器）-> `bootstrap/composition/<domain>.ts`（每域一文件）。
2. 聊天执行：`apps/desktop/src/main/chat/Ipc.ts` -> `chat/Service.ts` -> `chat/ExecutionCoordinator.ts` -> `packages/agent/src/kernel/execution/**` -> `AgentRunner`。
3. Agent loop：宿主 `apps/desktop/src/main/agent/AgentRunner.ts` 装配宿主上下文，核心 loop 在 `packages/agent/src/agent/**`（含 `agent/runner/AgentRunner.ts`）。
4. 工具执行：`apps/desktop/src/main/tools/ToolRegistry.ts` / `ToolCollections.ts` 聚合工具，generic 工具实体在 `packages/agent/src/tool-library/**`，执行策略在 `packages/agent/src/tools/**`。
5. Project 修改：Project Mod -> `@velaros-ai/project/agent` -> `apps/desktop/src/main/agent/context/ProjectTools.ts` -> `apps/desktop/src/main/workspace/domain/**` -> storage/command；Development Mod 独立提供代码理解。

## 目录入口

| 目录 / 包                                                                                                 | 人类入口                                                                | 职责                                                                                              | 不该承担                                             |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `apps/desktop/src/main/bootstrap/`                                                                        | `Composition.ts` + `composition/<domain>.ts`                            | 主进程对象图、runtime/service/store/provider 装配（拆成每域一装配文件）                           | 业务规则、工具 schema                                |
| `apps/desktop/src/main/chat/`                                                                             | `Service.ts`、`ExecutionCoordinator.ts`、`RunPlan.ts`                   | 聊天 IPC 后的请求级编排                                                                           | 模型 loop 细节                                       |
| `apps/desktop/src/main/execution/`                                                                        | `Runtime.ts`、`domain/KernelExecutionFacade.ts`                         | 宿主侧 execution 装配与 sandbox；执行三件套本体已入包                                             | prompt、工具实现、loop 算法                          |
| `apps/desktop/src/main/agent/`                                                                            | `AgentRunner.ts`、`context/ToolContext.ts`                              | 宿主上下文装配、角色、skills、main 能力桥接                                                       | 通用 loop 算法和模型 adapter                         |
| `apps/desktop/src/main/security/`                                                                         | `RendererIpcAdmission.ts`、`RendererPermissionRequestGateway.ts`        | renderer IPC 权限准入、defaultSession permission request 单一派发入口                             | agent tool 权限策略、browser pending permission 交互 |
| `packages/agent`（Platform） / `@velaros-ai/agent`                                                        | `src/index.ts`                                                          | agent loop、turn、history、execution 三件套、dispatch、team、tool-library、tool execution policy  | Electron / main service                              |
| `packages/core/src/kernel/protocol`（Platform） / `@velaros-ai/core/kernel/protocol`                      | `index.ts`                                                              | transport 无关内核契约：执行信封、租约、会话 entry、schema 快照、握手                             | 实现、Electron、记忆表形状                           |
| `packages/model`（Platform） / `@velaros-ai/model`                                                        | `src/index.ts`                                                          | 模型解析、provider adapter、请求路由与 embedding factory                                          | prompt / tool schema                                 |
| `packages/project`（Platform） / `@velaros-ai/project`                                                    | `src/index.ts`、`src/agent/index.ts`（`/agent` 子入口）                 | Project 文件、变更、执行与 Agent 工具适配的聚合包；六个工具统一使用 `project:*` canonical 名称    | Electron / Desktop 状态、代码理解                    |
| `packages/development`（Platform） / `@velaros-ai/development`                                            | `src/runtime/index.ts`、`src/composition/index.ts`                      | 代码理解与 `development:query-code`；通过 Mod Loader 拼入 Project 空间                            | Project 文件事务、Desktop 状态                       |
| Platform `packages/computer`（`./runtime` `./tools`）/ `packages/{project,development,system,office,cli}` | 各包 `src/index.ts` / `composition`                                     | 可组合的 Project、Development、设备、系统与 Office 职责                                           | Agent loop / 产品状态                                |
| `apps/desktop/src/main/tools/`                                                                            | `ToolCollections.ts`、`ToolRegistry.ts`                                 | 工具注册、分类、AI SDK 转换、collection 装配壳                                                    | generic 工具实体（已入包）、长期业务状态             |
| `packages/browser/src/tools`（Platform） / `@velaros-ai/browser/tools`                                    | `Collection.ts`                                                         | browser 工具集合                                                                                  | browser session 实现                                 |
| `packages/browser/src/{runtime,core}`（Platform） / `@velaros-ai/browser/runtime`、`/core`                | `runtime/ElectronBrowserRuntime.ts` / `core/CdpBrowserRuntime.ts`       | 内嵌 WebView / 外部 CDP browser session、脚本构建、artifact 管理（host 无关半壁在 `./core` 分区） | LLM 工具 schema、renderer IPC 权限准入               |
| `packages/memory`（Platform，含 `./knowledge`、`./adapter-kernel` subpath）                               | `src/index.ts`、`src/knowledge/index.ts`、`src/adapter-kernel/index.ts` | 长期记忆、工作区知识与 kernel 接线三个独立产品域（并包后住同一发布包的三个分区）                  | Electron IPC、Desktop main 深路径                    |
| `apps/desktop/src/main/workspace/`                                                                        | `Runtime.ts`、`domain/Service.ts`                                       | workspace root、kernel、文件/git/命令域能力                                                       | agent prompt                                         |
| `apps/desktop/src/main/system/`                                                                           | `Runtime.ts`、`domain/Service.ts`                                       | System 能力宿主装配，以及 Desktop 级 System + Browser 概览聚合                                    | 工具 schema、Project 文件事务                        |
| `apps/desktop/src/renderer/`                                                                              | `pages/ChatPage.tsx`、feature hooks                                     | 产品 UI、stream 状态归并、工具结果展示                                                            | 直接读写 main/domain                                 |

- Memory v2 查询、治理与运行时组合根：`packages/memory/src/memory-tree/v2/**`

## 启动装配

```text
apps/desktop/src/main/index.ts
  -> bootstrap/Bootstrap.ts
  -> bootstrap/Composition.ts（顶层编排器）
  -> bootstrap/composition/<domain>.ts（account/chat/config/memory/tools/... 每域一装配文件）
  -> createWorkspaceRuntime / createSystemRuntime / createMemoryRuntime / createKnowledgeRuntime
  -> createExecutionRuntime
  -> bootstrap/Services.ts
  -> bootstrap/IpcAdapters.ts
```

读启动链时从 `Composition.ts` 往下走，不要从某个 feature service 反推全局对象图。`Composition.ts` 只做顶层编排，具体每簇的装配拆进 `bootstrap/composition/<domain>.ts`（既清架构也做并行防踩踏热区收缩）。

## 聊天执行主路径

```text
renderer
  -> preload chat API
  -> IpcChannel.Chat_Send
  -> apps/desktop/src/main/chat/Ipc.ts
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> resolveChatRunPlan()                                 apps/desktop/src/main/chat/RunPlan.ts
  -> SoloExecutionService                                 packages/agent/src/kernel/execution
  -> ExecutionService.runManagedExecution()               packages/agent/src/kernel/execution
  -> AgentRunner.streamSoloWorker() / AgentRunner.query() via agent:dispatch
```

会话入内核经 `packages/agent/src/kernel/bridge/ChatKernelSessionBridge.ts`；执行三件套（`ExecutionService` / `SoloExecutionService` / `ManagedExecutionRunner` / `ExecutionEventBus`）已从旧 `apps/desktop/src/main/execution/domain` 吸收进 `packages/agent/src/kernel/execution/**`，主进程 `apps/desktop/src/main/execution/` 只剩宿主装配（`Runtime.ts` + `domain/KernelExecutionFacade.ts` + `sandbox`）。

> **取代标注（[kernel-contract.md](./kernel-contract.md) §15，2026-07-29 进程拓扑判决）**：上图是**唯一**执行路径——
> 双执行路合一，`hasCapability('velaros.agent')` 决定「走 kernel 还是 Solo」的分叉保险**已删除**（§15.3）；
> `HostBridge` 与 `importSibling` **已退役**（§15.2 层间铁律：进程内装载后宿主与能力之间不需要桥，
> 留着桥等于留第二条注入路）；mod pack 的发现 / 校验 / 装载 / 启停**已从 Kernel 收归 Agent 主干 Loader**
> （§15.1 原则三，Desktop 侧落点 `apps/desktop/src/main/kernel/AgentModRuntime.ts`）。读本文任何一条链路时，
> 「宿主自建第二条工具注册面 / 第二个上下文装配器 / 第二套会话权威」一律按违规读。

事件回 UI：

```text
AgentRunner / ToolExecutor / SubAgentDispatcher
  -> ExecutionEventBus                                    packages/agent/src/kernel/execution
  -> Chat stream bridge                                   apps/desktop/src/main/chat/StreamBridge.ts
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer chat stream state
```

## 普通 Agent Loop

```text
AgentRunner.streamSoloWorker()                       apps/desktop/src/main/agent（宿主）→ packages/agent/src/agent/runner
  -> RunContext.prepare()
  -> ToolContextBuilder.buildToolContext()
  -> PrimaryAgentProfile.resolve()
  -> SoloStreamLoop.execute()                         packages/agent/src/agent/SoloLoop.ts
  -> SoloRunPlanPreparer / AgentRunPlan control-plane packages/agent/src/agent/control-plane
  -> TurnRunner / StreamTurn / StreamConsumer          packages/agent/src/agent
  -> ToolExecutor.enqueue()                            packages/agent/src/tools
  -> ToolExecutionPolicy.prepareExecution()            packages/agent/src/tools
  -> VelaTool.execute()
  -> history append / reminder / verification
```

`apps/desktop/src/main/agent` 现在主要是宿主装配层：把 Electron/main 的 workspace、system、browser、execution、memory、knowledge 注入给包里的通用 loop；核心 loop 入口是 `packages/agent/src/agent/runner/AgentRunner.ts`。

Solo turn 的工具暴露、ContextOS 预算、prompt reminder、forced-discovery recovery 和 backend-only ledger 由
`packages/agent/src/agent/control-plane/**` 产出 `AgentRunPlan`，再通过
`SoloRunPlanPreparer` 应用到 `SoloStreamLoop`。这条 control-plane 是包内策略层，不直接依赖 Electron/main
service，也不直接渲染 UI。

## 子 Agent 派发

```text
SoloStreamLoop (main agent)
  -> agent:dispatch tool                               packages/agent/src/tool-library/builtin/DispatchAgent.tool.ts
  -> SubAgentDispatcher.dispatch()                     apps/desktop/src/main/agent（宿主）→ packages/agent/src/kernel/dispatch
  -> resolveSubAgentTypeConfig                         packages/agent/src/sub-agent/SubAgentTypeRegistry.ts
  -> model-router / model-selection                    packages/agent/src/team
  -> AgentRunner.query() / QueryLoop                   packages/agent/src/agent
  -> ExecutionEventBus.forWorkerExecution()            worker-thread UI
```

通用子 Agent 派发在 `packages/agent/src/kernel/dispatch/**`，类型路由在 `packages/agent/src/sub-agent/**`，模型选择与写租约在 `packages/agent/src/team/**`；主进程 `apps/desktop/src/main/agent/SubAgentDispatcher.ts` 负责并发上界与宿主上下文。

## 工具系统

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

generic 工具实体位于 `packages/agent/src/tool-library/**`（实体在 `builtin/`；同目录另有 `mcp/` MCP 客户端、`context/` 上下文类型、`network/` fetch 安全辅助）。Project、Development、System、Browser、Game 等工具由各自 Mod manifest 贡献，Desktop 消费同一份原子 surface snapshot，不维护第二份工具实现或白名单。richOutput、widget、通知等产品专属工具仍在宿主 collection。当前工具来源：

| 分类                                | 实体来源                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| builtin / widget / rich output      | `packages/agent/src/tool-library/builtin/**`（包内实体）+ `apps/desktop/src/main/tools/collections/{builtin,richOutput}/**` 与 `collections/Widget.tool.ts`（装配壳 + 宿主专属实体） |
| browser                             | `packages/browser/src/tools/**`                                                                                                                                                      |
| project files / changes / execution | `packages/project/src/agent/**`（实体，经 `@velaros-ai/project/agent`；由 Project Mod 注册）                                                                                         |
| development code                    | `packages/development/src/**`（实体与语言运行时；Desktop 只注入宿主 API）                                                                                                            |
| system                              | `packages/system/src/**`（由 System Mod 注册）                                                                                                                                       |
| computer-control（插件式）          | `packages/computer/src/tools/**`（运行态三重门控）                                                                                                                                   |
| memory / recall                     | `packages/memory/src/**`                                                                                                                                                             |
| knowledge                           | `packages/memory/src/knowledge/**`                                                                                                                                                   |
| office                              | `packages/office/src/**`                                                                                                                                                             |

工具执行策略、orchestrator gate、result effects 在 `packages/agent/src/tools/**`。执行层门面 `apps/desktop/src/main/execution/domain/KernelExecutionFacade.ts`（内核宪章 §3 执行层）复用 `ToolRegistry` / `ToolExecutionPolicy` / `ToolExecutor`，收口「只借手脚」host（web 桥 / 外部 agent，见 `apps/desktop/src/main/external-agent/**`）的单条工具执行路径，形状走 `@velaros-ai/core/kernel/protocol`。

- Tool capability policy directory: `packages/agent/src/tools/capability-registry.ts`

## 仍然偏重的真实模块

这些不是桥接壳，后续要拆也应该按真实能力抽包：

- `apps/desktop/src/main/tools/ToolContextTypes.ts`
- `apps/desktop/src/main/system/domain/Project.ts`
- `apps/desktop/src/main/workspace/domain/Roots.ts`
- `packages/agent/src/kernel/execution/ExecutionService.ts`（已入包，作为治理/执行债的真实重心）
- `apps/desktop/src/main/system/storage/commands/ProcessRunner.ts`
- `apps/desktop/src/main/workspace/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/BackgroundTasks.ts`
- `apps/desktop/src/main/system/storage/process/ProcessIdentity.ts`

## 文档同步触发点

改变启动装配、聊天执行、agent loop、工具集合、workspace 写入、team-agent 或 package 边界时，同步本文档和 `docs/modules/*` 对应文档。
