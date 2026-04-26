import BetterSqlite3 from 'better-sqlite3'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import type { ChatProviderId } from '@shared/types'
import type {
  KnowledgeDiagnostics,
  KnowledgeIndexRuntime,
  KnowledgeIndexStatus,
  KnowledgeReindexOptions,
  KnowledgeRecord,
  KnowledgeSearchOptions,
  KnowledgeSourceKind,
} from '../../domain/knowledge/KnowledgeTypes'
import { databaseManager } from '../core/Database'
import {
  KnowledgeChunkRecord,
  KnowledgeDocumentRow,
  type KnowledgeFileIndexRecord,
  KnowledgeFileIndexRow,
  KnowledgeRepositoryHelper,
  KnowledgeTextSearchRow,
} from './utils/KnowledgeRepositoryHelper'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

const KNOWLEDGE_TEXT_BM25_COLUMN_WEIGHTS = [0, 5, 10, 6, 1.5, 4] as const

class KnowledgeRepository {
  constructor(private readonly helper: KnowledgeRepositoryHelper) {}

  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  private runInTransaction(fn: () => void): void {
    this.db.transaction(fn)()
  }

  upsertKnowledge(record: KnowledgeRecord): void {
    const statement = this.db.prepare(`
      INSERT INTO knowledge_documents (
        id, workspace_root, path, title, summary, content, source_kind, tags_json,
        index_status, index_error, chunk_count, index_text_hash, embedding_provider,
        embedding_model, created_at, updated_at, last_accessed_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        workspace_root = excluded.workspace_root,
        path = excluded.path,
        title = excluded.title,
        summary = excluded.summary,
        content = excluded.content,
        source_kind = excluded.source_kind,
        tags_json = excluded.tags_json,
        index_status = excluded.index_status,
        index_error = excluded.index_error,
        chunk_count = excluded.chunk_count,
        index_text_hash = excluded.index_text_hash,
        embedding_provider = excluded.embedding_provider,
        embedding_model = excluded.embedding_model,
        updated_at = excluded.updated_at,
        last_accessed_at = excluded.last_accessed_at
    `)

    const deleteSearchDocument = this.db.prepare(`
      DELETE FROM knowledge_search_fts
      WHERE document_id = ?
    `)
    const insertSearchDocument = this.db.prepare(`
      INSERT INTO knowledge_search_fts (
        document_id, path, title, summary, content, tags
      ) VALUES (?, ?, ?, ?, ?, ?)
    `)

    this.runInTransaction(() => {
      statement.run(
        record.id,
        record.workspaceRoot,
        record.path,
        record.title,
        record.summary,
        record.content,
        record.sourceKind,
        this.helper.serializeJson(record.tags),
        record.indexStatus,
        record.indexError,
        record.chunkCount,
        record.indexTextHash,
        record.embeddingProvider,
        record.embeddingModel,
        record.createdAt,
        record.updatedAt,
        record.lastAccessedAt
      )

      deleteSearchDocument.run(record.id)
      insertSearchDocument.run(
        record.id,
        record.path,
        record.title,
        record.summary,
        record.content,
        this.helper.buildSearchTagsText(record.tags)
      )
    })
  }

  upsertFileIndex(record: KnowledgeFileIndexRecord): void {
    this.db
      .prepare(
        `
      INSERT INTO knowledge_file_index (
        knowledge_id, workspace_root, path, source_kind, file_size, modified_at,
        content_hash, index_runtime_key, created_at, updated_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(knowledge_id) DO UPDATE SET
        workspace_root = excluded.workspace_root,
        path = excluded.path,
        source_kind = excluded.source_kind,
        file_size = excluded.file_size,
        modified_at = excluded.modified_at,
        content_hash = excluded.content_hash,
        index_runtime_key = excluded.index_runtime_key,
        updated_at = excluded.updated_at,
        last_seen_at = excluded.last_seen_at
    `
      )
      .run(
        record.knowledgeId,
        record.workspaceRoot,
        record.path,
        record.sourceKind,
        record.fileSize,
        record.modifiedAt,
        record.contentHash,
        record.indexRuntimeKey,
        record.createdAt,
        record.updatedAt,
        record.lastSeenAt
      )
  }

