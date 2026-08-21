# 模块文档索引

> 本目录记录当前真实模块边界。Desktop 是多注册点产品壳：`src/main/**` 与
> `src/renderer/src/**` 保留 Host / Shell，官方业务统一住 `src/mods/<id>/**`，由 manifest、main、
> renderer contribution 注册点接入；host 无关核心统一来自 Platform `packages/**`。内置/外部共用
> 同一 Loader 与 registry，只在信任级和当前宿主可用轴上存在差异。
>
> **包位置提醒**：下表与各模块文档里的 `packages/<pkg>/**` 一律住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/**`）——Core、Agent、Model、Memory（含 `knowledge` / `adapter-kernel`
> 分区）、Browser、Computer、UI，以及 Workspace、System、Office、CLI（原 `packages/capabilities/` 子目录，2026-07-30 已提至顶层）；
> 它们按 **Platform 单版本火车**整体发布，不再各自发版。下文 `packages/**` 路径指该仓内结构，本仓
> `packages/` 下不含其源码，只保留 `packages/ipc` 与 `packages/arch-guard-velaros`；Workbench 仍是
> sibling 仓 `../VelarOS-Workbench`。详见
> [../ecosystem-repo-topology.md](../ecosystem-repo-topology.md)。

## 核心运行时

| 模块                | 代码范围                                                                                                       | 文档                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 主进程启动与装配    | `src/main/bootstrap/**`(含 `composition/<domain>.ts`)                                             | [bootstrap.md](./bootstrap.md)             |
| 官方 Mod 注册       | `src/mods/<id>/{identity.ts,manifest.ts,index.ts,main/{contribution,index}.ts,renderer/{contribution,index}.ts(x)}` + `src/mods/identityCatalog.ts` | [../mod-architecture-blueprint.md](../mod-architecture-blueprint.md) |
| IPC 与 preload 边界 | `src/main/*/Ipc.ts`、`src/main/ipc/**`、`src/preload/**`                | [ipc.md](./ipc.md)                         |
| Host 应用服务门面   | `src/main/{chat,config,knowledge,model,tools}/**`；Memory Desktop adapter 属于 `src/mods/memory/main/**` | [services.md](./services.md)               |
| Agent runtime       | `src/main/agent/**`、`packages/agent/src/**`                                                      | [agent-runtime.md](./agent-runtime.md)     |
| Agent reminders     | `packages/agent/src/reminders/**`                                                                              | [agent-reminders.md](./agent-reminders.md) |
| Team agent          | `src/main/agent/SubAgentDispatcher.ts`、`packages/agent/src/{kernel/dispatch,sub-agent,team}/**`  | [team-agent.md](./team-agent.md)           |
| 工具系统            | `src/main/tools/**`、`packages/agent/src/tool-library/**`、`packages/*-tools/src/**` | [tools.md](./tools.md)                     |
| 模型运行时          | `src/main/model/**`、`packages/model/src/**`                                                      | [model-runtime.md](./model-runtime.md)     |
| 事件总线            | `packages/agent/src/kernel/execution/ExecutionEventBus.ts`                                                     | [events.md](./events.md)                   |

## 能力层

| 模块               | 代码范围                                                                                                                                                                                          | 文档                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Execution          | `src/main/execution/**`、`packages/agent/src/{kernel/execution,execution}/**`                                                                                                        | [domain-execution.md](./domain-execution.md)                |
| Project            | `src/mods/project/main/**`、`src/mods/project/renderer/**`、`../VelarOS-Platform/packages/project/src/**`                                                  | [domain-project.md](./domain-project.md)                    |
| Memory / Knowledge | `src/mods/memory/{main,renderer}/**`、`src/main/knowledge/**`、`../VelarOS-Platform/packages/memory/src/**`（含 `knowledge/`、`adapter-kernel/` 分区） | [domain-memory.md](./domain-memory.md)                      |
| Web Search         | `src/mods/web-search/{main,renderer}/**`                                                                                                                                                | [../mod-architecture-blueprint.md](../mod-architecture-blueprint.md) |
| Office             | `src/mods/office/{main,renderer}/**`、`../VelarOS-Platform/packages/office/src/**`                                                                                                  | [renderer.md](./renderer.md)                                |
| Computer Use       | `src/mods/computer-use/{main,renderer}/**`、`../VelarOS-Platform/packages/computer/src/**`；资源插件只交付 runtime                                       | [tools.md](./tools.md)                                      |
| Flagged Tasks      | `src/mods/flagged-tasks/{main,renderer}/**`；拥有 `task:flag`、问题账本、IPC 与 `flaggedTaskSuggestion` 对话建议卡                                      | [tools.md](./tools.md)                                      |
| CLI Connectors     | `src/mods/cli-connectors/{main,renderer}/**`；拥有 connector registry、工具、设置与 IPC                                      | [../mod-architecture-blueprint.md](../mod-architecture-blueprint.md) |
| System             | `src/mods/system/{main,renderer}/**`、`packages/system/src/**`                                                                                                      | [domain-system.md](./domain-system.md)                      |
| Browser runtime    | `src/mods/browser/{main,renderer}/**`、`packages/browser/src/{runtime,core,tools,composition}/**`                                                                   | [infrastructure-browser.md](./infrastructure-browser.md)    |
| Storage            | `src/main/storage/**`、feature storage 子目录                                                                                                                                        | [storage.md](./storage.md)                                  |
| Shared contracts   | `src/shared/**`、`packages/core/src/**`                                                                                                                                              | [shared-contracts.md](./shared-contracts.md)                |

## 产品侧与验证

| 模块                 | 代码范围                                                                                           | 文档                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Renderer Shell       | `src/renderer/src/**`；Mod UI 从 `src/mods/<id>/renderer/index.ts` 注册              | [renderer.md](./renderer.md) · 速查 [../frontend-development.md](../frontend-development.md) |
| Workbench / 项目侧栏 | Workbench：`../VelarOS-Workbench/**`；Desktop 轻量面：`src/mods/project/renderer/**`  | [workbench.md](./workbench.md) · [产品边界](../workbench-product-architecture.md)            |

## 使用规则

- 修改模块前先读对应文档的职责、入口和验证要求。
- 新增官方业务先建立完整 `src/mods/<id>` 骨架；空 main/renderer 轴也必须显式导出空 contribution，
  禁止内置专用装载旁路。当前官方闭集为 System / Project / Browser / Development /
  Memory / Web Search / Office / Computer Use / Agent Engines / Web Agent Bridge /
  Scheduled Tasks / Flagged Tasks / CLI Connectors。Browser 固定为隐藏内置 Mod，Scheduled Tasks 是正式发行默认不携带
  的官方可安装 Mod，不能因源码存在而自动进入发行包；Flagged Tasks 与 CLI Connectors
  是随产品交付但不在 Mods 页重复展示的必需官方 Mod。
- Memory / Web Search / Scheduled Tasks 的工具与 Skill、Office 的文件预览渲染器、
  Computer Use 的工具/权限组合、Flagged Tasks 的 `task:flag`/账本/IPC/`flaggedTaskSuggestion` 对话卡，以及
  CLI Connectors 的 registry/tools/settings/IPC，都以各自 manifest + bindings/contribution
  为唯一注册源。Agent / Kernel / chat 主链与 `src/main/ports/cli/**` 的共享 CLI process port
  仍是 Host，不得借 Mod 化复制或下放。
- 新增长期模块时复制 [../harness/module-doc-template.md](../harness/module-doc-template.md)。
- 代码改变模块入口、职责、主流程、协议或验证要求时，同步更新对应文档。
