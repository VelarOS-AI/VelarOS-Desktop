import { MemoryIndexStatuses, MemoryKinds, MemoryMatchTypes } from '@shared/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@shared/types'
import type { MessageKey } from '@/i18n'

const log = globalThis.Log != null ? globalThis.Log.tag('memory-view-models') : null

export type MemoryFilterKind = 'all' | MemoryKind

/** UI filter for list/search archive visibility — mapped to IPC MemoryScopeOptions. */
export type MemoryArchiveVisibilityFilter = 'active' | 'all' | 'archived'

export type MemoryListItem = MemoryRecord &
  Partial<Pick<MemorySearchResult, 'score' | 'matchType' | 'snippet'>>

export interface MemoryDraft {
  id?: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tagsText: string
  metadataText: string
}

export interface MemoryFeedback {
  tone: 'default' | 'success' | 'error'
  message: Nullable<string>
}

export const DefaultMemoryFeedback: MemoryFeedback = {
  tone: 'default',
  message: null,
}

export const KIND_KEYS: Record<MemoryKind, MessageKey> = {
  [MemoryKinds.SESSION]: 'memory.kindSession',
  [MemoryKinds.USER]: 'memory.kindUser',
  [MemoryKinds.PROJECT]: 'memory.kindProject',
  [MemoryKinds.TASK]: 'memory.kindTask',
}

export const STATUS_KEYS: Record<MemoryRecord['indexStatus'], MessageKey> = {
  [MemoryIndexStatuses.PENDING]: 'memory.statusPending',
  [MemoryIndexStatuses.READY]: 'memory.statusReady',
  [MemoryIndexStatuses.PARTIAL]: 'memory.statusPartial',
  [MemoryIndexStatuses.FAILED]: 'memory.statusFailed',
}

export const MATCH_KEYS: Record<MemorySearchResult['matchType'], MessageKey> = {
  [MemoryMatchTypes.RECENT]: 'memory.matchRecent',
  [MemoryMatchTypes.TEXT]: 'memory.matchText',
  [MemoryMatchTypes.VECTOR]: 'memory.matchVector',
  [MemoryMatchTypes.HYBRID]: 'memory.matchHybrid',
}

export function createDraft(memory?: LooseOptional<MemoryRecord>): MemoryDraft {
  return {
    id: memory?.id,
    kind: memory?.kind ?? MemoryKinds.USER,
    title: memory?.title ?? '',
    summary: memory?.summary ?? '',
    content: memory?.content ?? '',
    source: memory?.source ?? '',
    tagsText: memory?.tags.join(', ') ?? '',
    metadataText: JSON.stringify(memory?.metadata ?? {}, null, 2),
  }
}

export function formatDateTime(locale: string, timestamp: number): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

export function formatScore(score?: number): Nullable<string> {
  if (typeof score !== 'number' || Number.isNaN(score)) {
    return null
  }

  return `${Math.round(score * 100)}%`
}

export function getStatusBadgeVariant(
  status: MemoryRecord['indexStatus']
): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case MemoryIndexStatuses.READY:
      return 'default'
    case MemoryIndexStatuses.PARTIAL:
      return 'secondary'
    case MemoryIndexStatuses.FAILED:
      return 'destructive'
    default:
      return 'outline'
  }
}

export function parseTags(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((value) => !!value)
}

export function parseMetadata(value: string): Nullable<Record<string, unknown>> {
  if (value.trim().isEmpty) {
    return {}
  }

  try {
    const parsed = JSON.parse(value)
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
      return null
    }

    return parsed as Record<string, unknown>
  } catch (error) {
    log?.debug('解析 memory metadata 失败，按无效 metadata 处理', {
      error: String(error),
    })
    return null
  }
}
