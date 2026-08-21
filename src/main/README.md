# src/main 目录地图

`src/main` 是 Electron 主进程宿主层，也是各 package 与官方 Mod 的装配层。它只拥有启动、
窗口、通用执行、IPC/权限、安全、存储原语和跨 Mod Host；System、Project、Browser、
Development、Agent Engines、Web Agent Bridge、Scheduled Tasks 的业务实现统一位于
`src/mods/<id>/main`。

## 启动主线

1. `index.ts` 只做入口装载，然后调用 `Bootstrap.start()`。
2. `bootstrap/Bootstrap.ts` 接管 Electron 生命周期：配置路径/日志/调试端口，等待 `app.whenReady()`，注册 IPC，创建窗口。
3. `bootstrap/Composition.ts` 创建 service/runtime/store/provider 对象图。
4. `bootstrap/Services.ts` 负责 `warmup()`、`registerHandlers()`、`dispose()`。
5. 公共 runtime 留在本目录；领域 runtime 由 `src/mods/<id>/main/index.ts` 暴露后在 Composition 注入。

## 聊天与执行流程

1. Renderer 通过 preload 和 feature IPC 进入主进程，例如 `chat/Ipc.ts`。
2. `chat/Service.ts` 接收聊天/中断/输入/确认请求。
3. `chat/ExecutionCoordinator.ts` 组装统一 execution 参数并进入 solo execution service。
4. `execution/domain/ExecutionService.ts` 管理 execution 生命周期、abort/input/confirmation。
5. Solo 模式走 `execution/Solo.ts`，再进入 `agent/AgentRunner.ts`。
6. 复杂任务由主 Agent 通过 `agent:dispatch` 进入 `agent/SubAgentDispatcher.ts`，通用子 Agent 路由 helper 来自 `@velaros-ai/agent`（`../VelarOS-Platform/packages/agent/src/team/**`）。
7. LLM 调工具时进入 `@velaros-ai/agent` 的 `tools/Executor.ts`（`../VelarOS-Platform/packages/agent/src/tools/Executor.ts`），由 `tools/ToolRegistry.ts` 查找工具并执行。

## 主要分区

- `agent/`：main 宿主装配、角色、skills、ToolContext bridge。
- `bootstrap/`：主进程启动、依赖组装和生命周期。
- `chat/`：聊天应用 façade、执行协调和 chat IPC。
- `execution/`：execution runtime、solo execution 入口、事件总线和 execution service。
- `host/`：跨 Mod 的工作区会话绑定、命令执行底座和宿主装配端口。
- `../mods/`：所有官方 Mod 的 main/renderer 业务闭包；本目录不得重新建立同名领域目录。
- `memory/`、`knowledge/`：main façade 和 runtime provider 注入；领域实现通过已发布的
  `@velaros-ai/memory` 主包接入；知识与 Kernel 适配分别使用 `/knowledge`、`/adapter-kernel`
  子入口。Desktop 不读取 Platform 包源码，renderer 与 IPC 只读取 `/contracts` 契约入口。
- `model/`：模型配置 IPC/service；跨进程类型来自
  `@velaros-ai/model/contracts`，纯目录查询来自
  `@velaros-ai/model/catalog`；主进程专属 composition、adapter registry 与
  provider-script 宿主来自 `@velaros-ai/model/node`。renderer 禁止导入包根入口和
  Node 专属子路径。
- renderer、`src/shared` 与 renderer IPC 只从
  `@velaros-ai/project/contracts`、`@velaros-ai/browser/core/contracts` 和
  `@velaros-ai/system/contracts` 读取跨进程契约；平台路径规则使用
  `@velaros-ai/system/platform-compatibility`。能力包根入口保留给主进程及 Node 宿主。
- `tools/`：工具注册、分类、本地 builtin/widget/rich-output 工具。
- `storage/`：主进程基础设施，如数据库、路径、HTTP、shell env、迁移。

## 阅读建议

先看 `bootstrap/Composition.ts` 理清对象怎么被创建，再看 `chat/ExecutionCoordinator.ts` 和 `execution/domain/ExecutionService.ts` 理清一次用户请求怎么执行。通用 agent loop、模型 runtime、browser runtime、memory/knowledge、workspace/system/browser/office tools 优先去 `packages/*` 看。