  findKnowledgeById(id: string): KnowledgeRecord | null {
    const row = this.db
      .prepare('SELECT * FROM knowledge_documents WHERE id = ? LIMIT 1')
      .get(id) as KnowledgeDocumentRow | undefined

    return row ? this.helper.mapKnowledgeRow(row) : null
  }

  findKnowledgeByWorkspaceAndPath(workspaceRoot: string, path: string): KnowledgeRecord | null {
    const row = this.db
      .prepare(
        `
        SELECT * FROM knowledge_documents
        WHERE workspace_root = ? AND path = ?
        LIMIT 1
      `
      )
      .get(workspaceRoot, path) as KnowledgeDocumentRow | undefined

    return row ? this.helper.mapKnowledgeRow(row) : null
  }

  findFileIndexByWorkspaceAndPath(
    workspaceRoot: string,
    path: string
  ): KnowledgeFileIndexRecord | null {
    const row = this.db
      .prepare(
        `
        SELECT * FROM knowledge_file_index
        WHERE workspace_root = ? AND path = ?
        LIMIT 1
      `
      )
      .get(workspaceRoot, path) as KnowledgeFileIndexRow | undefined

    return row ? this.helper.mapKnowledgeFileIndexRow(row) : null
  }

  findKnowledgeByIds(ids: string[]): KnowledgeRecord[] {
    if (ids.isEmpty) return []

    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.db
      .prepare(`SELECT * FROM knowledge_documents WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as KnowledgeDocumentRow[]

    const rowMap = new Map(rows.map((row) => [row.id, this.helper.mapKnowledgeRow(row)]))
    return ids.map((id) => rowMap.get(id)).compact()
  }

  listKnowledgeByWorkspaceRoot(
    workspaceRoot: string,
    sourceKinds?: KnowledgeSourceKind[]
  ): KnowledgeRecord[] {
    const filters = ['workspace_root = ?']
    const params: unknown[] = [workspaceRoot]

    if (sourceKinds?.length) {
      filters.push(`source_kind IN (${sourceKinds.map(() => '?').join(', ')})`)
      params.push(...sourceKinds)
    }

    const rows = this.db
      .prepare(
        `
      SELECT * FROM knowledge_documents
      WHERE ${filters.join(' AND ')}
      ORDER BY path ASC
    `
      )
      .all(...params) as unknown as KnowledgeDocumentRow[]

    return rows.map((row) => this.helper.mapKnowledgeRow(row))
  }

  listFileIndexByWorkspaceRoot(
    workspaceRoot: string,
    sourceKinds?: KnowledgeSourceKind[]
  ): KnowledgeFileIndexRecord[] {
    const filters = ['workspace_root = ?']
    const params: unknown[] = [workspaceRoot]

    if (sourceKinds?.length) {
      filters.push(`source_kind IN (${sourceKinds.map(() => '?').join(', ')})`)
      params.push(...sourceKinds)
    }

    const rows = this.db
      .prepare(
        `
      SELECT * FROM knowledge_file_index
      WHERE ${filters.join(' AND ')}
      ORDER BY path ASC
    `
      )
      .all(...params) as unknown as KnowledgeFileIndexRow[]

    return rows.map((row) => this.helper.mapKnowledgeFileIndexRow(row))
  }

  listKnowledgeForReindex(
    options: KnowledgeReindexOptions,
    runtime: KnowledgeIndexRuntime | null = null
  ): KnowledgeRecord[] {
    const filters: string[] = []
    const params: unknown[] = []

    if (options.ids?.length) {
      filters.push(`d.id IN (${options.ids.map(() => '?').join(', ')})`)
      params.push(...options.ids)
    }

    if (options.workspaceRoot && !options.workspaceRoot.isBlank) {
      filters.push('d.workspace_root = ?')
      params.push(options.workspaceRoot)
    }

    if (options.sourceKinds?.length) {
      filters.push(`d.source_kind IN (${options.sourceKinds.map(() => '?').join(', ')})`)
      params.push(...options.sourceKinds)
    }

    const candidateFilters: string[] = []
    if (options.statuses?.length) {
      candidateFilters.push(`d.index_status IN (${options.statuses.map(() => '?').join(', ')})`)
      params.push(...options.statuses)
    }

    if ((options.includeOutdated ?? false) && runtime) {
      candidateFilters.push(
        `
        (
          d.index_status = ?
          AND (
            d.index_text_hash = ''
            OR fi.knowledge_id IS NULL
            OR fi.index_runtime_key <> ?
          )
        )
      `.trim()
      )
      params.push(MemoryIndexStatuses.READY, runtime.indexRuntimeKey)
    }

    if (candidateFilters.length) {
      filters.push(`(${candidateFilters.join(' OR ')})`)
    }

    const sql = `
      SELECT d.*
      FROM knowledge_documents d
      LEFT JOIN knowledge_file_index fi ON fi.knowledge_id = d.id
      ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
      ORDER BY d.updated_at DESC
      LIMIT ?
    `
    const rows = this.db
      .prepare(sql)
      .all(...params, options.limit ?? 50) as unknown as KnowledgeDocumentRow[]

    return rows.map((row) => this.helper.mapKnowledgeRow(row))
  }

  deleteKnowledge(id: string): void {
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM knowledge_search_fts WHERE document_id = ?').run(id)
      this.db.prepare('DELETE FROM knowledge_chunks WHERE document_id = ?').run(id)
      this.db.prepare('DELETE FROM knowledge_documents WHERE id = ?').run(id)
    })
  }

  replaceChunks(documentId: string, chunks: KnowledgeChunkRecord[]): void {
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM knowledge_chunks WHERE document_id = ?').run(documentId)

      const insertChunk = this.db.prepare(`
        INSERT INTO knowledge_chunks (
          id, document_id, chunk_index, content, embedding_json,
          embedding_model, embedding_dimensions, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)

      for (const chunk of chunks) {
        insertChunk.run(
          chunk.id,
          chunk.documentId,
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

  updateIndexState(
    documentId: string,
    status: KnowledgeIndexStatus,
    errorMessage: string,
    chunkCount: number,
    updatedAt: number
  ): void {
    this.db
      .prepare(
        `
        UPDATE knowledge_documents
        SET index_status = ?, index_error = ?, chunk_count = ?, updated_at = ?
        WHERE id = ?
      `
      )
      .run(status, errorMessage, chunkCount, updatedAt, documentId)
  }

  listVectorSearchCandidateIds(
    workspaceRoot: string,
    runtime: { provider: ChatProviderId; model: string },
    options: Pick<KnowledgeSearchOptions, 'sourceKinds' | 'documentIds'>,
    limit: number
  ): string[] {
    const filters = [
      'workspace_root = ?',
      "index_status IN ('ready', 'partial')",
      'embedding_provider = ?',
      'embedding_model = ?',
    ]
    const params: unknown[] = [workspaceRoot, runtime.provider, runtime.model]

    if (options.sourceKinds?.length) {
      filters.push(`source_kind IN (${options.sourceKinds.map(() => '?').join(', ')})`)
      params.push(...options.sourceKinds)
    }

    if (options.documentIds?.length) {
      filters.push(`id IN (${options.documentIds.map(() => '?').join(', ')})`)
      params.push(...options.documentIds)
    }

    const rows = this.db
      .prepare(
        `
      SELECT id
      FROM knowledge_documents
      WHERE ${filters.join(' AND ')}
      ORDER BY updated_at DESC
      LIMIT ?
    `
      )
      .all(...params, limit) as Array<{ id: string }>

    return rows.map((row) => row.id).filter(Boolean)
  }

  searchText(
    query: string,
    options: KnowledgeSearchOptions,
    limit: number
  ): KnowledgeTextSearchRow[] {
    const ftsQuery = this.helper.sanitizeFtsQuery(query)
    if (ftsQuery.isBlank) return []

    const filters = ['d.workspace_root = ?']
    const params: unknown[] = [options.workspaceRoot]

    if (options.sourceKinds?.length) {
      filters.push(`d.source_kind IN (${options.sourceKinds.map(() => '?').join(', ')})`)
      params.push(...options.sourceKinds)
    }

    if (options.documentIds?.length) {
      filters.push(`d.id IN (${options.documentIds.map(() => '?').join(', ')})`)
      params.push(...options.documentIds)
    }

    return this.db
      .prepare(
        `
      SELECT
        d.id AS document_id,
        d.path,
        d.title,
        d.summary,
        d.content,
        knowledge_search_fts.tags,
        bm25(knowledge_search_fts, ${KNOWLEDGE_TEXT_BM25_COLUMN_WEIGHTS.join(', ')}) AS rank
      FROM knowledge_search_fts
      JOIN knowledge_documents d ON d.id = knowledge_search_fts.document_id
      WHERE ${filters.join(' AND ')}
        AND knowledge_search_fts MATCH ?
      ORDER BY rank ASC, d.updated_at DESC
      LIMIT ?
    `
      )
      .all(...params, ftsQuery, limit) as unknown as KnowledgeTextSearchRow[]
  }

  touchKnowledge(ids: string[], timestamp: number): void {
    if (ids.isEmpty) {
      return
    }

    const placeholders = ids.map(() => '?').join(', ')
    this.db
      .prepare(
        `
      UPDATE knowledge_documents
      SET last_accessed_at = ?
      WHERE id IN (${placeholders})
    `
      )
      .run(timestamp, ...ids)
  }

  getDiagnosticsBase(
    currentIndexRuntimeKey: string
  ): Omit<KnowledgeDiagnostics, 'runtime' | 'vectorStore'> {
    const statusCounts = this.getIndexStatusCounts()
    const trackedBySourceKind = this.getFileIndexSourceKindCounts()

    return {
      totalDocuments: this.countKnowledgeDocuments(),
      pendingDocuments: statusCounts[MemoryIndexStatuses.PENDING] ?? 0,
      readyDocuments: statusCounts[MemoryIndexStatuses.READY] ?? 0,
      partialDocuments: statusCounts[MemoryIndexStatuses.PARTIAL] ?? 0,
      failedDocuments: statusCounts[MemoryIndexStatuses.FAILED] ?? 0,
      outdatedDocuments: this.countOutdatedDocuments(currentIndexRuntimeKey),
      totalChunks: this.countChunks(),
      fileIndex: this.helper.buildKnowledgeFileIndexStats(trackedBySourceKind),
    }
  }

  private countKnowledgeDocuments(whereClause?: string, ...params: unknown[]): number {
    const sql = whereClause
      ? `SELECT COUNT(*) AS count FROM knowledge_documents WHERE ${whereClause}`
      : 'SELECT COUNT(*) AS count FROM knowledge_documents'
    const row = this.db.prepare(sql).get(...params) as { count: number } | undefined
    return row?.count ?? 0
  }

  private countChunks(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM knowledge_chunks').get() as
      | { count: number }
      | undefined

    return row?.count ?? 0
  }

  private getIndexStatusCounts(): Record<KnowledgeIndexStatus, number> {
    const rows = this.db
      .prepare(
        `
      SELECT index_status, COUNT(*) AS count
      FROM knowledge_documents
      GROUP BY index_status
    `
      )
      .all() as Array<{ index_status: KnowledgeIndexStatus; count: number }>

    const counts: Record<KnowledgeIndexStatus, number> = {
      [MemoryIndexStatuses.PENDING]: 0,
      [MemoryIndexStatuses.READY]: 0,
      [MemoryIndexStatuses.PARTIAL]: 0,
      [MemoryIndexStatuses.FAILED]: 0,
    }

    for (const row of rows) {
      counts[row.index_status] = row.count
    }

    return counts
  }

  private getFileIndexSourceKindCounts() {
    const rows = this.db
      .prepare(
        `
      SELECT source_kind, COUNT(*) AS count
      FROM knowledge_file_index
      GROUP BY source_kind
    `
      )
      .all() as Array<{ source_kind: string; count: number }>

    const counts = this.helper.createEmptySourceKindCounts()
    for (const row of rows) {
      const sourceKind = row.source_kind as KnowledgeSourceKind
      if (sourceKind in counts) {
        counts[sourceKind] = row.count
      }
    }

    return counts
  }

  private countOutdatedDocuments(currentIndexRuntimeKey: string): number {
    const row = this.db
      .prepare(
        `
      SELECT COUNT(*) AS count
      FROM knowledge_documents d
      LEFT JOIN knowledge_file_index fi ON fi.knowledge_id = d.id
      WHERE d.index_status = ?
        AND (
          d.index_text_hash = ''
          OR fi.knowledge_id IS NULL
          OR fi.index_runtime_key <> ?
        )
    `
      )
      .get(MemoryIndexStatuses.READY, currentIndexRuntimeKey) as { count: number } | undefined

    return row?.count ?? 0
  }
}

export { KnowledgeRepository }
