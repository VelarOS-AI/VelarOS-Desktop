import BetterSqlite3 from 'better-sqlite3'
import type {
  MemoryIndexStatus,
  MemoryDiagnostics,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemoryReindexOptions,
} from '@shared/types'
import { MemoryConfig, MemoryKinds, MemoryIndexStatuses } from '@shared/constants/storage'
import type { ChatProviderId } from '@shared/types'
import { databaseManager } from '../core/Database'
import {
  MemoryIndexStatusCountRow,
  MemoryChunkRecord,
  MemoryRepositoryHelper,
  MemoryRow,
  TextSearchRow,
} from './utils/MemoryRepositoryHelper'
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/**
 * 记忆 SQLite 仓库。
 *
 * 保存记忆元数据、chunk 元数据和 FTS 文本索引；向量数据不保存在 SQLite，
 * 只保留 chunk 与 embedding runtime 信息，真实向量由 MemoryVectorStore 管理。
 */
class MemoryRepository {
  constructor(private readonly memoryRepositoryHelper: MemoryRepositoryHelper) {}

  /** 获取 SQLite 数据库实例；由 DatabaseManager 统一负责连接生命周期。 */
  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  /** 执行同步事务，用来保证同一次写入里的主表、FTS、chunk 表状态一致。 */
  private runInTransaction(fn: () => void): void {
    this.db.transaction(fn)()
  }

  /**
   * 写入或更新记忆。
   *
   * 同一事务内同步更新 memories 表和 FTS 表，保证文本搜索不会读到旧内容。
   */
  upsertMemory(record: MemoryRecord): void {
    const statement = this.db.prepare(`
      INSERT INTO memories (
        id, kind, title, summary, content, source, tags_json, metadata_json,
        index_status, index_error, chunk_count, index_text_hash, embedding_provider,
        embedding_model, archived, created_at, updated_at, last_accessed_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        kind = excluded.kind,
        title = excluded.title,
        summary = excluded.summary,
        content = excluded.content,
        source = excluded.source,
        tags_json = excluded.tags_json,
        metadata_json = excluded.metadata_json,
        index_status = excluded.index_status,
        index_error = excluded.index_error,
        chunk_count = excluded.chunk_count,
        index_text_hash = excluded.index_text_hash,
        embedding_provider = excluded.embedding_provider,
        embedding_model = excluded.embedding_model,
        archived = excluded.archived,
        updated_at = excluded.updated_at,
        last_accessed_at = excluded.last_accessed_at
    `)

    const deleteSearchDocument = this.db.prepare(`
      DELETE FROM memory_search_fts
      WHERE memory_id = ?
    `)
    const insertSearchDocument = this.db.prepare(`
      INSERT INTO memory_search_fts (
        memory_id, title, summary, content, tags
      ) VALUES (?, ?, ?, ?, ?)
    `)

    this.runInTransaction(() => {
      // memories 是记忆事实来源；upsert 后再刷新 FTS 文档，避免搜索命中旧标题或旧正文。
      statement.run(
        record.id,
        record.kind,
        record.title,
        record.summary,
        record.content,
        record.source,
        this.memoryRepositoryHelper.serializeJson(record.tags),
        this.memoryRepositoryHelper.serializeJson(record.metadata),
        record.indexStatus,
        record.indexError,
        record.chunkCount,
        record.indexTextHash,
        record.embeddingProvider,
        record.embeddingModel,
        record.archived ? 1 : 0,
        record.createdAt,
        record.updatedAt,
        record.lastAccessedAt
      )

      // SQLite FTS 不跟随 memories 自动更新，这里用 delete + insert 明确替换全文索引文档。
      deleteSearchDocument.run(record.id)
      insertSearchDocument.run(
        record.id,
        record.title,
        record.summary,
        record.content,
        this.memoryRepositoryHelper.buildSearchTagsText(record.tags)
      )
    })
  }

  /** 按 id 查询记忆。 */
  findMemoryById(id: string): MemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ? LIMIT 1').get(id) as
      | MemoryRow
      | undefined

