# Memory / Knowledge

## 模块范围

- Runtime/domain/storage package：`packages/memory-knowledge/src/**`
- Main service façade：`src/main/memory/**`、`src/main/knowledge/**`
- Agent runtime helpers：`packages/agent-runtime/src/agent/memory/**`
- 相关测试：`src/test/domain/memory/**`、`src/test/storage/memory/**`、`src/test/services/memory/**`

## 职责

- 管理 memory/knowledge repository、vector store、embedding 和维护任务。
- 提供 memory/knowledge 工具集合。
- 为 agent 构建 coding memory recall、session/project/task memory 和知识检索上下文。
- Main 层只负责 config/database/path/http/model adapter 注入和 IPC/service façade。

## Curation Pipeline

记忆写入治理的业务核心位于 `packages/memory-knowledge/src/memory/curation/**`：

- `DeterministicCurator.ts`：输入归一化、脱敏、压缩和长内容拆分。
- `MergePolicy.ts`：搜索 query、相似度评分、自动合并决策和合并输入构造。
- `Pipeline.ts`：编排清洗、兜底、合并和最终写入。

`src/main/memory/Curation.ts` 只负责注入 desktop model adapter、配置和日志，不再承载业务算法。Memory tools 和 main service 共享同一套 merge policy。

## 不负责

- 不决定 agent loop。
- 不直接注册 IPC 之外的 renderer 行为。
- 不把向量检索写回 main 里做全量内存扫描。

## 入口文件

- `packages/memory-knowledge/src/Runtime.ts`
- `packages/memory-knowledge/src/Types.ts`
- `packages/memory-knowledge/src/KnowledgeContext.ts`
- `packages/memory-knowledge/src/MemoryTools.ts`
- `packages/memory-knowledge/src/KnowledgeTools.ts`
- `packages/memory-knowledge/src/RecallTools.ts`
- `src/main/memory/Runtime.ts`
- `src/main/memory/Service.ts`
- `src/main/memory/Curation.ts`
- `src/main/knowledge/Runtime.ts`
- `src/main/knowledge/Service.ts`

## 测试锚点

- `src/test/domain/memory/MemoryMutationService.test.ts`
- `src/test/domain/memory/MemoryQueryService.test.ts`
- `src/test/domain/memory/MemoryMaintenanceService.test.ts`
- `src/test/services/memory/**`
- `src/test/tools/collections/MemoryTools.test.ts`
