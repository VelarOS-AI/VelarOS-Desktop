import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type {
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  SessionLineageContext,
} from '@velaros/core/types'

import type { MemoryMergeDecision as SharedMemoryMergeDecision } from '../../memory/curation'
import type { VelaTool } from '../../Types'

const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
  MemoryKinds.FEEDBACK,
  MemoryKinds.REFERENCE,
])

interface SaveMemoryInput extends Record<string, unknown> {
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  workspaceRoot?: string
  taskKey?: string
  mergeWithMemoryId?: string
  upsertByTitle?: boolean
}

interface SearchMemoriesInput extends Record<string, unknown> {
  mode?: 'search' | 'browse' | 'entity' | 'profile'
  query?: string
  kind?: MemoryKind
  kinds?: MemoryKind[]
  entityName?: string
  entityType?: string
  limit?: number
  createdAfter?: string
  workspaceRoot?: string
  taskKey?: string
}

interface ArchiveMemoryInput extends Record<string, unknown> {
  id: string
  reason?: string
}

interface RichMemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  createdAt: number
  updatedAt: number
  score?: number
  snippet?: string
}

interface MemoryMergeDecision extends SharedMemoryMergeDecision {
  action: 'merged' | 'updated-by-title'
}

interface MemoryScope {
  workspaceRoot?: string
  taskKey?: string
}

type MemoryToolContext = Parameters<VelaTool<SaveMemoryInput>['execute']>[1]

export { memoryKindSchema }
export type {
  ArchiveMemoryInput,
  MemoryMergeDecision,
  MemoryRecord,
  MemoryScope,
  MemorySearchResult,
  MemoryToolContext,
  RichMemoryRecord,
  SaveMemoryInput,
  SearchMemoriesInput,
  SessionLineageContext,
}
