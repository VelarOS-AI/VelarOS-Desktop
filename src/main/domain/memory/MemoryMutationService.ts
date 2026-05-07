import { randomUUID } from 'crypto'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import { Result } from '@shared/result'
import type {
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryRecord,
  MemoryUpsertInput,
} from '@shared/types'
import { AppError } from '@shared/error'
import { MemoryChunkBuilder, type MemoryChunk } from '../../storage/memory/MemoryChunkBuilder'
import type {
  EmbeddingRuntimeSelection,
  EmbeddingService,
} from '../../storage/memory/EmbeddingService'
import type { MemoryRepository } from '../../storage/memory/MemoryRepository'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import { memoryMutationHelper } from './MemoryHelper'

const log = Log.tag('MemoryMutationService')

class MemoryMutationService {
  constructor(
    private readonly repository: MemoryRepository,
    private readonly embeddingService: EmbeddingService,
    private readonly memoryVectorStore: MemoryVectorStore
  ) {}

  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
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
      archived: existing?.archived ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastAccessedAt: existing?.lastAccessedAt ?? now,
    }

    const chunks = MemoryChunkBuilder.build(record)
    const indexTextHash = memoryMutationHelper.buildIndexTextHash(
      MemoryChunkBuilder.buildIndexSource(record, chunks)
    )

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

  async setMemoryArchived(memoryId: string, archived: boolean): Promise<MemoryRecord> {
    const existing = this.getMemoryOrThrow(memoryId)
    if (existing.archived === archived) {
      return existing
    }

    const now = Date.now()
    this.repository.setMemoryArchived(memoryId, archived, now)

    if (archived) {
      try {
        await this.memoryVectorStore.deleteMemory(memoryId)
      } catch (error) {
        this.repository.setMemoryArchived(memoryId, existing.archived, existing.updatedAt)
        throw error
      }

      return this.getMemoryOrThrow(memoryId)
    }

    return this.reindexMemory(memoryId)
  }

  async deleteMemory(memoryId: string): Promise<void> {
    this.getMemoryOrThrow(memoryId)
    await this.memoryVectorStore.deleteMemory(memoryId)
    this.repository.deleteMemory(memoryId)
  }

  async deleteMemoriesAfterCheckpoint(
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

  async reindexMemory(memoryId: string): Promise<MemoryRecord> {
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
      this.repository.replaceChunks(record.id, [])
      const vectorClearResult = await Result.wrap(async () =>
        this.memoryVectorStore.replaceMemoryChunks(record, [])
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

    const vectorWriteResult = await Result.wrap(async () =>
      this.memoryVectorStore.replaceMemoryChunks(record, indexedChunks)
    )

    if (embeddingResult.ok && vectorWriteResult.ok) {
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
        : embeddingResult.ok
          ? { code: 'UNKNOWN' as const, message: '向量索引状态未知' }
          : embeddingResult.error
      const error = AppError.fromJSON(errorPayload)
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.PARTIAL,
        error.message,
        indexedChunks.length,
        options.updateTimestamp
      )
      log.warn('memory indexed without complete vector sync', {
        memoryId: record.id,
        error: error.message,
      })
    }

    return this.getMemoryOrThrow(record.id)
  }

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

  private getMemoryOrThrow(id: string): MemoryRecord {
    const memory = this.repository.findMemoryById(id)
    if (!memory) {
      throw new AppError('NOT_FOUND', `未找到记忆：${id}`)
    }
    return memory
  }
}
export { MemoryMutationService }
