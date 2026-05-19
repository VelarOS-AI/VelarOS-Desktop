import * as lancedb from '@lancedb/lancedb'
import { DataType } from 'apache-arrow'

import { MemoryConfig } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { KnowledgeRecord, KnowledgeVectorStoreStats } from '@velaros/core/types'

import type { MemoryKnowledgeStoragePathProvider } from '../../Types'

import type { KnowledgeChunkRecord } from './RepositoryRows'
import {
  type KnowledgeVectorMatch,
  type KnowledgeVectorQuery,
  type KnowledgeVectorRow,
} from './VectorQuery'

/** LanceDB 表名；与 SQLite knowledge_chunks 表同名语义不同，这里保存真实向量。 */
const KNOWLEDGE_VECTOR_TABLE_NAME = 'knowledge_chunks'
/** 过滤字段的标量索引，配合 workspace/document 限定缩小向量搜索范围。 */
const KNOWLEDGE_VECTOR_SCALAR_INDEXES = [
  { column: 'document_id', type: 'btree' },
  { column: 'workspace_root', type: 'btree' },
  { column: 'path', type: 'btree' },
] as const
const log = logRuntime.tag('KnowledgeVectors')

/**
 * 知识向量库。
 *
 * 负责 LanceDB 连接、知识 chunk 向量写入/删除、相似度搜索和索引维护。
 * 同一文档重建索引时使用 delete + add 替换全部 chunk，避免旧向量残留。
 */
class KnowledgeVectors {
  /** LanceDB 连接，懒加载创建。 */
  private connection: Nullable<lancedb.Connection> = null
  /** 知识向量表，数据库存在但表未创建时为 null。 */
  private table: Nullable<lancedb.Table> = null
  /** 初始化共享 Promise，防止并发重复连接。 */
  private initializePromise: Nullable<Promise<void>> = null
  /** 索引创建共享 Promise，防止并发重复建索引。 */
  private ensureIndexesPromise: Nullable<Promise<void>> = null
  /** 所有向量和标量索引均已确认存在，后续写入跳过 ensureIndexes 检查。 */
  private indexesReady = false

  constructor(
    private readonly helper: KnowledgeVectorQuery,
    private readonly storagePathProvider: MemoryKnowledgeStoragePathProvider
  ) {}

  /** 预热连接并确保索引存在。 */
  public async warmup(): Promise<void> {
    await this.ensureInitialized()
  }

  /** 关闭连接并清空缓存状态。 */
  public close(): void {
    this.table?.close()
    this.table = null
    this.connection?.close()
    this.connection = null
    this.initializePromise = null
    this.ensureIndexesPromise = null
    this.indexesReady = false
    log.info('knowledge vector store closed')
  }

  /** 替换某个知识文档的全部 chunk 向量。 */
  public async replaceKnowledgeChunks(
    knowledge: KnowledgeRecord,
    chunks: KnowledgeChunkRecord[]
  ): Promise<void> {
    await this.ensureInitialized()

    // 只有包含 embedding 的 chunk 会进入 LanceDB。
    const rows = this.helper.buildChunkRows(knowledge, chunks)
    const existingTable = await this.getTable()
    const vectorDimensions = rows.first?.vector.length

    if (existingTable && vectorDimensions) {
      // LanceDB 表内向量维度必须固定，提前检查便于给出业务错误。
      await this.assertVectorDimensions(existingTable, vectorDimensions)
    }

    const table = existingTable ?? (await this.createTable(rows))
    if (!table) return

    // 先删除旧向量，再写入新分块，保证搜索结果和 SQLite chunk 快照一致。
    await table.delete(this.helper.buildDeletePredicate(knowledge.id))
    if (rows.isEmpty) {
      return
    }

    await table.add(rows)
    await this.ensureIndexes()
  }

