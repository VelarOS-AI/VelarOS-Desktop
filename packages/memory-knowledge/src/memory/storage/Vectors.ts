import * as lancedb from '@lancedb/lancedb'
import { DataType } from 'apache-arrow'

import { MemoryConfig } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  MemoryKind,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryVectorStoreStats,
} from '@velaros/core/types'

import type { MemoryKnowledgeStoragePathProvider } from '../../Types'

import type { MemoryChunkRecord } from './RepositoryRows'
import {
  type MemoryVectorMatch,
  type MemoryVectorQuery,
  type MemoryVectorRow,
} from './VectorQuery'
import { findSingleColumnIndex, isMatchingScalarIndexType } from './VectorSchema'

const log = logRuntime.tag('MemoryVectors')

/** LanceDB 表名；SQLite 也有 memory_chunks 表，但两者分别保存元数据和向量。 */
const MEMORY_VECTOR_TABLE_NAME = 'memory_chunks'
/** 常用过滤字段的标量索引，配合向量搜索 where 条件缩小候选范围。 */
const MEMORY_VECTOR_SCALAR_INDEXES = [
  { column: 'memory_id', type: 'btree' },
  { column: 'kind', type: 'bitmap' },
  { column: 'archived', type: 'bitmap' },
] as const

/** 向量搜索过滤条件。 */
interface MemoryVectorSearchOptions {
  kinds?: MemoryKind[]
  memoryIds?: string[]
  limit: number
}

/**
 * LanceDB 记忆向量库。
 *
 * 职责：懒加载连接、替换/删除 memory chunk 向量、执行相似度搜索、维护向量和标量索引。
 * 写入路径会用 delete + add 替换同一条记忆的所有 chunk，确保向量库与 SQLite chunk 快照一致。
 */
class MemoryVectors {
  /** LanceDB 连接，第一次读写时创建。 */
  private connection: Nullable<lancedb.Connection> = null
  /** 当前记忆向量表，数据库存在但表未创建时保持 null。 */
  private table: Nullable<lancedb.Table> = null
  /** 初始化中的共享 Promise，避免并发调用重复 connect/openTable。 */
  private initializePromise: Nullable<Promise<void>> = null
  /** 创建索引中的共享 Promise，避免并发重复 createIndex。 */
  private ensureIndexesPromise: Nullable<Promise<void>> = null
  /** 所有向量和标量索引均已确认存在，后续写入跳过 ensureIndexes 检查。 */
  private indexesReady = false
  /** optimize 期间阻塞写入，避免清理旧版本时同时发生表变更。 */
  private optimizeLock: Nullable<Promise<void>> = null
  /** 后台自动 optimize 任务。 */
  private optimizePromise: Nullable<Promise<MemoryOptimizeResult | void>> = null
  /** 上次 optimize 后发生的写入次数，用于触发后台整理。 */
  private mutationsSinceOptimize = 0

  constructor(
    private readonly memoryVectorQuery: MemoryVectorQuery,
    private readonly storagePathProvider: MemoryKnowledgeStoragePathProvider
  ) {}

  /** 预热向量库连接并确保索引存在。 */
  public async warmup(): Promise<void> {
    await this.ensureInitialized()
  }

  /** 关闭连接并清空所有缓存状态。 */
  public close(): void {
    this.table?.close()
    this.table = null
    this.connection?.close()
    this.connection = null
    this.initializePromise = null
    this.ensureIndexesPromise = null
    this.indexesReady = false
    this.optimizeLock = null
    this.optimizePromise = null
    this.mutationsSinceOptimize = 0
    log.info('memory vector store closed')
  }

  /** 替换某条记忆的所有 chunk 向量。 */
  public async replaceMemoryChunks(memory: MemoryRecord, chunks: MemoryChunkRecord[]): Promise<void> {
    await this.ensureInitialized()
    await this.waitForOptimize()

    // 只把含 embedding 的 chunk 写入 LanceDB；空向量代表没有可搜索向量。
    const rows = this.memoryVectorQuery.buildChunkRows(memory, chunks)
    const existingTable = await this.getTable()
    const vectorDimensions = rows.first?.vector.length

    if (existingTable && vectorDimensions) {
      // 同一张 LanceDB 表只能保存固定维度向量，切换模型维度时需要显式处理。
      await this.assertVectorDimensions(existingTable, vectorDimensions)
    }

    const table = existingTable ?? (await this.createTable(rows))
    if (!table) return

    // 先删同 memoryId 的旧行，再插入新 chunk，保证搜索不会混到旧分块。
    await table.delete(this.memoryVectorQuery.buildDeletePredicate(memory.id))
    if (rows.isEmpty) {
      this.markMutation()
      this.scheduleOptimizeIfNeeded()
      return
    }

    await table.add(rows)
    this.markMutation()
    await this.ensureIndexes()
    this.scheduleOptimizeIfNeeded()
  }

  /** 删除某条记忆在向量库中的所有 chunk。 */
  public async deleteMemory(memoryId: string): Promise<void> {
    await this.ensureInitialized()
    await this.waitForOptimize()

    const table = await this.getTable()
    if (!table) return

    await table.delete(this.memoryVectorQuery.buildDeletePredicate(memoryId))
    this.markMutation()
    this.scheduleOptimizeIfNeeded()
  }

