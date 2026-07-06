import { isMemoryKind, MemoryKinds } from '@velaros/core/constants/storage'
import { logRuntime } from '@velaros/core/logger'
import { GLOBAL_MEMORY_SCOPE } from '@velaros/core/memory/memoryScope'
import type {
  JsonObject,
  MemoryIndexStatus,
  MemoryKind,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryScopeOptions,
  SessionLineageContext,
} from '@velaros/core/types'
import type { ChatProviderId } from '@velaros/core/types'
import { normalizeSessionLineageIdList } from '@velaros/core/utils/sessionLineage'

const log = logRuntime.tag('MemoryRepositoryRows')

/** SQLite memories 表的一行，字段名保持数据库 snake_case。 */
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

/** SQLite memory_chunks 表中的 chunk 元数据。 */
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

/** FTS 搜索返回的候选行。 */
export interface TextSearchRow {
  memory_id: string
  title: string
  summary: string
  content: string
  tags: string
  rank: number
}

/** 按索引状态聚合的统计行。 */
export interface MemoryIndexStatusCountRow {
  index_status: string
  count: number
}

type SqlParam = Nullable<string | number | bigint | Uint8Array>

/** 用于判断索引是否与当前 embedding runtime 匹配。 */
interface MemoryEmbeddingRuntimeSelection {
  provider: ChatProviderId
  model: string
}

/**
 * 记忆 SQLite 仓库辅助方法。
 *
 * 这里集中处理 JSON 序列化、数据库行映射和动态 SQL 片段拼装，
 * 让 MemoryRepo 保持在“执行查询”的层次。
 */
export class MemoryRows {
  /** 序列化 JSON 字段。 */
  public serializeJson(value: unknown): string {
    return JSON.stringify(value)
  }

  /** 把标签转为 FTS 可索引文本。 */
  public buildSearchTagsText(tags: string[]): string {
    return tags
      .map((tag) => tag.trim())
      .filter((tag) => !tag.isBlank)
      .join(' ')
  }

