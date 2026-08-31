# VelarOS Desktop 架构地图

> 本文件回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。

## 先看结论

代码分成三层：Electron 宿主壳（主进程 `src/main/**` + renderer 壳 `src/renderer/src/**`）、
Desktop 官方 Mod `src/mods/<id>/**`，以及可独立安装、host 无关的平台包。Agent loop、执行、派发与
tool-library 归 `@velaros-ai/agent`；`src/main` / `src/renderer/src` 只承担宿主装配与公共产品壳，
System、Project、Browser、Memory、Web Search、Office、Computer Use、
Flagged Tasks、CLI Connectors 等
官方业务实现从各自 Mod 的注册入口接入。Kernel/Agent loop、chat/execution、
security/storage、资源插件安装器、Mod Loader 与共享 CLI 进程端口仍是 Host 地基，
不因业务 Mod 拆分而分叉出第二条执行主链。

当前发行语义：Browser 是正式产品携带但不在 Mods 页面展示的隐藏内置 Mod；Scheduled Tasks 是
官方可安装 Mod，正式发行默认不携带。Shell 与 Host 必须能在 Scheduled Tasks contribution 为空或
未激活时正常工作，不能通过静态直连把它重新变成隐式内置能力。

官方 Mod 闭集为 `system / project / browser / memory / web-search / office /
computer-use / agent-engines / web-agent-bridge / scheduled-tasks / flagged-tasks /
cli-connectors`。Memory、Web Search、Office 与
Computer Use、Flagged Tasks 与 CLI Connectors 是隐藏的必需标准能力 Mod；Computer Use Mod 组合工具、类别与权限，其
操作系统相关 runtime 则由独立资源插件下载。两者不是两份 Computer Use 产品：
Mod 是 VelarOS 组合与权限身份，资源插件是平台二进制/runtime 交付层。Flagged Tasks
拥有 `task:flag`、问题账本、对应 IPC 与 `flaggedTaskSuggestion` 对话建议卡（不是待办/定时任务）；CLI Connectors 拥有连接器 registry、
工具、设置区与对应 IPC。二者都只接入既有 Host 主链与公共端口，不拥有 Agent、Kernel
或 chat 的生命周期。

> **包位置**：所有 `@velaros-ai/*` 位于 `../VelarOS-Platform/packages/**`，按单版本火车发布。
> Kernel 是单一包，contracts/runtime/client/serve 是子路径；其他领域遵循相同归拢原则。
> Workbench 位于 `../VelarOS-Workbench`；本仓只保留 Desktop 宿主与 `packages/ipc`、
> `packages/arch-guard-velaros`。
>
> **本文路径约定**：裸写的 `packages/<pkg>/...` 除上述两个本仓包外，一律指
> `../VelarOS-Platform/packages/<pkg>/...`。

```text
src/mods/<id>/identity.ts                 -> identityCatalog   -> main/renderer 同构校验（纯 id/version）
src/mods/<id>/renderer/contribution.ts(x) -> renderer registry -> preload -> feature IPC
src/mods/<id>/main/contribution.ts        -> main composition  -> feature runtime -> Platform / host ports
src/mods/<id>/manifest.ts                 -> bundled catalog   -> Agent Mod Loader -> domain contribution registries
src/renderer/src + src/main + preload = Desktop 产品壳；shared contracts 被壳、Mod 与 Platform adapters 共享
```

当前读代码优先抓五条链：