  /** 使用 cosine 距离检索相似 chunk。 */
  public async searchSimilarChunks(
    queryVector: number[],
    options: MemoryVectorSearchOptions
  ): Promise<MemoryVectorMatch[]> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) return []

    // 查询向量和表向量维度不一致时 LanceDB 会报较底层的错，这里提前给出业务错误。
    await this.assertVectorDimensions(table, queryVector.length)

    let query = table
      .vectorSearch(queryVector)
      .distanceType('cosine')
      .nprobes(MemoryConfig.VECTOR_INDEX_PROBE_COUNT)
      .limit(options.limit)

    const where = this.memoryVectorQuery.buildSearchWhereClause(options)
    if (!where.isBlank) {
      // 标量过滤会限制 kind、archived、memoryIds，避免向量搜索返回不该展示的记忆。
      query = query.where(where)
    }

    const rows = await query.toArray()
    return this.memoryVectorQuery.parseSearchRows(rows)
  }

  /** 返回向量库诊断信息。 */
  public async getStats(): Promise<MemoryVectorStoreStats> {
    await this.ensureInitialized()

    const table = await this.getTable()
    if (!table) {
      return {
        path: this.storagePathProvider.getLanceDatabasePath(),
        tableName: MEMORY_VECTOR_TABLE_NAME,
        rowCount: 0,
        dimensions: null,
        pendingOptimizeWrites: this.mutationsSinceOptimize,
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
      tableName: MEMORY_VECTOR_TABLE_NAME,
      rowCount,
      dimensions,
      pendingOptimizeWrites: this.mutationsSinceOptimize,
      indices: indices.map((index) => ({
        name: index.name,
        type: index.indexType,
        columns: [...index.columns],
      })),
    }
  }

  /** 整理 LanceDB 表碎片并清理旧版本。 */
  public async optimize(cleanupOlderThan?: Date): Promise<MemoryOptimizeResult> {
    await this.ensureInitialized()
    const table = await this.getTable()
    if (!table) {
      return {
        optimized: false,
        fragmentsRemoved: 0,
        fragmentsAdded: 0,
        oldVersionsRemoved: 0,
        bytesRemoved: 0,
      }
    }

    if (this.optimizeLock) {
      // 已有 optimize 在跑时等待它结束，然后报告本次没有重复执行。
      await this.optimizeLock
      return {
        optimized: false,
        fragmentsRemoved: 0,
        fragmentsAdded: 0,
        oldVersionsRemoved: 0,
        bytesRemoved: 0,
      }
    }

    let releaseOptimizeLock = () => {}
    this.optimizeLock = new Promise<void>((resolve) => {
      releaseOptimizeLock = resolve
    })

    try {
      // LanceDB optimize 同时做 compaction 和 prune，cleanupOlderThan 控制保留旧版本窗口。
      const stats = await table.optimize({
        cleanupOlderThan: cleanupOlderThan ?? this.getOptimizeCutoffDate(),
      })
      this.mutationsSinceOptimize = 0
      log.info('memory vector table optimized', {
        fragmentsRemoved: stats.compaction.fragmentsRemoved,
        fragmentsAdded: stats.compaction.fragmentsAdded,
        oldVersionsRemoved: stats.prune.oldVersionsRemoved,
        bytesRemoved: stats.prune.bytesRemoved,
      })
      return {
        optimized: true,
        fragmentsRemoved: stats.compaction.fragmentsRemoved,
        fragmentsAdded: stats.compaction.fragmentsAdded,
        oldVersionsRemoved: stats.prune.oldVersionsRemoved,
        bytesRemoved: stats.prune.bytesRemoved,
      }
    } finally {
      releaseOptimizeLock()
      this.optimizeLock = null
    }
  }

  /** 确保连接已初始化，且并发初始化只执行一次。 */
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

  /** 打开 LanceDB 连接；如果表已存在则打开表，否则等待首次写入时创建。 */
  private async initialize(): Promise<void> {
    const databasePath = this.storagePathProvider.getLanceDatabasePath()
    this.connection = await lancedb.connect(databasePath)

    const tableNames = await this.connection.tableNames()
    if (tableNames.includes(MEMORY_VECTOR_TABLE_NAME)) {
      this.table = await this.connection.openTable(MEMORY_VECTOR_TABLE_NAME)
      log.info('memory vector table opened', { path: databasePath })
      return
    }

    log.info('memory vector database ready', { path: databasePath })
  }

  /** 获取当前表；表尚未创建时返回 null。 */
  private async getTable(): Promise<Nullable<lancedb.Table>> {
    await this.ensureInitialized()
    return this.table
  }

  /** 用第一批向量行创建 LanceDB 表。 */
  private async createTable(rows: MemoryVectorRow[]): Promise<Nullable<lancedb.Table>> {
    if (rows.isEmpty) return null
    if (!this.connection) {
      throw new AppError('UNKNOWN', 'LanceDB 连接尚未初始化')
    }

    this.table = await this.connection.createTable(MEMORY_VECTOR_TABLE_NAME, rows)
    log.info('memory vector table created', {
      table: MEMORY_VECTOR_TABLE_NAME,
      rows: rows.length,
      dimensions: rows.first?.vector.length ?? 0,
    })
    return this.table
  }

  /** 记录一次向量表变更。 */
  private markMutation(): void {
    this.mutationsSinceOptimize += 1
  }

  /** 达到写入阈值后后台触发 optimize。 */
  private scheduleOptimizeIfNeeded(): void {
    if (this.optimizePromise) return
    if (this.mutationsSinceOptimize < MemoryConfig.VECTOR_OPTIMIZE_WRITE_INTERVAL) return

    this.optimizePromise = this.optimize()
      .catch((error) => {
        log.warn('memory vector optimize failed', AppError.from(error))
      })
      .finally(() => {
        this.optimizePromise = null
      })
  }

  /** 如果当前正在 optimize，等待整理结束再继续写入。 */
  private async waitForOptimize(): Promise<void> {
    if (this.optimizeLock) {
      await this.optimizeLock
    }
  }

  /** 确保索引创建任务串行化。所有索引确认存在后设置标志位，后续写入跳过检查。 */
  private async ensureIndexes(): Promise<void> {
    if (this.indexesReady) return
    if (this.ensureIndexesPromise) return this.ensureIndexesPromise

    this.ensureIndexesPromise = this.ensureIndexesInternal()
      .catch((error) => {
        log.warn('memory vector index ensure failed', AppError.from(error))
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

    await this.ensureScalarIndexes(table, indices)

    const rowCount = await table.countRows()
    if (rowCount < MemoryConfig.VECTOR_INDEX_MIN_ROWS) return
    if (existingColumns.has('vector')) {
      // 向量索引已存在，后续写入不再重复检查。
      this.indexesReady = true
      return
    }

    // 数据量达到阈值后创建 IVF Flat 向量索引；小表直接扫表通常更省成本。
    await table.createIndex('vector', {
      config: lancedb.Index.ivfFlat({ distanceType: 'cosine' }),
      replace: false,
      waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
    })
    this.indexesReady = true
    log.info('memory vector index created', {
      table: MEMORY_VECTOR_TABLE_NAME,
      rows: rowCount,
      type: 'ivfFlat',
    })
  }

  /** 确保 memory_id/kind/archived 等过滤字段有合适的标量索引。 */
  private async ensureScalarIndexes(
    table: lancedb.Table,
    indices: Array<{ name: string; indexType: string; columns: string[] }>
  ): Promise<void> {
    for (const { column, type } of MEMORY_VECTOR_SCALAR_INDEXES) {
      const existingIndex = findSingleColumnIndex(indices, column)
      if (existingIndex && isMatchingScalarIndexType(existingIndex.indexType, type)) {
        continue
      }

      if (existingIndex) {
        // 索引类型不匹配时先删除旧索引，再按期望类型重建。
        await table.dropIndex(existingIndex.name)
        log.info('memory vector scalar index replaced', {
          table: MEMORY_VECTOR_TABLE_NAME,
          column,
          previousType: existingIndex.indexType,
          nextType: type,
        })
      }

      try {
        await table.createIndex(column, {
          config: type === 'btree' ? lancedb.Index.btree() : lancedb.Index.bitmap(),
          replace: false,
          waitTimeoutSeconds: MemoryConfig.VECTOR_INDEX_WAIT_TIMEOUT_SECONDS,
        })
        log.info('memory vector scalar index created', {
          table: MEMORY_VECTOR_TABLE_NAME,
          column,
          type,
        })
      } catch (error) {
        log.warn('memory vector scalar index create failed', {
          table: MEMORY_VECTOR_TABLE_NAME,
          column,
          type,
          error: AppError.from(error).message,
        })
      }
    }
  }

  private async assertVectorDimensions(
    table: lancedb.Table,
    expectedDimensions: number
  ): Promise<void> {
    const actualDimensions = await this.getVectorDimensions(table)
    if (!isPresent(actualDimensions) || actualDimensions === expectedDimensions) return

    throw new AppError(
      'VALIDATION',
      `LanceDB 向量维度不匹配，当前表为 ${actualDimensions}，写入或查询为 ${expectedDimensions}`
    )
  }

  /** 从 Arrow schema 中读取 FixedSizeList 向量维度。 */
  private async getVectorDimensions(table: lancedb.Table): Promise<Nullable<number>> {
    const schema = await table.schema()
    const vectorField = schema.fields.find((field) => field.name === 'vector')
    if (!vectorField || !DataType.isFixedSizeList(vectorField.type)) return null
    return vectorField.type.listSize
  }

  /** 默认保留一段时间内的旧表版本，避免刚写入的数据被过早清理。 */
  private getOptimizeCutoffDate(): Date {
    return new Date(Date.now() - MemoryConfig.VECTOR_OPTIMIZE_RETENTION_HOURS * 60 * 60 * 1000)
  }
}

export { MemoryVectors, MemoryVectors as MemoryVectorStore }