  /** 将 SQLite 行映射成领域层 MemoryRecord。 */
  public mapMemoryRow(row: MemoryRow): MemoryRecord {
    const kind: MemoryKind = isMemoryKind(row.kind) ? row.kind : MemoryKinds.FACT

    return {
      id: row.id,
      kind,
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

  /** 构造通用记忆范围过滤条件。 */
  public buildMemoryScopeWhereClause(
    options: MemoryScopeOptions,
    alias?: string
  ): { sql: string; params: SqlParam[] } {
    const prefix = alias?.trim() ? `${alias.trim()}.` : ''
    let archivedClause: string
    if (options.archivedOnly) {
      archivedClause = `${prefix}archived = 1`
    } else if (options.includeArchived) {
      archivedClause = '1 = 1'
    } else {
      archivedClause = `${prefix}archived = 0`
    }
    const filters: string[] = [archivedClause]
    const params: SqlParam[] = []

    const kindWhere = this.buildKindWhereClause(options.kinds, `${prefix}kind`)
    if (!kindWhere.sql.isBlank) {
      filters.push(kindWhere.sql.replace(/^ AND /, ''))
      params.push(...kindWhere.params)
    }

    if (isNonBlankString(options.source)) {
      filters.push(`${prefix}source = ?`)
      params.push(options.source.trim())
    }

    if (isNonBlankString(options.workspaceRoot)) {
      // workspaceRoot/taskKey 存在 metadata_json 中，用 json_extract 做精确过滤。
      filters.push(`json_extract(${prefix}metadata_json, '$.workspaceRoot') = ?`)
      params.push(options.workspaceRoot.trim())
    }

    if (isNonBlankString(options.scope)) {
      // 空间作用域：命中当前空间 scope 或 global 的记忆可见。
      filters.push(
        `(json_extract(${prefix}metadata_json, '$.scope') = ? OR json_extract(${prefix}metadata_json, '$.scope') = ?)`
      )
      params.push(options.scope.trim(), GLOBAL_MEMORY_SCOPE)
    }

    const folderSessionIds = (options.sourceSessionIds ?? [])
      .map((id) => id.trim())
      .filter((id) => !!id)
    if (folderSessionIds.length > 0) {
      // 文件夹作用域：本文件夹成员产出（sourceSessionId ∈ 会话集）+ 全局类型可见。
      const placeholders = folderSessionIds.map(() => '?').join(', ')
      filters.push(
        `(json_extract(${prefix}metadata_json, '$.scope') = ? OR json_extract(${prefix}metadata_json, '$.sourceSessionId') IN (${placeholders}))`
      )
      params.push(GLOBAL_MEMORY_SCOPE, ...folderSessionIds)
    }

    if (isNonBlankString(options.taskKey)) {
      filters.push(`json_extract(${prefix}metadata_json, '$.taskKey') = ?`)
      params.push(options.taskKey.trim())
    }

    if (isPositiveNumber(options.createdAfter)) {
      filters.push(`${prefix}created_at > ?`)
      params.push(options.createdAfter)
    }

    const lineageWhere = this.buildSessionLineageWhereClause(options.sessionLineage, prefix)
    if (!lineageWhere.sql.isBlank) {
      filters.push(lineageWhere.sql)
      params.push(...lineageWhere.params)
    }

    return {
      // 始终返回 WHERE，方便调用方继续拼 AND 条件。
      sql: `WHERE ${filters.join(' AND ')}`,
      params,
    }
  }

  /** 构造 kind IN (...) 条件。 */
  public buildKindWhereClause(
    kinds: MemoryKind[] | undefined,
    column = 'kind'
  ): { sql: string; params: SqlParam[] } {
    if (!kinds || kinds.isEmpty) return { sql: '', params: [] }

    const placeholders = kinds.map(() => '?').join(', ')
    return {
      sql: ` AND ${column} IN (${placeholders})`,
      params: [...kinds],
    }
  }

  /** 构造 index_status IN (...) 条件。 */
  public buildIndexStatusWhereClause(
    statuses: MemoryIndexStatus[] | undefined,
    column = 'index_status'
  ): { sql: string; params: SqlParam[] } {
    if (!statuses || statuses.isEmpty) return { sql: '', params: [] }

    const placeholders = statuses.map(() => '?').join(', ')
    return {
      sql: ` AND ${column} IN (${placeholders})`,
      params: [...statuses],
    }
  }

  private buildSessionLineageWhereClause(
    lineage: LooseOptional<SessionLineageContext>,
    prefix: string
  ): { sql: string; params: SqlParam[] } {
    const sessionId = lineage?.sessionId?.trim()
    if (!lineage || !sessionId) return { sql: '', params: [] }

    const visibleBranchIds = normalizeSessionLineageIdList(
      lineage.visibleBranchIds,
      lineage.activeBranchId
    )
    const cutoffTimestamp = numberOrNull(lineage.cutoffTimestamp)
    const metadata = `${prefix}metadata_json`
    const sameSessionClause = `(
      json_extract(${metadata}, '$.sourceSessionId') = ?
      OR (
        json_extract(${metadata}, '$.sourceSessionId') IS NULL
        AND json_extract(${metadata}, '$.sessionId') = ?
      )
    )`
    const params: SqlParam[] = [sessionId, sessionId]
    const branchClause = visibleBranchIds.isEmpty
      ? '1 = 1'
      : `(
        json_extract(${metadata}, '$.sessionLineage.branchId') IS NULL
        OR json_extract(${metadata}, '$.sessionLineage.branchId') IN (${visibleBranchIds
          .map(() => '?')
          .join(', ')})
      )`
    if (!visibleBranchIds.isEmpty) params.push(...visibleBranchIds)

    const cutoffClause = isPositiveNumber(cutoffTimestamp)
      ? `MAX(${prefix}created_at, ${prefix}updated_at) <= ?`
      : '1 = 1'
    if (isPositiveNumber(cutoffTimestamp)) params.push(cutoffTimestamp)

    return {
      sql: `(
        NOT ${sameSessionClause}
        OR json_extract(${metadata}, '$.sessionLineage.schemaVersion') IS NULL
        OR (${branchClause} AND ${cutoffClause})
      )`,
      params,
    }
  }

  /** 构造重建索引候选查询。 */
  public buildMemoryReindexQuery(
    options: MemoryReindexOptions,
    runtime: Nullable<MemoryEmbeddingRuntimeSelection> = null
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

    if (!!options.includeOutdated && runtime) {
      // runtime 变化或历史 hash 缺失时，即使状态是 ready 也需要重建索引。
      candidateFilters.push(
        `(index_status = ? AND (embedding_provider <> ? OR embedding_model <> ? OR index_text_hash = ''))`
      )
      params.push('ready', runtime.provider, runtime.model)
    }

    if (!candidateFilters.isEmpty) {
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

  /** 将用户输入转为 SQLite FTS MATCH 的安全查询表达式。 */
  public sanitizeFtsQuery(query: string): string {
    const normalized = query.replace(/[^\p{L}\p{N}\s_-]/gu, ' ').trim()

    if (normalized.isBlank) return ''

    return (
      normalized
        .split(/\s+/)
        .filter((term) => !term.isBlank)
        // 每个 term 单独加引号并用 OR 连接，避免特殊字符破坏 FTS 查询语法。
        .map((term) => `"${term.replaceAll('"', '""')}"`)
        .join(' OR ')
    )
  }

  /** 兼容读取旧版本 SQLite 中保存的 embedding JSON。 */
  public parseEmbedding(raw: string): number[] {
    return this.parseJson<number[]>(raw, [])
  }

  /** 安全解析 JSON，坏数据时返回 fallback，避免单条损坏记录拖垮整个列表。 */
  private parseJson<T>(raw: string, fallback: T): T {
    if (raw.isBlank) return fallback

    try {
      return JSON.parse(raw) as T
    } catch (error) {
      log.debug('解析 memory JSON 字段失败，使用 fallback', {
        error: String(error),
      })
      return fallback
    }
  }
}