1. 启动装配：`src/main/index.ts` -> `bootstrap/Bootstrap.ts` -> `bootstrap/Composition.ts`（顶层编排器）-> `src/mods/catalog.ts` + 各 Mod `main/index.ts` 导出的 contribution -> `bootstrap/composition/<host-domain>.ts`。
2. 聊天执行：`src/main/chat/Ipc.ts` -> `chat/Service.ts` -> `chat/ExecutionCoordinator.ts` -> `packages/agent/src/kernel/execution/**` -> `AgentRunner`。
3. Agent loop：宿主 `src/main/agent/AgentRunner.ts` 装配宿主上下文，核心 loop 在 `packages/agent/src/agent/**`（含 `agent/runner/AgentRunner.ts`）。
4. 工具执行：`src/main/tools/ToolRegistry.ts` / `ToolCollections.ts` 聚合工具，generic 工具实体在 `packages/agent/src/tool-library/**`，执行策略在 `packages/agent/src/tools/**`。
5. Project 修改与代码理解：Project Mod -> `@velaros-ai/project/agent` -> `src/mods/project/main/context/ProjectTools.ts` -> `src/mods/project/main/{code,domain}/**` -> 内置语言服务 / 可选 CodeGraph / storage / command。

## 目录入口

| 目录 / 包                                                                                                 | 人类入口                                                                | 职责                                                                                              | 不该承担                                             |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `src/main/bootstrap/`                                                                        | `Composition.ts` + `composition/<domain>.ts`                            | 主进程对象图、runtime/service/store/provider 装配（拆成每域一装配文件）                           | 业务规则、工具 schema                                |
| `src/sidecar-host/`                                                                          | `index.ts`、`SidecarComposition.ts`、`transport.ts`                     | headless 组合根：裸 Node 上跑同一套服务层，WebSocket 传输 + 逐通道 zod（分域点亮）                | 第二份服务实现、窗口域、未点亮域的静默兜底           |
| `src/mods/<id>/`                                                                             | `identity.ts`、`manifest.ts`、`main/contribution.ts`、`renderer/contribution.ts(x)` | Desktop 官方 Mod 的纯身份、bundled manifest/bindings、主进程与 renderer 贡献 | Host 基础设施、特殊装载旁路                          |
| `src/mods/memory/`                                                                           | `manifest.ts`、`main/Runtime.ts`、`renderer/contribution.tsx`          | 长期记忆/Knowledge 工具与 Skill 绑定、Desktop adapter、记忆设置贡献                 | Agent loop、通用存储引擎                         |
| `src/mods/web-search/`                                                                       | `manifest.ts`、`main/runtime/**`、`renderer/contribution.tsx`          | `web:search` / `web:read`、联网研究 Skill 与 provider/endpoint/key 设置                    | Host 网络政策、通用密钥基建                      |
| `src/mods/office/`                                                                           | `manifest.ts`、`main/tools/**`、`renderer/code-viewer/**`              | Office 工具、类别、权限与 `codeViewerPreviewRenderers` 贡献                                | 文件查看器基建、静态格式特判                    |
| `src/mods/computer-use/`                                                                     | `manifest.ts`、`main/tools/**`、`main/runtime/**`                      | Computer Use 工具/类别/权限组合和 runtime readiness adapter                              | 资源插件下载、Kernel 权限 Broker                    |
| `src/mods/flagged-tasks/`                                                                    | `manifest.ts`、`main/{runtime,storage,tools}/**`、`renderer/**`        | `task:flag`、问题账本服务、Flagged Task IPC 与 `flaggedTaskSuggestion` 对话建议卡         | Agent/chat 主链、通用数据库基建                      |
| `src/mods/cli-connectors/`                                                                   | `manifest.ts`、`main/{runtime,tools}/**`、`renderer/**`                | CLI connector registry、工具、设置区与连接器 IPC                                          | CLI 进程原语、Agent Engines 生命周期                |
| `src/main/chat/`                                                                             | `Service.ts`、`ExecutionCoordinator.ts`、`RunPlan.ts`                   | 聊天 IPC 后的请求级编排                                                                           | 模型 loop 细节                                       |
| `src/main/execution/`                                                                        | `Runtime.ts`、`sandbox/**`                                               | 宿主侧 execution 装配与 sandbox；执行三件套和工具契约门面本体已入包                               | prompt、工具实现、loop 算法                          |
| `src/main/agent/`                                                                            | `AgentRunner.ts`、`context/ToolContext.ts`                              | 宿主上下文装配、角色、skills、main 能力桥接                                                       | 通用 loop 算法和模型 adapter                         |
| `src/main/security/`                                                                         | `RendererIpcAdmission.ts`、`RendererPermissionRequestGateway.ts`        | renderer IPC 权限准入、defaultSession permission request 单一派发入口                             | agent tool 权限策略、browser pending permission 交互 |
| `src/main/ports/cli/`                                                                        | `index.ts`、`types.ts`、`runner.ts`、`probe.ts`                         | Agent Engines 与 CLI Connectors 共用的 CLI spawn/env/probe 窄端口                         | 具体连接器 registry、工具、设置或安装状态            |
| `packages/agent`（Platform） / `@velaros-ai/agent`                                                        | `src/index.ts`、`src/node/index.ts`                                     | agent loop、turn、history、execution 三件套、dispatch、team、tool-library、tool policy 与 Node Host 工具契约门面 | Electron / 产品 service                  |
| `packages/kernel/src/contracts/protocol`（Platform） / `@velaros-ai/kernel/contracts/protocol`                | `index.ts`                                                              | transport 无关内核契约：执行信封、租约、会话 entry、schema 快照、握手                             | 实现、Electron、记忆表形状                           |
| `packages/model`（Platform） / `@velaros-ai/model`                                                        | `src/index.ts`                                                          | 模型解析、provider adapter、请求路由与 embedding factory                                          | prompt / tool schema                                 |
| `packages/project`（Platform） / `@velaros-ai/project`                                                    | `src/index.ts`、`src/agent/index.ts`（`/agent` 子入口）                 | Project 文件、代码理解、变更、执行与 Agent 工具适配；八个工具统一使用 `project:*` canonical 名称  | Electron / Desktop 状态、具体 CodeGraph 后端         |
| `packages/development`（Platform） / `@velaros-ai/development`                                            | `src/runtime/index.ts`                                                   | `project:query-code` 复用的内置语言服务与可选索引 overlay 路由；不拥有 Mod 或工具身份             | Project manifest、文件事务、Desktop 状态             |
| Platform `packages/computer`（`./runtime` `./tools`）/ `packages/{project,system,office,cli}`             | 各包 `src/index.ts` / `composition`                                     | 可组合的 Project、设备、系统与 Office 职责                                                        | Agent loop / 产品状态                                |
| `src/main/tools/`                                                                            | `ToolCollections.ts`、`ToolRegistry.ts`                                 | 工具注册、分类、AI SDK 转换、collection 装配壳                                                    | generic 工具实体（已入包）、长期业务状态             |
| `packages/browser/src/tools`（Platform） / `@velaros-ai/browser/tools`                                    | `Collection.ts`                                                         | browser 工具集合                                                                                  | browser session 实现                                 |
| `packages/browser/src/{runtime,core}`（Platform） / `@velaros-ai/browser/runtime`、`/core`                | `runtime/ElectronBrowserRuntime.ts` / `core/CdpBrowserRuntime.ts`       | 内嵌 WebView / 外部 CDP browser session、脚本构建、artifact 管理（host 无关半壁在 `./core` 分区） | LLM 工具 schema、renderer IPC 权限准入               |
| `packages/memory`（Platform，含 `./knowledge`、`./adapter-kernel` subpath）                               | `src/index.ts`、`src/knowledge/index.ts`、`src/adapter-kernel/index.ts` | 长期记忆、工作区知识与 kernel 接线三个独立产品域（并包后住同一发布包的三个分区）                  | Electron IPC、Desktop main 深路径                    |
| `src/mods/project/main/`                                                                     | `index.ts`、`domain/Service.ts`、`code/**`                              | Project 的 workspace kernel、文件/git/命令、内置代码理解与可选 CodeGraph overlay                  | 跨 Mod 宿主状态、Host 基础设施                       |
| `src/mods/system/main/`                                                                      | `index.ts`、`Runtime.ts`                                                 | System 的进程、端口、命令、通知与 Desktop host adapter                                             | Project 文件事务、宿主 composition                   |
| `src/renderer/src/`                                                                          | `App.tsx`、页面/壳 registry、通用 hooks                                 | 公共产品壳、stream 状态归并、跨 Mod 页面装配                                                       | System/Project/Browser 等 Mod 私有业务实现            |

