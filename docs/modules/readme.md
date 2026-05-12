# 模块文档索引

> 本目录按代码模块记录真实职责、入口、主流程、扩展点和测试锚点。
> 后续修改对应模块时，先读对应文档；改变模块行为或边界时同步更新对应文档。

## 核心运行时

| 模块 | 代码范围 | 文档 |
| --- | --- | --- |
| 主进程启动与装配 | `src/main/bootstrap/**` | [bootstrap.md](./bootstrap.md) |
| IPC 与 preload 边界 | `src/main/ipc/**`、`src/preload/**` | [ipc.md](./ipc.md) |
| 应用服务层 | `src/main/services/**` | [services.md](./services.md) |
| Agent runtime | `src/main/agent/**` | [agent-runtime.md](./agent-runtime.md) |
| Agent runtime reminders | `src/main/agent/reminders/**` | [agent-reminders.md](./agent-reminders.md) |
| Team agent | `src/main/services/team/**` | [team-agent.md](./team-agent.md) |
| 工具系统 | `src/main/tools/**` | [tools.md](./tools.md) |
| 模型运行时 | `src/main/model/**` | [model-runtime.md](./model-runtime.md) |
| 事件总线 | `src/main/events/**` | [events.md](./events.md) |

## Domain 与能力层

| 模块 | 代码范围 | 文档 |
| --- | --- | --- |
| Execution domain | `src/main/domain/execution/**` | [domain-execution.md](./domain-execution.md) |
| Workspace domain | `src/main/domain/workspace/**` | [domain-workspace.md](./domain-workspace.md) |
| Memory / Knowledge domain | `src/main/domain/memory/**`、`src/main/domain/knowledge/**` | [domain-memory-knowledge.md](./domain-memory-knowledge.md) |
| System domain | `src/main/domain/system/**`、`src/main/storage/system/**` | [domain-system.md](./domain-system.md) |
| Self iteration | `src/main/domain/selfIteration/**`、`src/main/storage/selfIteration/**` | [domain-self-iteration.md](./domain-self-iteration.md) |
| Browser runtime | `src/main/infrastructure/browser/**` | [infrastructure-browser.md](./infrastructure-browser.md) |
| Storage | `src/main/storage/**` | [storage.md](./storage.md) |
| Shared contracts | `src/shared/**` | [shared-contracts.md](./shared-contracts.md) |

## 产品侧与验证

| 模块 | 代码范围 | 文档 |
| --- | --- | --- |
| Renderer | `src/renderer/src/**` | [renderer.md](./renderer.md) |
| Workbench | `src/main/services/workbench/**`、`src/renderer/src/features/workbench/**` | [workbench.md](./workbench.md) |
| 测试体系 | `src/test/**` | [testing.md](./testing.md) |

## 使用规则

- 修改模块前先读对应文档的 `职责`、`不负责`、`主流程`。
- 新增长期模块时复制 [../harness/module-doc-template.md](../harness/module-doc-template.md)。
- 代码改变模块入口、职责、主流程、协议或测试锚点时，同步更新对应文档。
- 模块文档只写当前真实行为和明确迁移计划，不写空泛愿景。

