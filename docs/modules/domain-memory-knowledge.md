# Memory / Knowledge Domain

## 记忆 kind 模型（企业级分层）

- **Memory** 只使用四种作用域：`session` → `task` → `project` → `user`（由近及远、由短及长）。
- **Knowledge** 是独立域：工作区文档 ingestion、向量检索、与 agent「知识工具」对应；**不再**使用已废弃的 `memory.kind = knowledge`。
- 历史数据库中曾为 `knowledge` 的行由迁移 `Migration002MemoryKindScopeNormalization` 归一化到 `project`（有 `metadata.workspaceRoot`）或 `user`，并在 `metadata.memoryClassification` 写入审计字段（见 `MemoryClassificationMeta`）；同时将 `index_status` 置为 `pending`，便于后续向量索引与 SQLite 一致（用户可在设置中批量重建索引）。

## 记忆 metadata 显式契约

与 `kind` 正交的两类结构化字段（均挂在 `MemoryRecord.metadata`）：

| 键 | TypeScript | 用途 |
| --- | --- | --- |
| `memoryClassification` | `MemoryClassificationMeta` | 仅迁移审计：旧 `knowledge` kind 归一化记录。 |
| `memoryPromotion` | `MemoryPromotionMeta` | **沉淀生命周期**：是否已关联知识库文档、是否已被文档取代等。 |

### `memoryPromotion`（`schemaVersion: 1`）

- **`state`**：`none` \| `candidate` \| `linked` \| `superseded`（常量见 `MemoryPromotionStates`）。
- **`knowledgeDocumentIds`**：`KnowledgeRecord.id` 列表（**非**文件路径）；`linked` / `superseded` 时至少一条；`none` / `candidate` 时必须为空数组。
- **可选**：`workspaceRoot`（与项目/任务记忆作用域交叉校验用）、`updatedAt`（epoch ms）、`note`（短说明）。

解析与写入归一化请使用 `@shared/memory/memoryMetadataContract`：`parseMemoryPromotionMeta`、`normalizeMemoryPromotionMetaForWrite`、`withMemoryPromotionMetadata`。

示例：

```json
{
  "workspaceRoot": "/abs/repo",
  "memoryPromotion": {
    "schemaVersion": 1,
    "state": "linked",
    "knowledgeDocumentIds": ["kn-doc-7a2c"],
    "updatedAt": 1710000000000,
    "note": "结论已写入 architecture.md 并由知识库索引"
  }
}
```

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

- memory record（`kind` 仅限四作用域）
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

