import { createHash, randomUUID } from 'node:crypto'

import { isMemoryKind, MemoryIndexStatuses } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import { Result } from '@velaros/core/result'
import type {
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryRecord,
  MemoryUpsertInput,
} from '@velaros/core/types'

import { logVectorFailureOnce } from '../../VectorFailureLog'
import type { EmbeddingRuntimeSelection, Embeddings } from '../storage'
import type { MemoryRepo } from '../storage'
import type { MemoryVectors } from '../storage'

import { type MemoryChunk, MemoryChunkBuilder } from './Chunks'

const log = logRuntime.tag('MemoryMutation')

class MemoryMutationHelper {
  public buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }
}

const memoryMutationHelper = new MemoryMutationHelper()

export { MemoryMutationHelper, memoryMutationHelper }

/**
 * 记忆写入服务。
 *
 * 负责校验记忆内容、构建 chunk、生成 embedding、同步 SQLite 和 LanceDB 向量库。
 * 写入时会尽量复用已有索引，只有内容或 embedding runtime 变化时才重建。
 */
export class MemoryMutation {
  constructor(
    private readonly repository: MemoryRepo,
    private readonly embeddingService: Embeddings,
    private readonly memoryVectors: MemoryVectors
  ) {}

  /**
   * 新建或更新记忆。
   *
   * 执行流程：规范字段 -> 构建 chunk -> 计算索引文本 hash -> 判断是否可复用索引 -> 必要时重建索引。
   */
  public async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    if (!isMemoryKind(input.kind)) {
      throw new AppError('VALIDATION', '记忆 kind 只能是 session、user、project 或 task。')
    }

    if (input.title.isBlank) {
      throw new AppError('VALIDATION', '记忆标题不能为空')
    }

    if (input.content.isBlank) {
      throw new AppError('VALIDATION', '记忆内容不能为空')
    }

    const now = Date.now()
    const existing = input.id ? this.repository.findMemoryById(input.id) : null
    const memoryId = input.id ?? randomUUID()
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()

    const record: MemoryRecord = {
      id: memoryId,
      kind: input.kind,
      title: input.title.trim(),
      summary: input.summary?.trim() ?? '',
      content: input.content.trim(),
      source: input.source?.trim() ?? '',
      tags: (input.tags ?? [])
        .map((tag) => tag.trim())
        .filter((tag) => !tag.isBlank)
        .unique(),
      metadata: input.metadata ?? {},
      indexStatus: MemoryIndexStatuses.PENDING,
      indexError: '',
      chunkCount: existing?.chunkCount ?? 0,
      indexTextHash: existing?.indexTextHash ?? '',
      embeddingProvider: existing?.embeddingProvider ?? '',
      embeddingModel: existing?.embeddingModel ?? '',
      archived: !!existing?.archived,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastAccessedAt: existing?.lastAccessedAt ?? now,
    }

    const chunks = MemoryChunkBuilder.build(record)
    const indexTextHash = memoryMutationHelper.buildIndexTextHash(
      MemoryChunkBuilder.buildIndexSource(record, chunks)
    )

    // 内容、chunk、embedding provider/model 都没变时，只更新元信息，不重新写向量库。
    if (existing && this.canReuseExistingIndex(existing, indexTextHash, embeddingRuntime)) {
      this.repository.upsertMemory({
        ...record,
        indexStatus: existing.indexStatus,
        indexError: '',
        chunkCount: existing.chunkCount,
        indexTextHash,
        embeddingProvider: embeddingRuntime.provider,
        embeddingModel: embeddingRuntime.model,
      })
      return this.getMemoryOrThrow(memoryId)
    }

