# VelarOS 文档中心

> 本目录是项目的长期记忆和 AI change harness。
> 后续开发时，代码改动如果改变模块职责、主流程、协议、状态或扩展点，必须同步更新对应文档。

## 必读入口

每次接手任务先按顺序读：

1. [rules.md](./rules.md)：所有层共用硬规则。
2. [js-ts-code-style.md](./js-ts-code-style.md)：JS/TS 写法、缺席值语义和数据重组 guardrails。
3. [harness/readme.md](./harness/readme.md)：AI 接管、修改、验证和上下文恢复流程。
4. [modules/readme.md](./modules/readme.md)：按代码模块找到对应说明文档。
5. 目标层规则：
   - 后端、IPC、shared、preload：[service-rules.md](./service-rules.md)
   - renderer：日常速查 [frontend-development.md](./frontend-development.md)，细则 [renderer-rules.md](./renderer-rules.md)
5. 不清楚主流程时读 [architecture-map.md](./architecture-map.md)。

## 文档分类

### 规则与 Harness

| 文档 | 用途 |
| --- | --- |
| [rules.md](./rules.md) | 全仓库硬规则 |
| [js-ts-code-style.md](./js-ts-code-style.md) | JS/TS 写法、缺席值语义和数据重组 guardrails |
| [service-rules.md](./service-rules.md) | main / preload / IPC / shared 边界规则 |
| [renderer-rules.md](./renderer-rules.md) | renderer 组件、hooks、样式规则 |
| [frontend-development.md](./frontend-development.md) | 前端命令、`tsconfig`、持久化摘要、与 CI 对齐的开发速查 |
| [ui-velar-surfaces.md](./ui-velar-surfaces.md) | 设置/弹窗域：无边框浅色表面、`BusinessSurface` / `BusinessDataTable` / `chroming="soft"` 约定 |
| [harness/readme.md](./harness/readme.md) | AI 修改总协议入口 |
| [harness/ai-change-protocol.md](./harness/ai-change-protocol.md) | AI 修改代码的接管、归属、执行、验证流程 |
| [harness/documentation-sync.md](./harness/documentation-sync.md) | 代码变化后应同步哪份文档 |
| [harness/module-doc-template.md](./harness/module-doc-template.md) | 新增模块文档模板 |

### 架构与模块

| 文档 | 用途 |
| --- | --- |
| [engineering.md](./engineering.md) | 工程组织、分层和目录职责 |
| [architecture-map.md](./architecture-map.md) | 当前真实主路径和接管阅读顺序 |
| [agent-surface-profiles.md](./agent-surface-profiles.md) | 多 AI 场景隔离架构：Chat / Memory / Workbench / Dev Console / Browser Control 的 profile、上下文和工具边界 |
| [modules/readme.md](./modules/readme.md) | 模块文档索引 |
| [modules/bootstrap.md](./modules/bootstrap.md) | 主进程启动与装配 |
| [modules/ipc.md](./modules/ipc.md) | IPC 与 preload 边界 |
| [modules/services.md](./modules/services.md) | 应用服务层 |
| [modules/agent-runtime.md](./modules/agent-runtime.md) | Agent runtime |
| [modules/team-agent.md](./modules/team-agent.md) | Team agent |
| [modules/tools.md](./modules/tools.md) | 工具系统 |
| [modules/domain-execution.md](./modules/domain-execution.md) | Execution domain |
| [modules/domain-workspace.md](./modules/domain-workspace.md) | Workspace domain |
| [modules/domain-memory.md](./modules/domain-memory.md) | Memory / Knowledge domain |
| [modules/domain-system.md](./modules/domain-system.md) | System domain |
| [modules/infrastructure-browser.md](./modules/infrastructure-browser.md) | Browser runtime |
| [modules/storage.md](./modules/storage.md) | Storage 与基础设施 |
| [modules/model-runtime.md](./modules/model-runtime.md) | 模型运行时 |
| [modules/events.md](./modules/events.md) | 事件总线 |
| [modules/shared-contracts.md](./modules/shared-contracts.md) | Shared contracts |
| [modules/renderer.md](./modules/renderer.md) | Renderer |
| [modules/workbench.md](./modules/workbench.md) | Workbench |

