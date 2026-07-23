# 模块文档索引

> 本目录记录当前真实模块边界。代码已经从旧的 services/domain/infrastructure 目录模型迁到按能力聚合的 `src/main/*` 和可独立安装的 `packages/*`。

## 核心运行时

| 模块                | 代码范围                                                                               | 文档                                       |
| ------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| 主进程启动与装配    | `src/main/bootstrap/**`                                                                | [bootstrap.md](./bootstrap.md)             |
| IPC 与 preload 边界 | `src/main/*/Ipc.ts`、`src/main/ipc/**`、`src/preload/**`                               | [ipc.md](./ipc.md)                         |
| 应用服务门面        | `src/main/{chat,config,knowledge,memory,model,devWorkbench,system,tools,workspace}/**` | [services.md](./services.md)               |
| Agent runtime       | `src/main/agent/**`、`packages/agent-runtime/src/**`                                   | [agent-runtime.md](./agent-runtime.md)     |
| Agent reminders     | `packages/agent-runtime/src/reminders/**`                                              | [agent-reminders.md](./agent-reminders.md) |
| Team agent          | `src/main/agent/SubAgentDispatcher.ts`、`packages/agent-runtime/src/team/**`           | [team-agent.md](./team-agent.md)           |
| 工具系统            | `src/main/tools/**`、`packages/*-tools/src/**`                                         | [tools.md](./tools.md)                     |
| 模型运行时          | `src/main/model/**`、`packages/model-runtime/src/**`                                   | [model-runtime.md](./model-runtime.md)     |
| 事件总线            | `src/main/execution/Events.ts`                                                         | [events.md](./events.md)                   |

## 能力层

| 模块               | 代码范围                                                                                                  | 文档                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Execution          | `src/main/execution/**`、`packages/agent-runtime/src/execution/**`                                        | [domain-execution.md](./domain-execution.md)             |
| Workspace          | `src/main/workspace/domain/**`、`src/main/workspace/storage/**`、`packages/workspace*`                    | [domain-workspace.md](./domain-workspace.md)             |
| Memory / Knowledge | `src/main/{memory,knowledge}/**`、`packages/memory/src/**`                                                | [domain-memory.md](./domain-memory.md)                   |
| System             | `src/main/system/**`、`packages/system-tools/src/**`                                                      | [domain-system.md](./domain-system.md)                   |
| Browser runtime    | `packages/browser-runtime/src/**`、`packages/browser-tools/src/**`、`packages/browser-composition/src/**` | [infrastructure-browser.md](./infrastructure-browser.md) |
| Storage            | `src/main/storage/**`、feature storage 子目录                                                             | [storage.md](./storage.md)                               |
| Shared contracts   | `src/shared/**`、`packages/core/src/**`                                                                   | [shared-contracts.md](./shared-contracts.md)             |

## 产品侧与验证

| 模块      | 代码范围                                                                                                | 文档                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Renderer  | `src/renderer/src/**`                                                                                   | [renderer.md](./renderer.md) · 速查 [../frontend-development.md](../frontend-development.md) |
| Workbench | `packages/workbench/src/**`、`src/main/workspace/workbench/**`、`src/renderer/src/runtime/workbench/**` | [workbench.md](./workbench.md) · [产品解耦架构](../workbench-product-architecture.md)        |

## 使用规则

- 修改模块前先读对应文档的职责、入口和验证要求。
- 新增长期模块时复制 [../harness/module-doc-template.md](../harness/module-doc-template.md)。
- 代码改变模块入口、职责、主流程、协议或验证要求时，同步更新对应文档。
