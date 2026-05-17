import { normalizeInline } from '@utils/tool/toolCallSummary.utils'
import type { MessageKey } from '@/i18n'

const log =
  typeof Log === 'undefined'
    ? { debug: (): void => undefined }
    : Log.tag('rich-output-render-model')

export interface SearchResultItem {
  title: string
  url: string
  content: string
  score?: number
  sourceId?: string
}

export interface MemoryItem {
  id: string
  kind: string
  title: string
  summary?: string
  content?: string
  source?: string
  tags?: string[]
  createdAt?: number
  updatedAt?: number
  score?: number
  snippet?: string
}

export interface GitCommitItem {
  hash: string
  shortHash: string
  authorName: string
  authorEmail?: string
  date: string
  subject: string
  refs?: string
}

export function readRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function readString(value: unknown): Nullable<string> {
  return typeof value === 'string' && !value.trim().isBlank ? value.trim() : null
}

export function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function compactText(text: string, maxLength: number): string {
  const normalized = normalizeInline(text)
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized
}

export function formatCount(count: Nullable<number>, fallback: number): string {
  return String(count ?? fallback)
}

export function formatBytes(value: Nullable<number>): Nullable<string> {
  if (value == null) {
    return null
  }

  if (value < 1024) {
    return `${value} B`
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`
  }

  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

export function formatDate(value: unknown, locale: string): Nullable<string> {
  const date =
    typeof value === 'number' ? new Date(value) : typeof value === 'string' ? new Date(value) : null

  if (!date || Number.isNaN(date.getTime())) {
    return null
  }

  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function getUrlHost(url: string): Nullable<string> {
  try {
    return new URL(url).hostname
  } catch (error) {
    log.debug('解析富输出 URL host 失败，隐藏 host 标签', {
      url,
      error: String(error),
    })
    return null
  }
}

export function normalizeSearchResultItems(
  resultsUnknown: unknown,
  untitledLabel: string
): SearchResultItem[] {
  return readArray(resultsUnknown)
    .map(readRecord)
    .filter((item): item is Record<string, unknown> => !!item)
    .map((item) => {
      const score = readNumber(item.score)
      const sourceId = readString(item.source_id)
      return {
        title: readString(item.title) ?? readString(item.url) ?? untitledLabel,
        url: readString(item.url) ?? '',
        content: readString(item.content) ?? '',
        ...(score != null ? { score } : {}),
        ...(sourceId != null ? { sourceId } : {}),
      }
    })
    .filter((item) => item.url || item.content)
}

export function readMemoryItems(result: Nullable<Record<string, unknown>>): MemoryItem[] {
  return readArray(result?.memories ?? result?.results)
    .map(readRecord)
    .filter((item): item is Record<string, unknown> => !!item)
    .map((item) => {
      const summary = readString(item.summary)
      const content = readString(item.content)
      const source = readString(item.source)
      const createdAt = readNumber(item.createdAt)
      const updatedAt = readNumber(item.updatedAt)
      const score = readNumber(item.score)
      const snippet = readString(item.snippet)
      return {
        id: readString(item.id) ?? '',
        kind: readString(item.kind) ?? 'memory',
        title: readString(item.title) ?? 'Memory',
        ...(summary != null ? { summary } : {}),
        ...(content != null ? { content } : {}),
        ...(source != null ? { source } : {}),
        tags: readArray(item.tags).filter((tag): tag is string => typeof tag === 'string'),
        ...(createdAt != null ? { createdAt } : {}),
        ...(updatedAt != null ? { updatedAt } : {}),
        ...(score != null ? { score } : {}),
        ...(snippet != null ? { snippet } : {}),
      }
    })
}

export function readGitCommits(result: Nullable<Record<string, unknown>>): GitCommitItem[] {
  return readArray(result?.commits)
    .map(readRecord)
    .filter((item): item is Record<string, unknown> => !!item)
    .map((item) => {
      const authorEmail = readString(item.authorEmail)
      const refs = readString(item.refs)
      return {
        hash: readString(item.hash) ?? '',
        shortHash: readString(item.shortHash) ?? readString(item.hash)?.slice(0, 7) ?? '',
        authorName: readString(item.authorName) ?? '',
        ...(authorEmail != null ? { authorEmail } : {}),
        date: readString(item.date) ?? '',
        subject: readString(item.subject) ?? '',
        ...(refs != null ? { refs } : {}),
      }
    })
}

export function getMemoryTitle(toolName: string, t: (key: MessageKey) => string): string {
  switch (toolName) {
    case 'browse_memory':
      return t('chat.richMemoryBrowseTitle')
    case 'lookup_entity':
      return t('chat.richMemoryEntityTitle')
    case 'get_user_profile':
      return t('chat.richUserProfileTitle')
    case 'recall_memory':
    default:
      return t('chat.richMemoryRecallTitle')
  }
}