    return row ? this.memoryRepositoryHelper.mapMemoryRow(row) : null
  }

  /** 批量查询记忆，并按入参 id 顺序返回。 */
  findMemoriesByIds(ids: string[]): MemoryRecord[] {
    if (ids.isEmpty) return []

    // 先一次性查出所有行，再用 Map 恢复调用方传入的 id 顺序。
    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.db
      .prepare(`SELECT * FROM memories WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as MemoryRow[]

    const rowMap = new Map(
      rows.map((row) => [row.id, this.memoryRepositoryHelper.mapMemoryRow(row)])
    )
    return ids.map((id) => rowMap.get(id)).compact()
  }

  /** 列出记忆，按访问/更新时间倒序。 */
  listMemories(options: MemoryListOptions): MemoryRecord[] {
    const scopeWhere = this.memoryRepositoryHelper.buildMemoryScopeWhereClause(options)
    const sql = `
      SELECT * FROM memories
      ${scopeWhere.sql}
      ORDER BY MAX(last_accessed_at, updated_at) DESC, updated_at DESC
      LIMIT ?
    `

    const rows = this.db
      .prepare(sql)
      .all(...scopeWhere.params, options.limit ?? 20) as unknown as MemoryRow[]

    return rows.map((row) => this.memoryRepositoryHelper.mapMemoryRow(row))
  }

  /** 查询需要重建索引的记忆。 */
  listMemoriesForReindex(
    options: MemoryReindexOptions,
    runtime: { provider: ChatProviderId; model: string } | null = null
  ): MemoryRecord[] {
    // 具体筛选条件集中在 helper 中拼装，避免维护任务和仓库层各自散落 SQL 片段。
    const query = this.memoryRepositoryHelper.buildMemoryReindexQuery(options, runtime)
    const rows = this.db.prepare(query.sql).all(...query.params) as unknown as MemoryRow[]

    return rows.map((row) => this.memoryRepositoryHelper.mapMemoryRow(row))
  }

  /** 查询需要自动归档的过期会话记忆。 */
  listStaleSessionMemories(source: string, cutoffTimestamp: number, limit: number): MemoryRecord[] {
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM memories
      WHERE archived = 0
        AND kind = ?
        AND source = ?
        AND MAX(last_accessed_at, updated_at) < ?
      ORDER BY MAX(last_accessed_at, updated_at) ASC, updated_at ASC
      LIMIT ?
    `
      )
      .all(MemoryKinds.SESSION, source, cutoffTimestamp, limit) as unknown as MemoryRow[]

    return rows.map((row) => this.memoryRepositoryHelper.mapMemoryRow(row))
  }

  /** 查询某个会话 checkpoint 后新增/更新的记忆。 */
  listSessionMemoriesChangedAfterCheckpoint(
    sessionId: string,
    cutoffTimestamp: number
  ): MemoryRecord[] {
    const normalizedSessionId = sessionId.trim()
    if (normalizedSessionId.isBlank || !Number.isFinite(cutoffTimestamp)) {
      return []
    }

    // 历史数据可能使用 chat: 或 session: 前缀，也可能只把 sessionId 放在 metadata 中。
    const chatSource = `chat:${normalizedSessionId}`
    const sessionSource = `session:${normalizedSessionId}`
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM memories
      WHERE (created_at >= ? OR updated_at >= ?)
        AND (
          source = ?
          OR source = ?
          OR json_extract(metadata_json, '$.sessionId') = ?
          OR json_extract(metadata_json, '$.sourceSessionId') = ?
        )
      ORDER BY updated_at DESC, created_at DESC
    `
      )
      .all(
        cutoffTimestamp,
        cutoffTimestamp,
        chatSource,
        sessionSource,
        normalizedSessionId,
        normalizedSessionId
      ) as unknown as MemoryRow[]

    return rows.map((row) => this.memoryRepositoryHelper.mapMemoryRow(row))
  }

  /** 更新归档状态。 */
  setMemoryArchived(memoryId: string, archived: boolean, updatedAt: number): void {
    this.db
      .prepare(
        `
        UPDATE memories
        SET archived = ?, updated_at = ?
        WHERE id = ?
      `
      )
      .run(archived ? 1 : 0, updatedAt, memoryId)
  }

  /** 删除记忆、FTS 文档和 chunk 记录。 */
  deleteMemory(memoryId: string): void {
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM memory_search_fts WHERE memory_id = ?').run(memoryId)
      this.db.prepare('DELETE FROM memory_chunks WHERE memory_id = ?').run(memoryId)
      this.db.prepare('DELETE FROM memories WHERE id = ?').run(memoryId)
    })
  }

  /** 更新索引状态和 chunk 数量。 */
  updateIndexState(
    memoryId: string,
    status: MemoryIndexStatus,
    errorMessage: string,
    chunkCount: number,
    updatedAt: number
  ): void {
    this.db
      .prepare(
        `
        UPDATE memories
        SET index_status = ?, index_error = ?, chunk_count = ?, updated_at = ?
        WHERE id = ?
      `
      )
      .run(status, errorMessage, chunkCount, updatedAt, memoryId)
  }

  /** 替换 SQLite 中的 chunk 元数据。 */
  replaceChunks(memoryId: string, chunks: MemoryChunkRecord[]): void {
    this.runInTransaction(() => {
      // chunk 与 embedding 是一组快照，重建索引时整组替换，避免留下过期分块。
      this.db.prepare('DELETE FROM memory_chunks WHERE memory_id = ?').run(memoryId)

      const insertChunk = this.db.prepare(`
        INSERT INTO memory_chunks (
          id, memory_id, chunk_index, content, embedding_json,
          embedding_model, embedding_dimensions, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)

      for (const chunk of chunks) {
        insertChunk.run(
          chunk.id,
          chunk.memoryId,
          chunk.chunkIndex,
          chunk.content,
          // 真实 embedding 向量写在 LanceDB，这里只保留兼容字段和维度/模型信息。
          '',
          chunk.embeddingModel,
          chunk.embeddingDimensions,
          chunk.createdAt,
          chunk.updatedAt
        )
      }
    })
  }

  /** 使用 SQLite FTS 搜索文本候选。 */
  searchText(query: string, options: MemorySearchOptions, limit: number): TextSearchRow[] {
    // FTS MATCH 语法比较敏感，先转成安全的 OR 查询表达式。
    const ftsQuery = this.memoryRepositoryHelper.sanitizeFtsQuery(query)
    if (ftsQuery.isBlank) return []

    const scopeWhere = this.memoryRepositoryHelper.buildMemoryScopeWhereClause(options, 'm')
    const rows = this.db
      .prepare(
        `
      SELECT
        m.id AS memory_id,
        m.title,
        m.summary,
        m.content,
        memory_search_fts.tags,
        bm25(memory_search_fts, ${MemoryConfig.TEXT_BM25_COLUMN_WEIGHTS.join(', ')}) AS rank
      FROM memory_search_fts
      JOIN memories m ON m.id = memory_search_fts.memory_id
      ${scopeWhere.sql}
        AND memory_search_fts MATCH ?
      ORDER BY rank ASC, m.updated_at DESC
      LIMIT ?
    `
      )
      .all(...scopeWhere.params, ftsQuery, limit) as unknown as TextSearchRow[]

    return rows
  }

  /**
   * 查询可参与向量搜索的记忆 id。
   *
   * 只返回当前 embedding provider/model 下 READY 的未归档记忆，避免维度或模型不匹配。
   */
  listVectorSearchCandidateIds(
    options: MemorySearchOptions,
    runtime: { provider: ChatProviderId; model: string },
    limit: number
  ): string[] {
    const scopeWhere = this.memoryRepositoryHelper.buildMemoryScopeWhereClause(options)
    const rows = this.db
      .prepare(
        `
      SELECT id
      FROM memories
      ${scopeWhere.sql}
        AND index_status = ?
        AND embedding_provider = ?
        AND embedding_model = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `
      )
      .all(
        ...scopeWhere.params,
        MemoryIndexStatuses.READY,
        runtime.provider,
        runtime.model,
        limit
      ) as Array<{ id: string }>

    return rows
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string' && !id.isBlank)
  }

  /** 获取 SQLite 侧诊断统计。 */
  getDiagnosticsBase(): Omit<MemoryDiagnostics, 'vectorStore'> {
    // 诊断信息只统计 SQLite 侧，向量库状态由 MemoryVectorStore 单独补齐。
    const totalMemories = this.countMemories()
    const archivedMemories = this.countMemories('archived = 1')
    const totalChunks = this.countChunks()
    const statusCounts = this.getIndexStatusCounts()

    return {
      totalMemories,
      activeMemories: totalMemories - archivedMemories,
      archivedMemories,
      pendingMemories: statusCounts[MemoryIndexStatuses.PENDING] ?? 0,
      readyMemories: statusCounts[MemoryIndexStatuses.READY] ?? 0,
      partialMemories: statusCounts[MemoryIndexStatuses.PARTIAL] ?? 0,
      failedMemories: statusCounts[MemoryIndexStatuses.FAILED] ?? 0,
      totalChunks,
    }
  }

  /** 更新记忆访问时间。 */
  touchMemories(ids: string[], accessedAt: number): void {
    if (ids.isEmpty) return

    const placeholders = ids.map(() => '?').join(', ')
    this.db
      .prepare(`UPDATE memories SET last_accessed_at = ? WHERE id IN (${placeholders})`)
      .run(accessedAt, ...ids)
  }

  /** 统计记忆数量。 */
  private countMemories(whereClause?: string): number {
    const sql = whereClause
      ? `SELECT COUNT(*) AS count FROM memories WHERE ${whereClause}`
      : 'SELECT COUNT(*) AS count FROM memories'

    const row = this.db.prepare(sql).get() as { count: number } | undefined

    return row?.count ?? 0
  }

  /** 统计 chunk 数量。 */
  private countChunks(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM memory_chunks').get() as
      | { count: number }
      | undefined

    return row?.count ?? 0
  }

  /** 按索引状态统计记忆数量。 */
  private getIndexStatusCounts(): Record<MemoryIndexStatus, number> {
    const rows = this.db
      .prepare(
        `
        SELECT index_status, COUNT(*) AS count
        FROM memories
        GROUP BY index_status
      `
      )
      .all() as unknown as MemoryIndexStatusCountRow[]

    const counts: Record<MemoryIndexStatus, number> = {
      [MemoryIndexStatuses.PENDING]: 0,
      [MemoryIndexStatuses.READY]: 0,
      [MemoryIndexStatuses.PARTIAL]: 0,
      [MemoryIndexStatuses.FAILED]: 0,
    }

    for (const row of rows) {
      // 数据库里可能出现未知字符串；类型转换只服务当前已知状态统计。
      counts[row.index_status as MemoryIndexStatus] = row.count
    }

    return counts
  }
}
export { MemoryRepository }
