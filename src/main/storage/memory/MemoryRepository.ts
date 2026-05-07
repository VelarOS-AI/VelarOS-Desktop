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

class MemoryRepository {
  constructor(private readonly memoryRepositoryHelper: MemoryRepositoryHelper) {}

  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  private runInTransaction(fn: () => void): void {
    this.db.transaction(fn)()
  }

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

  findMemoryById(id: string): MemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ? LIMIT 1').get(id) as
      | MemoryRow
      | undefined

    return row ? this.memoryRepositoryHelper.mapMemoryRow(row) : null
  }

  findMemoriesByIds(ids: string[]): MemoryRecord[] {
    if (ids.isEmpty) return []

    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.db
      .prepare(`SELECT * FROM memories WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as MemoryRow[]

    const rowMap = new Map(
      rows.map((row) => [row.id, this.memoryRepositoryHelper.mapMemoryRow(row)])
    )
    return ids.map((id) => rowMap.get(id)).compact()
  }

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

  listMemoriesForReindex(
    options: MemoryReindexOptions,
    runtime: { provider: ChatProviderId; model: string } | null = null
  ): MemoryRecord[] {
    const query = this.memoryRepositoryHelper.buildMemoryReindexQuery(options, runtime)
    const rows = this.db.prepare(query.sql).all(...query.params) as unknown as MemoryRow[]

    return rows.map((row) => this.memoryRepositoryHelper.mapMemoryRow(row))
  }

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

  listSessionMemoriesChangedAfterCheckpoint(
    sessionId: string,
    cutoffTimestamp: number
  ): MemoryRecord[] {
    const normalizedSessionId = sessionId.trim()
    if (normalizedSessionId.isBlank || !Number.isFinite(cutoffTimestamp)) {
      return []
    }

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

  deleteMemory(memoryId: string): void {
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM memory_search_fts WHERE memory_id = ?').run(memoryId)
      this.db.prepare('DELETE FROM memory_chunks WHERE memory_id = ?').run(memoryId)
      this.db.prepare('DELETE FROM memories WHERE id = ?').run(memoryId)
    })
  }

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

  replaceChunks(memoryId: string, chunks: MemoryChunkRecord[]): void {
    this.runInTransaction(() => {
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
          '',
          chunk.embeddingModel,
          chunk.embeddingDimensions,
          chunk.createdAt,
          chunk.updatedAt
        )
      }
    })
  }

  searchText(query: string, options: MemorySearchOptions, limit: number): TextSearchRow[] {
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

  getDiagnosticsBase(): Omit<MemoryDiagnostics, 'vectorStore'> {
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

  touchMemories(ids: string[], accessedAt: number): void {
    if (ids.isEmpty) return

    const placeholders = ids.map(() => '?').join(', ')
    this.db
      .prepare(`UPDATE memories SET last_accessed_at = ? WHERE id IN (${placeholders})`)
      .run(accessedAt, ...ids)
  }

  private countMemories(whereClause?: string): number {
    const sql = whereClause
      ? `SELECT COUNT(*) AS count FROM memories WHERE ${whereClause}`
      : 'SELECT COUNT(*) AS count FROM memories'

    const row = this.db.prepare(sql).get() as { count: number } | undefined

    return row?.count ?? 0
  }

  private countChunks(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM memory_chunks').get() as
      | { count: number }
      | undefined

    return row?.count ?? 0
  }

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
      counts[row.index_status as MemoryIndexStatus] = row.count
    }

    return counts
  }
}
export { MemoryRepository }