- Memory v2 查询、治理与运行时组合根：`packages/memory/src/memory-tree/v2/**`

## 启动装配

```text
src/main/index.ts
  -> bootstrap/Bootstrap.ts
  -> bootstrap/Composition.ts（顶层编排器）
  -> src/mods/identityCatalog.ts（跨进程纯身份闭集）
  -> src/mods/catalog.ts（main/构建侧的 bundled pack + release 工厂目录）
  -> src/mods/<id>/main/index.ts -> main/contribution.ts（主进程注册点；允许空贡献）
  -> bootstrap/composition/<host-domain>.ts（account/chat/config/memory/tools/... 宿主装配）
  -> createExecutionRuntime
  -> bootstrap/Services.ts
  -> bootstrap/IpcAdapters.ts
```

读启动链时从 `Composition.ts` 往下走，不要从某个 feature service 反推全局对象图。`Composition.ts`
只做顶层编排：官方 Mod 的业务 runtime 从各自 `main/index.ts` 导出的 contribution 接入，宿主自身对象簇留在
`bootstrap/composition/<host-domain>.ts`。identity 是同一 Mod 的环境中立身份，manifest、main、
renderer 是它在不同 owner 中的注册点，
不是三份身份或三套生命周期。内置与外部 Mod 走同一 Loader/registry；差异只能来自信任级与当前宿主
可用轴，不能以源码随包为由增加直连旁路。

