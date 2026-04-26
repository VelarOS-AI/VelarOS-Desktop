import { createHash } from 'crypto'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import { Result } from '@shared/result'
import type {
  KnowledgeChunk,
  KnowledgeChunkBuilder,
} from '../../storage/knowledge/KnowledgeChunkBuilder'
import type {
  EmbeddingRuntimeSelection,
  EmbeddingService,
} from '../../storage/memory/EmbeddingService'
import type { KnowledgeRepository } from '../../storage/knowledge/KnowledgeRepository'
import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type {
  KnowledgeIndexRuntime,
  KnowledgeRecord,
  KnowledgeUpsertInput,
} from './KnowledgeTypes'
import { AppError } from '@shared/error'

const log = Log.tag('KnowledgeMutationService')

class KnowledgeMutationService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly embeddingService: EmbeddingService,
    private readonly vectorStore: KnowledgeVectorStore,
    private readonly chunkBuilder: KnowledgeChunkBuilder,
  ) {}

  getCurrentIndexRuntime(): KnowledgeIndexRuntime {
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()
    return {
      ...embeddingRuntime,
      indexRuntimeKey: this.chunkBuilder.getIndexRuntimeKey(embeddingRuntime),
    }
  }

  async upsertKnowledge(input: KnowledgeUpsertInput): Promise<KnowledgeRecord> {
    if (input.workspaceRoot.isBlank || input.path.isBlank) {
      throw new AppError('VALIDATION', '知识文档必须包含 workspaceRoot 和 path')
    }
    if (input.title.isBlank || input.content.isBlank) {
      throw new AppError('VALIDATION', '知识文档标题和内容不能为空')
    }

    const now = Date.now()
    const existing = this.repository.findKnowledgeByWorkspaceAndPath(input.workspaceRoot, input.path)
    const knowledgeId = existing?.id ?? this.buildKnowledgeId(input.workspaceRoot, input.path)
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()

    const record: KnowledgeRecord = {
      id: knowledgeId,
      workspaceRoot: input.workspaceRoot,
      path: input.path,
      title: input.title.trim(),
      summary: input.summary?.trim() ?? '',
      content: input.content.trim(),
      sourceKind: input.sourceKind,
      tags: (input.tags ?? [])
        .map((tag) => tag.trim())
        .filter((tag) => !tag.isBlank)
        .unique(),
      indexStatus: MemoryIndexStatuses.PENDING,
      indexError: '',
      chunkCount: existing?.chunkCount ?? 0,
      indexTextHash: existing?.indexTextHash ?? '',
      embeddingProvider: existing?.embeddingProvider ?? '',
      embeddingModel: existing?.embeddingModel ?? '',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastAccessedAt: existing?.lastAccessedAt ?? now,
    }

    const chunks = this.chunkBuilder.build(record)
    const indexTextHash = this.buildIndexTextHash(this.chunkBuilder.buildIndexSource(record, chunks))

    if (existing && this.canReuseExistingIndex(existing, indexTextHash, embeddingRuntime)) {
      this.repository.upsertKnowledge({
        ...record,
        indexStatus: existing.indexStatus,
        indexError: '',
        chunkCount: existing.chunkCount,
        indexTextHash,
        embeddingProvider: embeddingRuntime.provider,
        embeddingModel: embeddingRuntime.model,
      })
      return this.getKnowledgeOrThrow(knowledgeId)
    }

    return this.indexKnowledgeRecord(record, {
      chunks,
      indexTextHash,
      embeddingRuntime,
      updateTimestamp: now,
    })
  }

  async reindexKnowledge(documentId: string): Promise<KnowledgeRecord> {
    const existing = this.getKnowledgeOrThrow(documentId)
    const chunks = this.chunkBuilder.build(existing)
    return this.indexKnowledgeRecord(
      {
        ...existing,
        indexStatus: MemoryIndexStatuses.PENDING,
        indexError: '',
      },
      {
        chunks,
        indexTextHash: this.buildIndexTextHash(
          this.chunkBuilder.buildIndexSource(existing, chunks),
        ),
        embeddingRuntime: this.embeddingService.getRuntimeSelection(),
        updateTimestamp: existing.updatedAt,
      },
    )
  }

  private async indexKnowledgeRecord(
    record: KnowledgeRecord,
    options: {
      chunks: KnowledgeChunk[]
      indexTextHash: string
      embeddingRuntime: EmbeddingRuntimeSelection
      updateTimestamp: number
    },
  ): Promise<KnowledgeRecord> {
    this.repository.upsertKnowledge({
      ...record,
      indexTextHash: options.indexTextHash,
      embeddingProvider: options.embeddingRuntime.provider,
      embeddingModel: options.embeddingRuntime.model,
    })

    if (options.chunks.isEmpty) {
      this.repository.replaceChunks(record.id, [])
      const vectorClearResult = await Result.wrap(async () =>
        this.vectorStore.replaceKnowledgeChunks(record, []),
      )
      const indexError = vectorClearResult.ok
        ? '内容过短，无法建立索引'
        : `内容过短，且知识向量索引清理失败：${AppError.fromJSON(vectorClearResult.error).message}`

      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.FAILED,
        indexError,
        0,
        options.updateTimestamp,
      )
      return this.getKnowledgeOrThrow(record.id)
    }

    const embeddingResult = await Result.wrap(async () =>
      this.embeddingService.embedTexts(options.chunks.map((chunk) => chunk.content)),
    )

    const chunkTimestamp = Date.now()
    const indexedChunks = options.chunks.map((chunk, index) => {
      const embedding = embeddingResult.ok ? (embeddingResult.data[index] ?? []) : []
      return {
        id: `${record.id}:${chunk.index}`,
        documentId: record.id,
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
      this.vectorStore.replaceKnowledgeChunks(record, indexedChunks),
    )

    if (embeddingResult.ok && vectorWriteResult.ok) {
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.READY,
        '',
        indexedChunks.length,
        options.updateTimestamp,
      )
    } else {
      const errorPayload = !vectorWriteResult.ok
        ? vectorWriteResult.error
        : embeddingResult.ok
          ? { code: 'UNKNOWN' as const, message: '知识向量索引状态未知' }
          : embeddingResult.error
      const error = AppError.fromJSON(errorPayload)
      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.PARTIAL,
        error.message,
        indexedChunks.length,
        options.updateTimestamp,
      )
      log.warn('knowledge indexed without complete vector sync', {
        knowledgeId: record.id,
        error: error.message,
      })
    }

    return this.getKnowledgeOrThrow(record.id)
  }

  async deleteKnowledge(documentId: string): Promise<void> {
    this.getKnowledgeOrThrow(documentId)
    await this.vectorStore.deleteKnowledge(documentId)
    this.repository.deleteKnowledge(documentId)
  }

  private buildKnowledgeId(workspaceRoot: string, path: string): string {
    return createHash('sha1')
      .update(`${workspaceRoot}::${path}`)
      .digest('hex')
  }

  private buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }

  private canReuseExistingIndex(
    existing: KnowledgeRecord,
    indexTextHash: string,
    embeddingRuntime: EmbeddingRuntimeSelection,
  ): boolean {
    return (
      existing.indexStatus === MemoryIndexStatuses.READY &&
      existing.chunkCount > 0 &&
      existing.indexTextHash === indexTextHash &&
      existing.embeddingProvider === embeddingRuntime.provider &&
      existing.embeddingModel === embeddingRuntime.model
    )
  }

  private getKnowledgeOrThrow(id: string): KnowledgeRecord {
    const knowledge = this.repository.findKnowledgeById(id)
    if (!knowledge) {
      throw new AppError('NOT_FOUND', `未找到知识文档：${id}`)
    }
    return knowledge
  }
}

export { KnowledgeMutationService }
