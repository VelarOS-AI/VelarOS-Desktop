import type {
  JsonObject,
  MemoryIndexStatus,
  MemoryKind,
  MemoryScopeOptions,
  MemoryReindexOptions,
  MemoryRecord,
} from '@shared/types'
import type { ChatProviderId } from '@shared/types'

export interface MemoryRow {
  id: string
  kind: string
  title: string
  summary: string
  content: string
  source: string
  tags_json: string
  metadata_json: string
  index_status: string
  index_error: string
  chunk_count: number
  index_text_hash: string
  embedding_provider: string
  embedding_model: string
  archived: number
  created_at: number
  updated_at: number
  last_accessed_at: number
}

export interface MemoryChunkRecord {
  id: string
  memoryId: string
  chunkIndex: number
  content: string
  embedding: number[]
  embeddingModel: string
  embeddingDimensions: number
  createdAt: number
  updatedAt: number
}

export interface TextSearchRow {
  memory_id: string
  title: string
  summary: string
  content: string
  tags: string
  rank: number
}

export interface MemoryIndexStatusCountRow {
  index_status: string
  count: number
}

type SqlParam = string | number | bigint | Uint8Array | null

interface MemoryEmbeddingRuntimeSelection {
  provider: ChatProviderId
  model: string
}

class MemoryRepositoryHelper {
  serializeJson(value: unknown): string {
    return JSON.stringify(value)
  }

  buildSearchTagsText(tags: string[]): string {
    return tags
      .map((tag) => tag.trim())
      .filter((tag) => !tag.isBlank)
      .join(' ')
  }

  mapMemoryRow(row: MemoryRow): MemoryRecord {
    return {
      id: row.id,
      kind: row.kind as MemoryKind,
      title: row.title,
      summary: row.summary,
      content: row.content,
      source: row.source,
      tags: this.parseJson<string[]>(row.tags_json, []),
      metadata: this.parseJson<JsonObject>(row.metadata_json, {}),
      indexStatus: row.index_status as MemoryIndexStatus,
      indexError: row.index_error,
      chunkCount: row.chunk_count,
      indexTextHash: row.index_text_hash ?? '',
      embeddingProvider: (row.embedding_provider ?? '') as ChatProviderId | '',
      embeddingModel: row.embedding_model ?? '',
      archived: row.archived === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastAccessedAt: row.last_accessed_at,
    }
  }

  buildMemoryScopeWhereClause(
    options: MemoryScopeOptions,
    alias?: string,
  ): { sql: string; params: SqlParam[] } {
    const prefix = alias?.trim() ? `${alias.trim()}.` : ''
    const filters: string[] = [options.includeArchived ? '1 = 1' : `${prefix}archived = 0`]
    const params: SqlParam[] = []

    const kindWhere = this.buildKindWhereClause(options.kinds, `${prefix}kind`)
    if (!kindWhere.sql.isBlank) {
      filters.push(kindWhere.sql.replace(/^ AND /, ''))
      params.push(...kindWhere.params)
    }

    if (typeof options.source === 'string' && !options.source.isBlank) {
      filters.push(`${prefix}source = ?`)
      params.push(options.source.trim())
    }

    if (typeof options.workspaceRoot === 'string' && !options.workspaceRoot.isBlank) {
      filters.push(`json_extract(${prefix}metadata_json, '$.workspaceRoot') = ?`)
      params.push(options.workspaceRoot.trim())
    }

    if (typeof options.taskKey === 'string' && !options.taskKey.isBlank) {
      filters.push(`json_extract(${prefix}metadata_json, '$.taskKey') = ?`)
      params.push(options.taskKey.trim())
    }

    if (typeof options.createdAfter === 'number' && options.createdAfter > 0) {
      filters.push(`${prefix}created_at > ?`)
      params.push(options.createdAfter)
    }

    return {
      sql: `WHERE ${filters.join(' AND ')}`,
      params,
    }
  }

  buildKindWhereClause(
    kinds: MemoryKind[] | undefined,
    column: string = 'kind',
  ): { sql: string; params: SqlParam[] } {
    if (!kinds || kinds.isEmpty) {
      return { sql: '', params: [] }
    }

    const placeholders = kinds.map(() => '?').join(', ')
    return {
      sql: ` AND ${column} IN (${placeholders})`,
      params: [...kinds],
    }
  }

  buildIndexStatusWhereClause(
    statuses: MemoryIndexStatus[] | undefined,
    column: string = 'index_status',
  ): { sql: string; params: SqlParam[] } {
    if (!statuses || statuses.isEmpty) {
      return { sql: '', params: [] }
    }

    const placeholders = statuses.map(() => '?').join(', ')
    return {
      sql: ` AND ${column} IN (${placeholders})`,
      params: [...statuses],
    }
  }

  buildMemoryReindexQuery(
    options: MemoryReindexOptions,
    runtime: MemoryEmbeddingRuntimeSelection | null = null,
  ): { sql: string; params: SqlParam[] } {
    const scopeWhere = this.buildMemoryScopeWhereClause({
      includeArchived: options.includeArchived,
    })
    const filters: string[] = [scopeWhere.sql.replace(/^WHERE /, '')]
    const params: SqlParam[] = [...scopeWhere.params]

    if (options.ids && !options.ids.isEmpty) {
      filters.push(`id IN (${options.ids.map(() => '?').join(', ')})`)
      params.push(...options.ids)
    }

    const candidateFilters: string[] = []
    const statusWhere = this.buildIndexStatusWhereClause(options.statuses)
    if (!statusWhere.sql.isBlank) {
      candidateFilters.push(statusWhere.sql.replace(/^ AND /, ''))
      params.push(...statusWhere.params)
    }

    if ((options.includeOutdated ?? false) && runtime) {
      candidateFilters.push(
        `(index_status = ? AND (embedding_provider <> ? OR embedding_model <> ? OR index_text_hash = ''))`
      )
      params.push('ready', runtime.provider, runtime.model)
    }

    if (candidateFilters.length) {
      filters.push(`(${candidateFilters.join(' OR ')})`)
    }

    const sql = `
      SELECT * FROM memories
      WHERE ${filters.join(' AND ')}
      ORDER BY updated_at DESC
      LIMIT ?
    `

    params.push(options.limit ?? 50)

    return { sql, params }
  }

  sanitizeFtsQuery(query: string): string {
    const normalized = query
      .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
      .trim()

    if (normalized.isBlank) {
      return ''
    }

    return normalized
      .split(/\s+/)
      .filter((term) => !term.isBlank)
      .map((term) => `"${term.replaceAll('"', '""')}"`)
      .join(' OR ')
  }

  parseEmbedding(raw: string): number[] {
    return this.parseJson<number[]>(raw, [])
  }

  private parseJson<T>(raw: string, fallback: T): T {
    if (raw.isBlank) {
      return fallback
    }

    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }
}

export { MemoryRepositoryHelper }
