# Memory / Knowledge Domain

## 模块范围

- 代码目录：`src/main/domain/memory/**`、`src/main/domain/knowledge/**`
- 基础设施：`src/main/storage/memory/**`、`src/main/storage/knowledge/**`
- 上游：agent context、tools、services
- 相关测试：`src/test/domain/memory/**`、`src/test/storage/memory/**`

## 职责

- Memory：管理长期记忆的写入、检索、维护和向量索引。
- Knowledge：管理文档/工作区知识的 ingestion、索引、查询、维护。
- 提供 agent 可注入的 recall 和 knowledge context。
- 把检索策略、重建策略和诊断留在 domain。

## 不负责

- repository 不决定业务检索策略。
- vector store 不承担 agent prompt 拼装。
- service 不直接实现向量检索算法。
- memory 不应在 AI 未获明确要求时主动写入。

## 入口文件

- `MemoryDomainService.ts`
- `MemoryMutationService.ts`
- `MemoryQueryService.ts`
- `MemoryMaintenanceService.ts`
- `KnowledgeDomainService.ts`
- `KnowledgeIngestionService.ts`
- `KnowledgeMutationService.ts`
- `KnowledgeQueryService.ts`
- `KnowledgeMaintenanceService.ts`
- `storage/memory/**`
- `storage/knowledge/**`

## 主流程

```text
agent context / memory tool
  -> MemoryDomainService
  -> MemoryQueryService / MemoryMutationService
  -> MemoryRepository / MemoryVectorStore
```

```text
knowledge service / tool
  -> KnowledgeDomainService
  -> KnowledgeIngestionService / KnowledgeQueryService
  -> KnowledgeRepository / KnowledgeVectorStore
```

## 关键数据

- memory record
- memory chunk
- knowledge record
- knowledge file index
- embedding payload
- vector score / text score

## 扩展点

- 新增检索策略：放 domain query helper/service。
- 新增向量 schema：同步 vector helper、migration、tests。
- 新增 ingestion source：放 knowledge ingestion，再接 service/tool。

## 测试锚点

- `src/test/domain/memory/MemoryMutationService.test.ts`
- `src/test/domain/memory/MemoryQueryService.test.ts`
- `src/test/domain/memory/MemoryMaintenanceService.test.ts`
- `src/test/domain/memory/utils/MemoryQueryHelper.test.ts`
- `src/test/storage/memory/utils/MemoryVectorSchemaHelper.test.ts`
- knowledge 相关变更补 `src/test/domain/knowledge/**` 或 storage 测试。

## 常见风险

- 自动写 memory 违反用户授权边界。
- 文本检索分数和向量检索分数归一化语义混用。
- repository 做全量内存扫描会绕开 domain 策略。

## 文档同步触发点

修改 memory/knowledge 写入、检索、embedding、向量 schema、重建、ingestion 或 agent 注入策略时，同步本文档和相关专题文档。

