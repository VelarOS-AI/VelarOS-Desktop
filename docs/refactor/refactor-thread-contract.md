# 前后端并行重构线程契约

> 本文件约定前端重构线程和后端重构线程如何同时推进、互相可见、互不干扰。
> 前端主线见 [frontend-refactor-plan.md](./frontend-refactor-plan.md)，后端主线见 [backend-refactor-plan.md](./backend-refactor-plan.md)。

## 共同目标

两条线程都服务于同一个目标：让 VelarOS Desktop 从“能跑的复杂系统”升级为“人和 AI 都能稳定接管的企业级架构”。

共同原则：

- 保持行为稳定，小步迁移。
- 每次改动都声明所属线程和触碰范围。
- 不把前端视觉重构、后端分层重构、shared 协议重构混成无边界大改。
- shared / preload / IPC 是双方共同边界，不能由任一线程静默改变。

## 线程归属

### 前端线程

默认拥有：

- `src/renderer/src/pages/**`
- `src/renderer/src/features/**`
- `src/renderer/src/components/**`
- `src/renderer/src/hooks/**`
- `src/renderer/src/styles/**`
- renderer 验证：`bun run scripts:run check:architecture`、`bun run typecheck`
- 前端文档：`docs/renderer-rules.md`、`docs/modules/renderer.md`、前端专题文档

默认不拥有：

- `src/main/**`
- `src/preload/**`
- `src/shared/**`
- IPC channel 语义
- 后端状态机和权限规则

### 后端线程

默认拥有：

- `src/main/bootstrap/**`
- `src/main/{chat,config,knowledge,memory,model,system,tools,workspace,ipc}/**`
- `src/main/{chat,config,knowledge,memory,model,system,tools,workspace}/**`
- `src/main/{execution,workspace,system}/** 和 packages/{agent-runtime,memory}/src/**`
- `src/main/execution/devWorkbench/**` 仅作为 legacy compatibility cleanup 范围，不作为新功能归属。
- `src/main/storage/**`
- `src/main/tools/**`
- `src/main/agent/**`
- main/shared 相关测试
- 后端文档和模块文档

默认不拥有：

- renderer 页面结构和视觉实现。
- `components/ui/**` 和业务组件实现。
- renderer-only hook 组织。

### 共享区

以下路径必须显式同步：

- `src/shared/**`
- `src/preload/**`
- `packages/ipc/src/channels.ts`
- `packages/ipc/src/contracts.ts`
- `docs/modules/ipc.md`
- `docs/modules/shared-contracts.md`
- 涉及 shared DTO 的跨端测试

## 改动类型

| 类型                                   | 可以单线程推进 | 需要双线程同步 |
| -------------------------------------- | -------------- | -------------- |
| 纯视觉 / CSS Module                    | 是             | 否             |
| 组件抽取但 props 不变                  | 是             | 否             |
| renderer view model 包装               | 是             | 否             |
| renderer IPC contract 新增、删除、改名 | 否             | 是             |
| shared DTO 字段新增、删除、语义变更    | 否             | 是             |
| stream event 生命周期语义变更          | 否             | 是             |
| IPC adapter 内部瘦身但合同不变         | 是             | 通知前端       |
| 后端 service/domain 拆分且合同不变     | 是             | 否             |
| workbench 文件/终端/搜索协议变更       | 否             | 是             |

## 不干扰规则

- 前端线程不得为了 UI 方便直接修改 main domain/service 业务规则。
- 后端线程不得为了迁移方便直接改 renderer 页面和样式。
- 任一线程都不得在未同步时删除 shared 字段、改名 IPC channel 或改变 stream event 语义。
- 如果确实需要跨边界变更，先写兼容 adapter 或 view model，等另一线程接入后再删除旧入口。
- 两条线程不要同时编辑同一个大型文件；必须碰同一文件时，先把变更切成更小的明确段落。
- 文档改动可以交叉，但要避免在同一段落反复覆盖彼此措辞。

## 交付节奏

推荐节奏：

1. 各线程先做不改变合同的内部整理。
2. 需要 shared/preload/IPC 变更时，单独开一个“合同 PR”。
3. 合同 PR 同时更新 shared 类型、preload 暴露、IPC 文档、最小测试。
4. 前端和后端分别在自己的线程接入新合同。
5. 旧合同退场前必须确认没有 renderer 或 main 调用点。

合同 PR 的最小要求：

- 变更说明列出旧字段、新字段、兼容策略和删除计划。
- 更新 [../modules/ipc.md](../modules/ipc.md) 和 [../modules/shared-contracts.md](../modules/shared-contracts.md)。
- 至少跑 `bun run typecheck`；协议风险高时补充相关测试。

## 命名约定

分支建议：

- 前端线程：`codex/frontend-architecture-*`
- 后端线程：`codex/backend-architecture-*`
- 合同线程：`codex/shared-contract-*`

提交或 PR 描述建议标注：

- `thread: frontend`
- `thread: backend`
- `thread: shared-contract`

## 冲突处理

遇到冲突时按优先级处理：

1. shared/preload/IPC 合同优先稳定，不让 UI 或内部拆分强推破坏合同。
2. 行为稳定优先于目录美观。
3. 已经在另一线程完成且通过验证的内部拆分，不在本线程顺手重排。
4. 无法判断归属时，先写临时兼容层，再在文档中标出待退场点。

## 验收口径

前端线程每个阶段至少确认：

- `bun run scripts:run check:architecture`
- `bun run scripts:run typecheck:web`
- 相关 renderer 测试或手动 UI 验证说明

后端线程每个阶段至少确认：

- `bun run scripts:run check:architecture`
- `bun run scripts:run typecheck:node`
- 相关 main/shared 测试

合同线程至少确认：

- `bun run scripts:run check:architecture`
- `bun run typecheck`
- 相关 IPC/shared 测试
