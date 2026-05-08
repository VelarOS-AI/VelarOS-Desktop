import type { MemoryIndexStatuses, MemoryKinds, MemoryMatchTypes } from '@shared/constants/storage'
import type { SerializedError } from '@shared/error'
import type { ChatProviderId } from './system'

export type JsonObject = Record<string, unknown>

export type MemoryKind = (typeof MemoryKinds)[keyof typeof MemoryKinds]
export type MemoryIndexStatus = (typeof MemoryIndexStatuses)[keyof typeof MemoryIndexStatuses]
export type MemoryMatchType = (typeof MemoryMatchTypes)[keyof typeof MemoryMatchTypes]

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
  dimensions: number | null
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
