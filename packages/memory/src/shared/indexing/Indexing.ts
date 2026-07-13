import { createHash } from 'node:crypto'

import { MemoryIndexStatuses } from '@velaros/core/constants/storage'
import type { ChatProviderId, KnowledgeIndexStatus } from '@velaros/core/types'

interface EmbeddingRuntimeIdentity {
  provider: ChatProviderId
  model: string
}

interface IndexedRecordIdentity {
  indexStatus: KnowledgeIndexStatus
  chunkCount: number
  indexTextHash: string
  embeddingProvider: string
  embeddingModel: string
  archived?: boolean
}

function buildIndexTextHash(indexSource: string): string {
  return createHash('sha1').update(indexSource).digest('hex')
}

function canReuseReadyEmbeddingIndex(
  existing: IndexedRecordIdentity,
  indexTextHash: string,
  embeddingRuntime: EmbeddingRuntimeIdentity,
  options: { rejectArchived?: boolean } = {}
): boolean {
  return (
    existing.indexStatus === MemoryIndexStatuses.READY &&
    (!options.rejectArchived || !existing.archived) &&
    existing.chunkCount > 0 &&
    existing.indexTextHash === indexTextHash &&
    existing.embeddingProvider === embeddingRuntime.provider &&
    existing.embeddingModel === embeddingRuntime.model
  )
}

export { buildIndexTextHash, canReuseReadyEmbeddingIndex }
export type { EmbeddingRuntimeIdentity, IndexedRecordIdentity }
