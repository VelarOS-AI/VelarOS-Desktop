import type {
  MemoryIndexStatuses,
  MemoryKinds,
  MemoryMatchTypes,
  MemoryPromotionMetaSchemaVersion,
  MemoryPromotionState,
} from '@velaros/core/constants/storage'
import type { SerializedError } from '@velaros/core/error'

import type { ScheduledTaskProposal } from './scheduledTask'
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
  /** 为真时只取已归档记忆，优先级高于默认活跃过滤和包含归档开关。 */
  archivedOnly?: boolean
  source?: string
  workspaceRoot?: string
  workspaceContextId?: LooseOptional<string>
  taskKey?: string
  createdAfter?: number
  sessionLineage?: SessionLineageContext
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
  workspaceContextId?: string
  userMessageId: string
  assistantMessageId: string
  sourceMessageIds?: string[]
  question: string
  answer: string
  targetKind?: MemoryKind
  workspaceRoot?: string
  trigger?: 'manual' | 'model'
  conversationMessageCount?: number
  conversationTurnCount?: number
  sessionLineage?: SessionLineageContext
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
    'sessionId' | 'workspaceContextId' | 'userMessageId' | 'assistantMessageId'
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

/**
 * 模型在对话中提议创建定时任务的可编辑确认卡区块。
 *
 * 由 `propose_scheduled_task` 工具结果经 notice 通道转成；渲染层用我方稳定表单控件
 * 渲染卡片，用户复核/修改后确认才真正创建任务。
 */
export interface ScheduledTaskProposalBlock {
  type: 'scheduled-task-proposal'
  proposal: ScheduledTaskProposal
}

export interface MemoryDeleteAfterCheckpointInput {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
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

/**
 * 当前会话可见历史的分支/检查点血缘。
 *
 * 用于非破坏式时间旅行后过滤“同一 session 旧未来”产生的记忆；跨 session 或老数据缺少该元数据时保持可见。
 */
export interface SessionLineageContext {
  sessionId: string
  activeBranchId?: LooseOptional<string>
  visibleBranchIds?: string[]
  activeCheckpointId?: LooseOptional<string>
  cutoffTimestamp?: LooseOptional<number>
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