## 第二个宿主：headless sidecar-host

`src/sidecar-host/` 是同一套服务层的**第二个组合根**，不是第二份实现。Electron 组合根照旧发版；
sidecar 组合根把 `src/main/**` 原样跑在裸 Node 上，供 VelarScript 壳（VelarOS-Desktop-Vel）
以语言 L3 服务进程的形态消费。

```text
src/sidecar-host/index.ts
  -> SidecarEnvironment.ts（VELAROS_DATA_ROOT / VELAR_SERVICE_ENDPOINT / VELAR_SERVICE_TOKEN，零缺省）
  -> storage/core/DataRootLock + DataRootSchemaGuard（与 Bootstrap 同一次序，失败出口换成 stderr + 非零退出）
  -> SidecarComposition.ts（分域点亮：storage/config + chat 只读）
  -> transport.ts（WebSocket：语言 hello/ready 握手 → 产品信封 {id, channel, payload}）
  -> SidecarChannelRouter.ts（通道名 = 既有 IpcChannel 原样，逐通道 zod 校验）
```

两条不许越过的线：

- **Electron 符号不改调用点，只换模块实现**。`build:sidecar` 把 `electron` 与 `electron-store`
  别名到 `src/sidecar-host/adapters/`：前者是默认拒绝的替身（只放行 `app.getVersion` /
  `app.isPackaged`，其余具名报错），后者是与 `conf` 逐字节同形的纯 Node JSON 存储。
  改 `src/main/**` 去适配 headless 就是在改正在发版的产品。
- **分域点亮**。本波次只有 storage/config 与 chat 只读；agent 执行、kernel mods、account 云、
  browser 要的 Electron 替身尚未补齐，未点亮的通道一律具名拒绝，不静默透传。

产物 `bun run build:sidecar` → `build/sidecar-host/main.js`（自包含 ESM，跑在裸 Node 上；
构建脚本机械断言 bundle 内不可达 `electron` / `electron-store` / `better-sqlite3`）。

## 聊天执行主路径

