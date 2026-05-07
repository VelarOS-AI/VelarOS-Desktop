# 后端瘦身与架构升级计划

> 本文件记录后端重构主线。它不是一次性重写计划，而是约束后续每次小步改动朝同一方向推进。
> 后端线程与前端线程并行推进时，协作规则见 [refactor-thread-contract.md](./refactor-thread-contract.md)，前端主线见 [frontend-refactor-plan.md](./frontend-refactor-plan.md)。

## 现状判断

当前架构没有整体失效，主要问题是主路径变长、兼容入口未退场、工具和 helper 过胖。

依赖方向仍基本成立：

```text
renderer -> preload -> IPC -> main/services -> main/domain -> main/storage
                              main/tools ----^
shared 可被 main / preload / renderer 依赖
```

需要瘦身的典型文件：

- `src/main/tools/collections/BrowserTools.ts`
- `src/main/domain/system/SystemDomainService.ts`
- `src/main/agent/utils/AgentTurnHelper.ts`
- `src/main/services/system/SystemService.ts`
- `src/main/services/workbench/WorkbenchService.ts`
- `src/shared/types/system.ts`

## 目标形态

保持现有主体架构，升级为更适合人和 AI 接管的结构：

- IPC adapter：注册 handler、解析窗口/session、做请求层归一化。
- Service：应用 façade，只做编排和调用 domain/runtime。
- Domain：业务规则、状态机、权限和策略。
- Storage / infrastructure：技术实现，负责文件、命令、数据库、浏览器运行时。
- Tools：LLM 可见 schema、权限、可用性和薄调用。
- Agent runtime：模型 loop、上下文、角色、工具调度、history。
- Shared：跨端协议、事件、常量和纯工具。

## 分阶段路线

### 阶段 1：入口瘦身

- 把仍留在 Service 内的 IPC 注册迁到 `src/main/ipc/**`。
- 删除不再被调用的 deprecated `registerHandlers()`。
- 新增 IPC 时只改 adapter，不把 `ipcMain` 带回 Service。

验收：

- Service 不再新增 `ipcMain.handle`。
- `MainProcessServices.registerHandlers()` 只注册 adapter。

### 阶段 2：工具集合拆分

- 先拆 `BrowserTools.ts`，再拆 `SystemTools.ts`、`CodingTools.ts`、`RichOutputTools.ts`。
- schema、guard、recipe、artifact、page action 分文件。
- 复杂业务逻辑沉到 domain 或 infrastructure helper。

验收：

- 单个工具集合文件只表达一个清晰工具族。
- tool execute 内只做输入到 domain/runtime 的薄调用。

### 阶段 3：Agent helper 职责收口

- `AgentTurnHelper` 拆成 stream turn、query turn、tool result history、diagnostics、retry policy。
- `AgentHistoryHelper` 拆出摘要解析与 history compaction。
- `AgentContextHelper` 保持 facade，但内部按 workspace/system/browser/memory/knowledge facade 分块。

验收：

- 单个 helper 名字能说明真实职责。
- agent loop 主路径能在 3 到 5 个文件内读完。

### 阶段 4：System / Workbench 领域重排

- `SystemDomainService` 拆出 project discovery、dev environment、process/port analysis、tool install 等协作者。
- `WorkbenchService` 拆出 path resolver、file operation、index/search、terminal service。
- 文件系统、spawn、Git、命令输出仍留 storage 或 infrastructure。

验收：

- Service 不直接承担底层 fs/spawn 细节。
- Domain service 更像编排层，不是全能类。

### 阶段 5：shared 类型与转换收口

- 大型 shared 类型按 feature 拆分。
- 减少 `from '@shared/types'` 大桶导入。
- `normalizeXxx` 按层归属收口：IPC 请求归一化在 adapter，业务规则在 domain，底层路径命令转换在 storage。

验收：

- 新增协议能快速定位到具体 feature 类型文件。
- 同一种转换语义不在多层重复实现。

### 阶段 6：护栏自动化

逐步加强 `scripts/checkArchitecture.mjs`：

- 禁止新增 Service 层 IPC 注册。
- 禁止新增 deprecated 兼容入口。
- 对超大业务文件给 warning。
- 检查 shared 大桶导入。
- 检查文档模块索引是否覆盖新增长期模块。

## 明确不做

- 不重写主体架构。
- 不为了目录美观移动稳定代码。
- 不把所有文件机械拆成小文件。
- 不引入隐藏全局单例。
- 不保留新的“临时兼容”入口。
- 不在一次 PR 混合大范围功能开发和重构。
- 不在后端瘦身 PR 中顺手重排 renderer 页面、组件和样式。
- 不静默改变 shared DTO、preload API、IPC channel 或 stream event 语义；需要变更时单独走共享合同。

## 与前端线程协作

后端线程可以独立推进：

- IPC adapter、Service、Domain、Storage、Tools、Agent runtime 的内部瘦身。
- 不改变 shared/preload/IPC 合同的 service/domain 拆分。
- main-only helper 和测试整理。

后端线程必须和前端线程同步：

- `src/shared/**` 类型、常量和事件语义变更。
- `src/preload/**` API 形状变更。
- IPC channel 新增、删除、改名。
- stream event 生命周期语义变更。
- workbench 文件、终端、搜索、Git 合同变更。

默认做法：

- 先保持外部合同稳定，在后端内部加 adapter 或 facade 完成迁移。
- 必须改合同时，单独切出 shared-contract 改动，同步更新 [../modules/ipc.md](../modules/ipc.md) 和 [../modules/shared-contracts.md](../modules/shared-contracts.md)。
- 合同退场必须等 renderer 调用点迁移完成后再删除。

## 第一批推荐改动

1. 完成 `SystemService` 到 `SystemIpcAdapter` 的 IPC 迁移。
2. 拆分 `BrowserTools.ts`。
3. 拆分 `AgentTurnHelper.ts`。
4. 拆分 `WorkbenchService.ts` 的 path / file / terminal / search 职责。
5. 收口 `shared/types/system.ts`。

每一步都必须保持行为不变，并同步对应 [../modules/readme.md](../modules/readme.md) 中的模块文档。
