import * as lancedb from '@lancedb/lancedb'
import { DataType } from 'apache-arrow'
import { MemoryConfig } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type { KnowledgeRecord, KnowledgeVectorStoreStats } from '@shared/types'
import { storagePathService } from '../core/PathService'
import type { KnowledgeChunkRecord } from './utils/KnowledgeRepositoryHelper'
import {
  KnowledgeVectorHelper,
  type KnowledgeVectorMatch,
  type KnowledgeVectorRow,
} from './utils/KnowledgeVectorHelper'

const KNOWLEDGE_VECTOR_TABLE_NAME = 'knowledge_chunks'
const KNOWLEDGE_VECTOR_SCALAR_INDEXES = [
  { column: 'document_id', type: 'btree' },
  { column: 'workspace_root', type: 'btree' },
  { column: 'path', type: 'btree' },
] as const
const log = Log.tag('KnowledgeVectorStore')

class KnowledgeVectorStore {
  private connection: lancedb.Connection | null = null
  private table: lancedb.Table | null = null
  private initializePromise: Promise<void> | null = null
  private ensureIndexesPromise: Promise<void> | null = null

  constructor(private readonly helper: KnowledgeVectorHelper) {}

  async warmup(): Promise<void> {
    await this.ensureInitialized()
    await this.ensureIndexes()
  }

  close(): void {
    this.table?.close()
    this.table = null
    this.connection?.close()
    this.connection = null
    this.initializePromise = null
    this.ensureIndexesPromise = null
    log.info('knowledge vector store closed')
  }

  async replaceKnowledgeChunks(
    knowledge: KnowledgeRecord,
    chunks: KnowledgeChunkRecord[]
  ): Promise<void> {
    await this.ensureInitialized()

    const rows = this.helper.buildChunkRows(knowledge, chunks)
    const existingTable = await this.getTable()
    const vectorDimensions = rows.first?.vector.length

    if (existingTable && vectorDimensions) {
      await this.assertVectorDimensions(existingTable, vectorDimensions)
    }

    const table = existingTable ?? (await this.createTable(rows))
    if (!table) return

    await table.delete(this.helper.buildDeletePredicate(knowledge.id))
    if (rows.isEmpty) {
      return
    }

    await table.add(rows)
    await this.ensureIndexes()
  }

  async deleteKnowledge(documentId: string): Promise<void> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) return

    await table.delete(this.helper.buildDeletePredicate(documentId))
  }

  async searchSimilarChunks(
    queryVector: number[],
    options: {
      workspaceRoot: string
      documentIds?: string[]
      limit: number
    }
  ): Promise<KnowledgeVectorMatch[]> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) return []

    await this.assertVectorDimensions(table, queryVector.length)

    let query = table
      .vectorSearch(queryVector)
      .distanceType('cosine')
      .nprobes(MemoryConfig.VECTOR_INDEX_PROBE_COUNT)
      .limit(options.limit)

    const where = this.helper.buildSearchWhereClause(options)
    if (!where.isBlank) {
      query = query.where(where)
    }

    const rows = await query.toArray()
    return this.helper.parseSearchRows(rows)
  }

  async getStats(): Promise<KnowledgeVectorStoreStats> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) {
      return {
        path: storagePathService.getLanceDatabasePath(),
        tableName: KNOWLEDGE_VECTOR_TABLE_NAME,
        rowCount: 0,
        dimensions: null,
        indices: [],
      }
    }

    const [rowCount, dimensions, indices] = await Promise.all([
      table.countRows(),
      this.getVectorDimensions(table),
      table.listIndices(),
    ])

    return {
      path: storagePathService.getLanceDatabasePath(),
      tableName: KNOWLEDGE_VECTOR_TABLE_NAME,
      rowCount,
      dimensions,
      indices: indices.map((index) => ({
        name: index.name,
        type: index.indexType,
        columns: [...index.columns],
      })),
    }
  }

  private async ensureInitialized(): Promise<void> {
    if (this.connection) return
    if (this.initializePromise) return this.initializePromise

    this.initializePromise = this.initialize()
      .catch((error) => {
        this.connection = null
        this.table = null
        throw error
      })
      .finally(() => {
        this.initializePromise = null
      })

    return this.initializePromise
  }

  private async initialize(): Promise<void> {
    this.connection = await lancedb.connect(storagePathService.getLanceDatabasePath())
    const tableNames = await this.connection.tableNames()
    if (tableNames.includes(KNOWLEDGE_VECTOR_TABLE_NAME)) {
      this.table = await this.connection.openTable(KNOWLEDGE_VECTOR_TABLE_NAME)
    }
  }

  private async getTable(): Promise<lancedb.Table | null> {
    await this.ensureInitialized()
    return this.table
  }

  private async createTable(rows: KnowledgeVectorRow[]): Promise<lancedb.Table | null> {
    if (rows.isEmpty) return null
    if (!this.connection) {
      throw new AppError('UNKNOWN', 'LanceDB 连接尚未初始化')
    }

    this.table = await this.connection.createTable(KNOWLEDGE_VECTOR_TABLE_NAME, rows)
    return this.table
  }

  private async ensureIndexes(): Promise<void> {
    if (this.ensureIndexesPromise) return this.ensureIndexesPromise

    this.ensureIndexesPromise = this.ensureIndexesInternal()
      .catch((error) => {
        log.warn('knowledge vector index ensure failed', AppError.from(error))
      })
      .finally(() => {
        this.ensureIndexesPromise = null
      })

    return this.ensureIndexesPromise
  }

  private async ensureIndexesInternal(): Promise<void> {
    const table = await this.getTable()
    if (!table) return

    const indices = await table.listIndices()
    const existingColumns = new Set(indices.flatMap((index) => index.columns))

    for (const { column, type } of KNOWLEDGE_VECTOR_SCALAR_INDEXES) {
      if (existingColumns.has(column)) continue

      await table.createIndex(column, {
        config: type === 'btree' ? lancedb.Index.btree() : lancedb.Index.bitmap(),
        replace: false,
        waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
      })
    }

    const rowCount = await table.countRows()
    if (rowCount < MemoryConfig.VECTOR_INDEX_MIN_ROWS || existingColumns.has('vector')) {
      return
    }

    await table.createIndex('vector', {
      config: lancedb.Index.ivfFlat({ distanceType: 'cosine' }),
      replace: false,
      waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
    })
  }

  private async assertVectorDimensions(table: lancedb.Table, dimensions: number): Promise<void> {
    const tableDimensions = await this.getVectorDimensions(table)
    if (tableDimensions === null || tableDimensions === dimensions) {
      return
    }

    throw new AppError(
      'VALIDATION',
      `知识向量维度不匹配：现有 ${tableDimensions}，传入 ${dimensions}`
    )
  }

  private async getVectorDimensions(table: lancedb.Table): Promise<number | null> {
    const schema = await table.schema()
    const vectorField = schema.fields.find((field) => field.name === 'vector')
    if (!vectorField || !DataType.isFixedSizeList(vectorField.type)) return null
    return vectorField.type.listSize
  }
}

export { KnowledgeVectorStore }