### 产品与路线

| 文档 | 用途 |
| --- | --- |
| [product.md](./product.md) | 产品定位和范围 |
| [memory-tree-product-requirements.md](./memory-tree-product-requirements.md) | 记忆树已确认需求、当前假设、用户场景与分轮讨论计划 |
| [memory-tree-product-architecture.md](./memory-tree-product-architecture.md) | 记忆树产品愿景、MemoryDream 后台整理、树数据模型与大规模重构路线 |
| [memory-tree-revision-notes.md](./memory-tree-revision-notes.md) | 记忆树第二轮架构复审与第四轮修订记录、现状侦察结论与产品裁决 |
| [kernel-evolution-plan.md](./kernel-evolution-plan.md) | Agent OS Kernel 演进路线 |
| [refactor/backend-refactor-plan.md](./refactor/backend-refactor-plan.md) | 后端瘦身与架构升级计划 |
| [refactor/frontend-refactor-plan.md](./refactor/frontend-refactor-plan.md) | 前端架构升级、组件库和视觉域计划 |
| [refactor/refactor-thread-contract.md](./refactor/refactor-thread-contract.md) | 前后端并行重构线程契约 |
| [coding-agent-v1-baseline.md](./coding-agent-v1-baseline.md) | coding-agent 历史基线 |
| [solo-coding-workflow-orchestrator-v3.md](./solo-coding-workflow-orchestrator-v3.md) | Solo coding 阶段化编排规格 |
| [desktop-runtime.md](./desktop-runtime.md) | 桌面验证产品运行时说明 |
| [agent-role-execution.md](./agent-role-execution.md) | 角色路由与 execution 架构 |
| [agent-execution-hardening.md](./agent-execution-hardening.md) | Agent 执行链路统一优化沉淀:宽容铁律/单源契约/测试基建/否决判决/坑清单 |
| [../tools/agent-lab/README.md](../tools/agent-lab/README.md) | agent-lab benchmark 练习场:套件跑分/回归门/写场景教程 |
| [headless-driving.md](./headless-driving.md) | velar-hooks headless 驱动手册:能力地图/产品行为契约/坑 |

### 专题手册

| 文档 | 用途 |
| --- | --- |
| [logging.md](./logging.md) | 日志系统 |
| [prompt-architecture.md](./prompt-architecture.md) | Prompt 架构 |
| [agent-surface-profiles.md](./agent-surface-profiles.md) | Agent Surface Profile 架构，定义专用 AI 场景如何隔离工具、上下文、记忆策略和 UI 原语 |
| [tool-result-compaction.md](./tool-result-compaction.md) | 工具结果压缩 |
| [context-compaction.md](./context-compaction.md) | 上下文压缩 |
| [chat-session-persistence.md](./chat-session-persistence.md) | 聊天会话持久化 |
| [chat-storage-migrations.md](./chat-storage-migrations.md) | 更新后启动期的签名 WASM 聊天格式迁移、回滚与不可用状态 |
| [workbench-editor.md](./workbench-editor.md) | 工作台编辑器 |
| [hooks.md](./hooks.md) | renderer hooks 清单 |
| [ui-velar-surfaces.md](./ui-velar-surfaces.md) | 设置/弹窗：无边框浅色表面与业务原语 |
| [airjelly-openai-gateway.md](./airjelly-openai-gateway.md) | AirJelly OpenAI 网关 |
| [dev-environment-context-plan.md](./dev-environment-context-plan.md) | 开发环境上下文计划 |
| [memory-tree-product-requirements.md](./memory-tree-product-requirements.md) | 记忆树需求基线与讨论记录 |
| [memory-tree-product-architecture.md](./memory-tree-product-architecture.md) | 记忆树、记忆生长任务、谱系与树路径召回专题 |
| [memory-tree-review-prompt.md](./memory-tree-review-prompt.md) | 交给独立评审者的记忆树文档与架构审查提示词 |
| [memory-tree-revision-notes.md](./memory-tree-revision-notes.md) | 第二轮架构复审与第四轮修订记录：动因、证据、复用判定与裁决 |
| [memory-tree-third-round-review.md](./memory-tree-third-round-review.md) | 第三轮独立评审报告（NEEDS REVISION，两项 P0 已在第四轮修订处理） |
| [memory-tree-fifth-round-review.md](./memory-tree-fifth-round-review.md) | 第五轮独立评审报告（NEEDS REVISION，聚焦擦除、加密索引、Dream 披露竞态与历史重锚） |