```text
renderer
  -> preload chat API
  -> IpcChannel.Chat_Send
  -> src/main/chat/Ipc.ts
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> resolveChatRunPlan()                                 src/main/chat/RunPlan.ts
  -> SoloExecutionService                                 packages/agent/src/kernel/execution
  -> ExecutionService.runManagedExecution()               packages/agent/src/kernel/execution
  -> AgentRunner.streamSoloWorker() / AgentRunner.query() via agent:dispatch
```

会话入内核经 `packages/agent/src/kernel/bridge/ChatKernelSessionBridge.ts`；执行三件套（`ExecutionService` / `SoloExecutionService` / `ManagedExecutionRunner` / `ExecutionEventBus`）已从旧 `src/main/execution/domain` 吸收进 `packages/agent/src/kernel/execution/**`。工具目录租约与单调用执行门面位于 `@velaros-ai/agent/node`；主进程 `src/main/execution/` 只剩宿主装配（`Runtime.ts` + `sandbox/**`）。

> **取代标注（[kernel-contract.md](./kernel-contract.md) §15，2026-07-29 进程拓扑判决）**：上图是**唯一**执行路径——
> 双执行路合一，`hasCapability('velaros.agent')` 决定「走 kernel 还是 Solo」的分叉保险**已删除**（§15.3）；
> `HostBridge` 与 `importSibling` **已退役**（§15.2 层间铁律：进程内装载后宿主与能力之间不需要桥，
> 留着桥等于留第二条注入路）；mod pack 的发现 / 校验 / 装载 / 启停**已从 Kernel 收归 Agent 主干 Loader**
> （§15.1 原则三，Desktop 侧落点 `src/main/kernel/AgentModRuntime.ts`）。读本文任何一条链路时，
> 「宿主自建第二条工具注册面 / 第二个上下文装配器 / 第二套会话权威」一律按违规读。

事件回 UI：

```text
AgentRunner / ToolExecutor / SubAgentDispatcher
  -> ExecutionEventBus                                    packages/agent/src/kernel/execution
  -> Chat stream bridge                                   src/main/chat/StreamBridge.ts
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer chat stream state
```

## 普通 Agent Loop