  /** 删除某个知识文档在向量表里的全部 chunk。 */
  public async deleteKnowledge(documentId: string): Promise<void> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) return

    await table.delete(this.helper.buildDeletePredicate(documentId))
  }

  /** 使用 cosine 距离搜索相似知识 chunk。 */
  public async searchSimilarChunks(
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
      // workspaceRoot 是必选过滤，documentIds 可进一步限制到代码候选集合。
      query = query.where(where)
    }

    const rows = await query.toArray()
    return this.helper.parseSearchRows(rows)
  }

  /** 获取向量库诊断信息。 */
  public async getStats(): Promise<KnowledgeVectorStoreStats> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) {
      return {
        path: this.storagePathProvider.getLanceDatabasePath(),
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
      path: this.storagePathProvider.getLanceDatabasePath(),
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

  /** 确保连接已初始化。 */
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

  /** 打开 LanceDB 连接；表存在时打开表，否则等待首次写入创建。 */
  private async initialize(): Promise<void> {
    this.connection = await lancedb.connect(this.storagePathProvider.getLanceDatabasePath())
    const tableNames = await this.connection.tableNames()
    if (tableNames.includes(KNOWLEDGE_VECTOR_TABLE_NAME)) {
      this.table = await this.connection.openTable(KNOWLEDGE_VECTOR_TABLE_NAME)
      log.info('knowledge vector store connected', { table: KNOWLEDGE_VECTOR_TABLE_NAME })
    } else {
      log.info('knowledge vector store connected', { table: null })
    }
  }

  /** 获取当前表；表还没创建时返回 null。 */
  private async getTable(): Promise<Nullable<lancedb.Table>> {
    await this.ensureInitialized()
    return this.table
  }

  /** 使用第一批向量行创建 LanceDB 表。 */
  private async createTable(rows: KnowledgeVectorRow[]): Promise<Nullable<lancedb.Table>> {
    if (rows.isEmpty) return null
    if (!this.connection) {
      throw new AppError('UNKNOWN', 'LanceDB 连接尚未初始化')
    }

    this.table = await this.connection.createTable(KNOWLEDGE_VECTOR_TABLE_NAME, rows)
    return this.table
  }

  /** 串行化索引创建。所有索引确认存在后设置标志位，后续写入跳过检查。 */
  private async ensureIndexes(): Promise<void> {
    if (this.indexesReady) return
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

  /** 创建缺失的标量索引和向量索引。 */
  private async ensureIndexesInternal(): Promise<void> {
    const table = await this.getTable()
    if (!table) return

    const indices = await table.listIndices()
    const existingColumns = new Set(indices.flatMap((index) => index.columns))

    for (const { column, type } of KNOWLEDGE_VECTOR_SCALAR_INDEXES) {
      if (existingColumns.has(column)) continue

      // btree 适合高基数字段，bitmap 适合低基数字段；当前配置都使用 btree 过滤。
      await table.createIndex(column, {
        config: type === 'btree' ? lancedb.Index.btree() : lancedb.Index.bitmap(),
        replace: false,
        waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
      })
    }

    const rowCount = await table.countRows()
    if (rowCount < MemoryConfig.VECTOR_INDEX_MIN_ROWS) return
    if (existingColumns.has('vector')) {
      this.indexesReady = true
      return
    }

    // 数据量达到阈值后才建向量索引，小表直接扫描更轻。
    await table.createIndex('vector', {
      config: lancedb.Index.ivfFlat({ distanceType: 'cosine' }),
      replace: false,
      waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
    })
    this.indexesReady = true
  }

  /** 校验查询/写入向量维度是否与表 schema 匹配。 */
  private async assertVectorDimensions(table: lancedb.Table, dimensions: number): Promise<void> {
    const tableDimensions = await this.getVectorDimensions(table)
    if (!isPresent(tableDimensions) || tableDimensions === dimensions) {
      return
    }

    throw new AppError(
      'VALIDATION',
      `知识向量维度不匹配：现有 ${tableDimensions}，传入 ${dimensions}`
    )
  }

  /** 从 Arrow schema 读取固定长度向量维度。 */
  private async getVectorDimensions(table: lancedb.Table): Promise<Nullable<number>> {
    const schema = await table.schema()
    const vectorField = schema.fields.find((field) => field.name === 'vector')
    if (!vectorField || !DataType.isFixedSizeList(vectorField.type)) return null
    return vectorField.type.listSize
  }
}


export { KnowledgeVectors, KnowledgeVectors as KnowledgeVectorStore }