    return this.indexMemoryRecord(record, {
      chunks,
      indexTextHash,
      embeddingRuntime,
      updateTimestamp: now,
    })
  }

  /**
   * 修改归档状态。
   *
   * 归档后从向量库删除，避免搜索命中；取消归档时重新索引。
   */
  public async setMemoryArchived(memoryId: string, archived: boolean): Promise<MemoryRecord> {
    const existing = this.getMemoryOrThrow(memoryId)
    if (existing.archived === archived) {
      return existing
    }

    const now = Date.now()
    this.repository.setMemoryArchived(memoryId, archived, now)

    if (archived) {
      try {
        await this.memoryVectors.deleteMemory(memoryId)
      } catch (error) {
        // 向量库失败时回滚结构化标记；回滚本身也可能失败（DB 已经断开等），
        // 此时仍然向上抛出原始错误，但要把回滚失败记录下来便于排查不一致。
        try {
          this.repository.setMemoryArchived(memoryId, existing.archived, existing.updatedAt)
        } catch (rollbackError) {
          logRuntime
            .tag('MemoryMutation')
            .warn('failed to rollback archived flag after vector delete failure', {
              memoryId,
              rollbackError,
              originalError: error,
            })
        }
        throw error
      }

      return this.getMemoryOrThrow(memoryId)
    }

    return this.reindexMemory(memoryId)
  }

  /** 删除记忆和向量索引。 */
  public async deleteMemory(memoryId: string): Promise<void> {
    this.getMemoryOrThrow(memoryId)
    await this.memoryVectors.deleteMemory(memoryId)
    this.repository.deleteMemory(memoryId)
  }

  /** 删除某个会话 checkpoint 之后产生或更新的记忆，用于执行回滚。 */
  public async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    const sessionId = input.sessionId.trim()
    const cutoffTimestamp = input.cutoffTimestamp

    if (sessionId.isBlank) {
      throw new AppError('VALIDATION', '会话 ID 不能为空，无法回退记忆。')
    }

    if (!Number.isFinite(cutoffTimestamp) || cutoffTimestamp <= 0) {
      throw new AppError('VALIDATION', '时间点无效，无法回退记忆。')
    }

    const candidates = this.repository.listSessionMemoriesChangedAfterCheckpoint(
      sessionId,
      cutoffTimestamp
    )
    const memoryIds: string[] = []

    for (const memory of candidates) {
      await this.deleteMemory(memory.id)
      memoryIds.push(memory.id)
    }

    return {
      deleted: memoryIds.length,
      memoryIds,
    }
  }

  /** 重建单条记忆索引。 */
  public async reindexMemory(memoryId: string): Promise<MemoryRecord> {
    const existing = this.getMemoryOrThrow(memoryId)
    const chunks = MemoryChunkBuilder.build(existing)
    return this.indexMemoryRecord(
      {
        ...existing,
        indexStatus: MemoryIndexStatuses.PENDING,
        indexError: '',
      },
      {
        indexTextHash: memoryMutationHelper.buildIndexTextHash(
          MemoryChunkBuilder.buildIndexSource(existing, chunks)
        ),
        chunks,
        embeddingRuntime: this.embeddingService.getRuntimeSelection(),
        updateTimestamp: existing.updatedAt,
      }
    )
  }

  /**
   * 写入记忆索引。
   *
   * 先保存记忆元数据，再生成 embedding、替换 chunk 表和向量表；
   * embedding 或向量写入失败时标记 PARTIAL，保留文本索引可用。
   */
  private async indexMemoryRecord(
    record: MemoryRecord,
    options: {
      chunks: MemoryChunk[]
      indexTextHash: string
      embeddingRuntime: EmbeddingRuntimeSelection
      updateTimestamp: number
    }
  ): Promise<MemoryRecord> {
    this.repository.upsertMemory({
      ...record,
      indexTextHash: options.indexTextHash,
      embeddingProvider: options.embeddingRuntime.provider,
      embeddingModel: options.embeddingRuntime.model,
    })

    if (options.chunks.isEmpty) {
      // 内容太短没有可索引 chunk，也要清理旧向量，避免陈旧搜索结果。
      this.repository.replaceChunks(record.id, [])
      const vectorClearResult = await Result.wrap(async () =>
        this.memoryVectors.replaceMemoryChunks(record, [])
      )
      const indexError = vectorClearResult.ok
        ? '内容过短，无法建立索引'
        : `内容过短，且向量索引清理失败：${AppError.fromJSON(vectorClearResult.error).message}`

      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.FAILED,
        indexError,
        0,
        options.updateTimestamp
      )
      return this.getMemoryOrThrow(record.id)
    }

    const embeddingResult = await Result.wrap(async () =>
      this.embeddingService.embedTexts(options.chunks.map((chunk) => chunk.content))
    )

    const chunkTimestamp = Date.now()
    const indexedChunks = options.chunks.map((chunk, index) => {
      const embedding = embeddingResult.ok ? (embeddingResult.data[index] ?? []) : []
      return {
        id: `${record.id}:${chunk.index}`,
        memoryId: record.id,
        chunkIndex: chunk.index,
        content: chunk.content,
        embedding,
        embeddingModel: embedding.isEmpty ? '' : options.embeddingRuntime.model,
        embeddingDimensions: embedding.length,
        createdAt: chunkTimestamp,
        updatedAt: chunkTimestamp,
      }
    })

    this.repository.replaceChunks(record.id, indexedChunks)

    if (!embeddingResult.ok) {
      const error = AppError.fromJSON(embeddingResult.error)
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.PARTIAL,
        error.message,
        indexedChunks.length,
        options.updateTimestamp
      )
      logVectorFailureOnce(
        log,
        'memory-mutation',
        'memory indexed without complete vector sync',
        error,
        {
          memoryId: record.id,
        }
      )
      return this.getMemoryOrThrow(record.id)
    }

    const vectorWriteResult = await Result.wrap(async () =>
      this.memoryVectors.replaceMemoryChunks(record, indexedChunks)
    )

    if (vectorWriteResult.ok) {
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.READY,
        '',
        indexedChunks.length,
        options.updateTimestamp
      )
    } else {
      const errorPayload = !vectorWriteResult.ok
        ? vectorWriteResult.error
        : { code: 'UNKNOWN' as const, message: '向量索引状态未知' }
      const error = AppError.fromJSON(errorPayload)
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.PARTIAL,
        error.message,
        indexedChunks.length,
        options.updateTimestamp
      )
      logVectorFailureOnce(
        log,
        'memory-mutation',
        'memory indexed without complete vector sync',
        error,
        {
          memoryId: record.id,
        }
      )
    }

    return this.getMemoryOrThrow(record.id)
  }

  /** 判断现有索引是否仍然可复用。 */
  private canReuseExistingIndex(
    existing: MemoryRecord,
    indexTextHash: string,
    embeddingRuntime: EmbeddingRuntimeSelection
  ): boolean {
    return (
      existing.indexStatus === MemoryIndexStatuses.READY &&
      !existing.archived &&
      existing.chunkCount > 0 &&
      existing.indexTextHash === indexTextHash &&
      existing.embeddingProvider === embeddingRuntime.provider &&
      existing.embeddingModel === embeddingRuntime.model
    )
  }

  /** 读取记忆，不存在时抛 NOT_FOUND。 */
  private getMemoryOrThrow(id: string): MemoryRecord {
    const memory = this.repository.findMemoryById(id)
    if (!memory) {
      throw new AppError('NOT_FOUND', `未找到记忆：${id}`)
    }
    return memory
  }
}
