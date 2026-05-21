import type {
  MemoryIndexStatuses,
  MemoryKinds,
  MemoryMatchTypes,
  MemoryPromotionMetaSchemaVersion,
  MemoryPromotionState,
} from '@velaros/core/constants/storage'
import type { SerializedError } from '@velaros/core/error'

import type { ChatProviderId } from './system'

export type JsonObject = Record<string, unknown>

export type MemoryKind = (typeof MemoryKinds)[keyof typeof MemoryKinds]
export type MemoryIndexStatus = (typeof MemoryIndexStatuses)[keyof typeof MemoryIndexStatuses]
export type MemoryMatchType = (typeof MemoryMatchTypes)[keyof typeof MemoryMatchTypes]

/** v2 迁移写入 metadata：曾错误标为 knowledge 的记忆行审计信息。 */
export interface MemoryClassificationMeta {
  schemaVersion: 2
  priorKind: 'knowledge'
  normalizedReason: 'has_workspace' | 'no_workspace'
  normalizedAt: number
}

/**
 * 显式沉淀契约：存于 `MemoryRecord.metadata.memoryPromotion`。
 *
 * - `knowledgeDocumentIds` 对应 **Knowledge 域** `KnowledgeRecord.id`（非文件路径）。
 * - `state = linked | superseded` 时 **必须** 提供至少一个文档 id；`none | candidate` 时 **必须** 为空数组。
 * - `workspaceRoot` 可选，用于与 `project`/`task` 记忆的作用域做一致性校验（写入方负责）。
 */
export interface MemoryPromotionMeta {
  schemaVersion: MemoryPromotionMetaSchemaVersion
  state: MemoryPromotionState
  knowledgeDocumentIds: string[]
  workspaceRoot?: string
  updatedAt?: number
  note?: string
}

export interface MemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  metadata: JsonObject
  indexStatus: MemoryIndexStatus
  indexError: string
  chunkCount: number
  indexTextHash: string
  embeddingProvider: ChatProviderId | ''
  embeddingModel: string
  archived: boolean
  createdAt: number
  updatedAt: number
  lastAccessedAt: number
}

export interface MemoryScopeOptions {
  kinds?: MemoryKind[]
  includeArchived?: boolean
  /** When true, only archived memories. Takes precedence over the default active-only filter and over includeArchived. */
  archivedOnly?: boolean
  source?: string
  workspaceRoot?: string
  taskKey?: string
  createdAfter?: number
}

export interface MemoryUpsertInput {
  id?: string
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: JsonObject
}

export interface MemoryCreateFromChatQaInput {
  sessionId: string
  userMessageId: string
  assistantMessageId: string
  question: string
  answer: string
  trigger?: 'manual' | 'model'
  conversationMessageCount?: number
  conversationTurnCount?: number
}

export interface MemoryCreateFromChatQaResult {
  memory?: MemoryRecord
  skipped?: boolean
  skipReason?: string
}

export interface MemoryCreateFromChatQaBackgroundResult {
  jobId: string
}

export interface MemoryBackgroundJobFinishedEvent {
  jobId: string
  kind: 'chat-qa'
  input: Pick<
    MemoryCreateFromChatQaInput,
    'sessionId' | 'userMessageId' | 'assistantMessageId'
  >
  trigger: 'manual' | 'model'
  ok: boolean
  memory?: MemoryRecord
  skipped?: boolean
  skipReason?: string
  error?: SerializedError
  completedAt: number
}

export interface MemorySaveCardBlock {
  type: 'memory-save-card'
  jobId: string
  trigger: 'manual' | 'model'
  savedAt: number
  memory: Pick<
    MemoryRecord,
    'id' | 'kind' | 'title' | 'summary' | 'source' | 'tags' | 'updatedAt'
  >
}

export interface MemoryDeleteAfterCheckpointInput {
  sessionId: string
  cutoffTimestamp: number
}

export interface MemoryDeleteAfterCheckpointResult {
  deleted: number
  memoryIds: string[]
}

export interface MemoryListOptions extends MemoryScopeOptions {
  limit?: number
}

export interface MemorySearchOptions extends MemoryScopeOptions {
  limit?: number
}

export interface MemorySearchResult extends MemoryRecord {
  score: number
  matchType: MemoryMatchType
  snippet: string
}

export interface MemoryVectorIndexInfo {
  name: string
  type: string
  columns: string[]
}

export interface MemoryVectorStoreStats {
  path: string
  tableName: string
  rowCount: number
  dimensions: Nullable<number>
  pendingOptimizeWrites: number
  indices: MemoryVectorIndexInfo[]
}

export interface MemoryDiagnostics {
  totalMemories: number
  activeMemories: number
  archivedMemories: number
  pendingMemories: number
  readyMemories: number
  partialMemories: number
  failedMemories: number
  totalChunks: number
  vectorStore: MemoryVectorStoreStats
}

export interface MemoryReindexOptions {
  ids?: string[]
  statuses?: MemoryIndexStatus[]
  limit?: number
  includeArchived?: boolean
  includeOutdated?: boolean
}

export interface MemoryReindexFailure {
  memoryId: string
  message: string
}

export interface MemoryReindexResult {
  requested: number
  succeeded: number
  failed: number
  failures: MemoryReindexFailure[]
}

export interface MemoryOptimizeResult {
  optimized: boolean
  fragmentsRemoved: number
  fragmentsAdded: number
  oldVersionsRemoved: number
  bytesRemoved: number
}