### 记录与排障

| 文档 | 用途 |
| --- | --- |
| [gotchas.md](./gotchas.md) | 已确认踩坑记录 |
| [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md) | WebStorm Tailwind 进程风暴 |
| [brand.md](./brand.md) | 品牌说明 |

## 按任务读什么

### 改后端主流程

1. [rules.md](./rules.md)
2. [service-rules.md](./service-rules.md)
3. [harness/ai-change-protocol.md](./harness/ai-change-protocol.md)
4. [architecture-map.md](./architecture-map.md)
5. 对应 [modules](./modules/readme.md) 文档

### 改 Agent 或工具

1. [modules/agent-runtime.md](./modules/agent-runtime.md)
2. [modules/tools.md](./modules/tools.md)
3. [agent-role-execution.md](./agent-role-execution.md)
4. 涉及 solo coding 阶段编排时读 [solo-coding-workflow-orchestrator-v3.md](./solo-coding-workflow-orchestrator-v3.md)
5. 目标源码和相邻测试

### 改 IPC 或 Shared 类型

1. [modules/ipc.md](./modules/ipc.md)
2. [modules/shared-contracts.md](./modules/shared-contracts.md)
3. [service-rules.md](./service-rules.md)
4. preload、renderer 调用点和相关测试

### 改 Renderer

1. [frontend-development.md](./frontend-development.md)
2. [renderer-rules.md](./renderer-rules.md)
3. [modules/renderer.md](./modules/renderer.md)
4. [refactor/frontend-refactor-plan.md](./refactor/frontend-refactor-plan.md)（路线与目标形态）
5. 对应 feature 专题文档
6. `bun run scripts:run check:architecture` / `bun run typecheck`

### 前后端并行重构

1. [refactor/refactor-thread-contract.md](./refactor/refactor-thread-contract.md)
2. 对应线程计划：
   - 前端：[refactor/frontend-refactor-plan.md](./refactor/frontend-refactor-plan.md)
   - 后端：[refactor/backend-refactor-plan.md](./refactor/backend-refactor-plan.md)
3. 涉及 shared/preload/IPC 时读 [modules/ipc.md](./modules/ipc.md) 和 [modules/shared-contracts.md](./modules/shared-contracts.md)

### 改文档

1. [harness/documentation-sync.md](./harness/documentation-sync.md)
2. [harness/module-doc-template.md](./harness/module-doc-template.md)
3. 本索引

## 更新规则

- 新增硬规则：更新 `rules.md` 或对应层规则。
- 改变主流程：更新 `architecture-map.md`。
- 改变模块职责、入口、协议、状态或扩展点：更新 `modules/<module>.md`。
- 改变后端重构方向：更新 `refactor/backend-refactor-plan.md`。
- 改变前端日常命令、`tsconfig.web` 别名范围或与 CI 对齐的说明：更新 `docs/frontend-development.md`。
- 改变前端重构方向、组件库策略或视觉域策略：更新 `refactor/frontend-refactor-plan.md`。
- 改变前后端并行重构边界：更新 `refactor/refactor-thread-contract.md`。
- 遇到已解决的非直觉问题：更新 `gotchas.md`。
- 新增长期模块：新增 `docs/modules/<module>.md`，并登记到 `modules/readme.md` 和本文档。