```text
AgentRunner.streamSoloWorker()                       src/main/agent（宿主）→ packages/agent/src/agent/runner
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

`src/main/agent` 现在主要是宿主装配层：把 Electron/main 的 workspace、system、browser、execution、memory、knowledge 注入给包里的通用 loop；核心 loop 入口是 `packages/agent/src/agent/runner/AgentRunner.ts`。

Solo turn 的工具暴露、ContextOS 预算、prompt reminder、forced-discovery recovery 和 backend-only ledger 由
`packages/agent/src/agent/control-plane/**` 产出 `AgentRunPlan`，再通过
`SoloRunPlanPreparer` 应用到 `SoloStreamLoop`。这条 control-plane 是包内策略层，不直接依赖 Electron/main
service，也不直接渲染 UI。

## 子 Agent 派发

```text
SoloStreamLoop (main agent)
  -> agent:dispatch tool                               packages/agent/src/tool-library/builtin/DispatchAgent.tool.ts
  -> SubAgentDispatcher.dispatch()                     src/main/agent（宿主）→ packages/agent/src/kernel/dispatch
  -> resolveSubAgentTypeConfig                         packages/agent/src/sub-agent/SubAgentTypeRegistry.ts
  -> model-router / model-selection                    packages/agent/src/team
  -> AgentRunner.query() / QueryLoop                   packages/agent/src/agent
  -> ExecutionEventBus.forWorkerExecution()            worker-thread UI
```

通用子 Agent 派发在 `packages/agent/src/kernel/dispatch/**`，类型路由在 `packages/agent/src/sub-agent/**`，模型选择与写租约在 `packages/agent/src/team/**`；Desktop 在 `src/main/execution/Runtime.ts` 注入宿主上下文并装配派发器。

## 工具系统

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

generic 工具实体位于 `packages/agent/src/tool-library/**`（实体在 `builtin/`；同目录另有 `mcp/` MCP 客户端、`context/` 上下文类型、`network/` fetch 安全辅助）。Project（含代码理解）、System、Browser、Memory、Web Search、Office、Computer Use、Scheduled Tasks、Flagged Tasks 与 CLI Connectors 工具由各自 Mod manifest 声明、由同 Mod `bindings` 提供实体，Desktop 消费同一份原子 surface snapshot，不维护第二份工具实现或白名单。Memory、Web Search 与 Scheduled Tasks 的 Skill 也走同一个 manifest + bindings 注册面。richOutput、widget 等产品专属工具仍在宿主 collection。当前工具来源：

| 分类                                | 实体来源                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| builtin / widget / rich output      | `packages/agent/src/tool-library/builtin/**`（包内实体）+ `src/main/tools/collections/{builtin,richOutput}/**` 与 `collections/Widget.tool.ts`（装配壳 + 宿主专属实体） |
| browser                             | `packages/browser/src/tools/**`                                                                                                                                                      |
| project files / code / changes / execution | `packages/project/src/agent/**`（工具实体与 schema，由 Project Mod 注册）；`packages/development/src/runtime/**` 提供语言服务实现，Desktop 的 `src/mods/project/main/code/**` 注入可选 CodeGraph overlay |
| system                              | `packages/system/src/**`（由 System Mod 注册）                                                                                                                                       |
| computer-control                    | `src/mods/computer-use/main/tools/**` 适配 `packages/computer/src/tools/**`；运行时再受资源插件/系统权限/会话能力门控 |
| memory / recall                     | `src/mods/memory/manifest.ts` + `bindings` 注册 `packages/memory/src/**`                                                                                                    |
| knowledge                           | `packages/memory/src/knowledge/**`                                                                                                                                                   |
| web                                 | `src/mods/web-search/main/tools/**`（`web:search` / `web:read`）                                                                                                             |
| office                              | `src/mods/office/main/tools/**` 适配 `packages/office/src/**`                                                                                                                 |
| scheduling                          | `src/mods/scheduled-tasks/main/tools/**`（正式发行默认不携带）                                                                                                  |
| flagged tasks                       | `src/mods/flagged-tasks/main/tools/**`（`task:flag`；账本与决策闭环由同 Mod runtime/storage/IPC 持有）                                                         |
| CLI connectors                      | `src/mods/cli-connectors/main/tools/**`（`cli.github:run` / `cli.lark:run` / `cli.gmail:run`；声明与 registry 由同 Mod 持有，spawn/probe 复用 Host CLI port） |

工具执行策略、orchestrator gate、result effects 在 `packages/agent/src/tools/**`。Node Host 门面 `@velaros-ai/agent/node` 的 `ToolContractExecutionFacade` 复用 `ToolRegistry` / `ToolExecutionPolicy` / `ToolExecutor`，收口「只借手脚」host（网页 Agent 桥见 `src/mods/web-agent-bridge/main/**`）的单条工具执行路径，形状走 `@velaros-ai/agent/protocol`；Desktop 只提供 ToolContext、可见目录投影与 session scope。

- Tool capability policy directory: `packages/agent/src/tools/capability-registry.ts`

## 仍然偏重的真实模块

这些不是桥接壳，后续要拆也应该按真实能力抽包：

- `src/main/tools/ToolContextTypes.ts`
- `src/main/host/workspaces/WorkspaceBindingService.ts`
- `packages/agent/src/kernel/execution/ExecutionService.ts`（已入包，作为治理/执行债的真实重心）
- `src/main/host/commands/{ProcessRunner,BackgroundTasks}.ts`
- `src/mods/project/main/storage/commands/Runner.ts`
- `src/mods/system/main/storage/commands/Runner.ts`
- `src/mods/system/main/storage/process/ProcessIdentity.ts`

## 文档同步触发点

改变启动装配、聊天执行、agent loop、工具集合、workspace 写入、team-agent 或 package 边界时，同步本文档和 `docs/modules/*` 对应文档。
