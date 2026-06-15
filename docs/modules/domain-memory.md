# Memory / Knowledge

## 模块范围

- Runtime/domain/storage/tool package：`packages/memory/src/**`
- Main service façade：`src/main/memory/**`、`src/main/knowledge/**`
- Agent runtime helpers：`packages/agent-runtime/src/agent/memory/**`
- 相关测试：`src/test/domain/{memory,knowledge}/**`、`src/test/storage/memory/**`、`src/test/tools/collections/MemoryTools.test.ts`

## 职责

- 管理 memory/knowledge repository、vector store、embedding 和维护任务。
- 提供 memory/knowledge 工具集合。
- 为 agent 构建 coding memory recall、session/project/task memory 和知识检索上下文。
- Main 层只负责 config/database/path/http/model adapter 注入和 IPC/service façade。

## Curation Pipeline

记忆写入治理的业务核心位于 `packages/memory/src/memory/curation/**`：

- `DeterministicCurator.ts`：输入归一化、脱敏、压缩和长内容拆分。
- `MergePolicy.ts`：搜索 query、相似度评分、自动合并决策和合并输入构造。
- `Pipeline.ts`：编排清洗、兜底、合并和最终写入。

`src/main/memory/Curation.ts` 只负责注入 desktop model adapter、配置和日志，不再承载业务算法。Memory tools 和 main service 共享同一套 merge policy。

## Project Memory Autonomy

- 项目记忆的自动触发不再靠 renderer 对消息内容做“像不像项目更新”的启发式判断；renderer 只有在当前会话绑定了 `workspaceSourceRoot` 时才计划自动项目记忆，并把 `targetKind=project`、`workspaceRoot` 传给主进程。
- `MemoryService.generateChatQaMemoryDraft()` 用一次结构化模型请求同时产出标题、摘要、记忆正文、模板字段和 `projectRelevant/projectRelevanceReason`。项目自动记忆必须显式确认内容属于当前 `workspaceRoot/projectName`，否则 `createMemoryFromChatQa()` 直接返回 skipped，不写入当前项目记忆。
- `MemoryService.createMemoryFromChatQa()` 对 `targetKind=project` 使用 `project:<hash(workspaceRoot)>` 稳定 id，读取现有 project memory 后做确定性有界追加，保留已有 `projectInitialIndex` 等项目索引 metadata。
- 自动项目记忆直接绕过同步 auto-merge 搜索，避免后台每次保存都立即查找并合并候选；这类沉淀通过稳定 project id 更新同一条项目记忆，后续批量整理/人工工具保存再使用 shared merge policy。`MemoryCurationPipeline` 仍提供 `autoMerge=false`，供其它后台批处理显式延迟合并。
- Agent runtime 的项目记忆召回按当前工作区 id 固定尝试读取。轻量任务、寒暄和 fast 策略只关闭 session/knowledge 等重召回，不再阻止 project memory 进入上下文。

## 查询与索引性能

- Memory / Knowledge 查询命中会更新访问时间，但 `MemoryQueryService` / `KnowledgeQueryService` 对同一实例内同一条记录做 60 秒触碰节流，避免高频 recall/search 把读路径放大成重复 SQLite 写入。
- Memory / Knowledge 的 embedding index hash、hybrid candidate merge 和 vector stats 复用 `packages/memory/src/shared/**`，避免两个 domain 各自维护同一套索引与检索规则。
- Knowledge 工作区代码候选优先走 CodeGraph provider；symbol hint、path hint 和代码片段读取按有界并发批量读取，避免大仓库同步时被串行 `searchNodes` / `getNodesInFile` / `getCodeForNode` 拉长。
- Knowledge workspace ingestion 位于 `packages/memory/src/knowledge/ingestion/**`；domain 只保留业务查询、写入、维护服务。
- `searchKnowledge` 仍保持只读语义：检索不会隐式触发 workspace sync 或 reindex，陈旧索引由显式同步/维护流程处理。

## 不负责

- 不决定 agent loop。
- 不直接注册 IPC 之外的 renderer 行为。
- 不把向量检索写回 main 里做全量内存扫描。

## 入口文件

- `packages/memory/src/runtime/Runtime.ts`
- `packages/memory/src/Types.ts`
- `packages/memory/src/KnowledgeContext.ts`
- `packages/memory/src/tools/memory/**`
- `packages/memory/src/tools/knowledge/**`
- `packages/memory/src/knowledge/ingestion/**`
- `packages/memory/src/shared/**`
- `src/main/memory/Runtime.ts`
- `src/main/memory/Service.ts`
- `src/main/memory/Curation.ts`
- `src/main/knowledge/Runtime.ts`
- `src/main/knowledge/Service.ts`

## 测试锚点

- `src/test/domain/memory/MemoryMutationService.test.ts`
- `src/test/domain/memory/MemoryQueryService.test.ts`
- `src/test/domain/memory/MemoryMaintenanceService.test.ts`
- `src/test/domain/knowledge/KnowledgeQueryService.test.ts`
- `src/test/domain/knowledge/KnowledgeWorkspaceStore.test.ts`
- `src/test/services/memory/**`
- `src/test/tools/collections/MemoryTools.test.ts`
