# 模块文档索引

> 本目录记录当前真实模块边界。重生批次后代码分成 Electron 宿主壳 `apps/desktop/src/**`(旧 `src/` 平移而来)与 host 无关的 `packages/**` 簇;旧的 services/domain/infrastructure 目录模型早已收敛为按能力聚合的 `apps/desktop/src/main/*`。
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
| 主进程启动与装配    | `apps/desktop/src/main/bootstrap/**`(含 `composition/<domain>.ts`)                                             | [bootstrap.md](./bootstrap.md)             |
| IPC 与 preload 边界 | `apps/desktop/src/main/*/Ipc.ts`、`apps/desktop/src/main/ipc/**`、`apps/desktop/src/preload/**`                | [ipc.md](./ipc.md)                         |
| 应用服务门面        | `apps/desktop/src/main/{chat,config,knowledge,memory,model,system,tools,workspace}/**`                         | [services.md](./services.md)               |
| Agent runtime       | `apps/desktop/src/main/agent/**`、`packages/agent/src/**`                                                      | [agent-runtime.md](./agent-runtime.md)     |
| Agent reminders     | `packages/agent/src/reminders/**`                                                                              | [agent-reminders.md](./agent-reminders.md) |
| Team agent          | `apps/desktop/src/main/agent/SubAgentDispatcher.ts`、`packages/agent/src/{kernel/dispatch,sub-agent,team}/**`  | [team-agent.md](./team-agent.md)           |
| 工具系统            | `apps/desktop/src/main/tools/**`、`packages/agent/src/tool-library/**`、`packages/*-tools/src/**` | [tools.md](./tools.md)                     |
| 模型运行时          | `apps/desktop/src/main/model/**`、`packages/model/src/**`                                                      | [model-runtime.md](./model-runtime.md)     |
| 事件总线            | `packages/agent/src/kernel/execution/ExecutionEventBus.ts`                                                     | [events.md](./events.md)                   |

## 能力层

| 模块               | 代码范围                                                                                                                                                                                          | 文档                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Execution          | `apps/desktop/src/main/execution/**`、`packages/agent/src/{kernel/execution,execution}/**`                                                                                                        | [domain-execution.md](./domain-execution.md)                |
| Project            | `apps/desktop/src/main/workspace/domain/**`、`apps/desktop/src/main/workspace/storage/**`、`../VelarOS-Platform/packages/project/src/**`                                           | [domain-project.md](./domain-project.md)                    |
| Memory / Knowledge | `apps/desktop/src/main/{memory,knowledge}/**`、`../VelarOS-Platform/packages/memory/src/**`（含 `knowledge/`、`adapter-kernel/` 分区）                                                            | [domain-memory.md](./domain-memory.md)                      |
| System             | `apps/desktop/src/main/system/**`、`packages/system/src/**`                                                                                                                    | [domain-system.md](./domain-system.md)                      |
| Browser runtime    | `packages/browser/src/runtime/**`、`packages/browser/src/core/**`、`packages/browser/src/tools/**`、`packages/browser/src/composition/**`                                                         | [infrastructure-browser.md](./infrastructure-browser.md)    |
| Game               | Platform `@velaros-ai/game/{contracts,composition/**}` + `apps/desktop/src/main/{agent/context,game,storage/game}/**` + `apps/desktop/src/renderer/src/features/game/**`（bundled mod 门、共享舞台、三源上下文） | [AI 游戏引擎阶段一蓝图](../game-engine-phase1-blueprint.md) |
| Storage            | `apps/desktop/src/main/storage/**`、feature storage 子目录                                                                                                                                        | [storage.md](./storage.md)                                  |
| Shared contracts   | `apps/desktop/src/shared/**`、`packages/core/src/**`                                                                                                                                              | [shared-contracts.md](./shared-contracts.md)                |

## 产品侧与验证

| 模块                 | 代码范围                                                                                           | 文档                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Renderer             | `apps/desktop/src/renderer/src/**`                                                                 | [renderer.md](./renderer.md) · 速查 [../frontend-development.md](../frontend-development.md) |
| Workbench / 项目侧栏 | Workbench：`../VelarOS-Workbench/**`；Desktop 轻量面：`apps/desktop/src/main/workspace/project/**` | [workbench.md](./workbench.md) · [产品边界](../workbench-product-architecture.md)            |

## 使用规则

- 修改模块前先读对应文档的职责、入口和验证要求。
- 新增长期模块时复制 [../harness/module-doc-template.md](../harness/module-doc-template.md)。
- 代码改变模块入口、职责、主流程、协议或验证要求时，同步更新对应文档。
