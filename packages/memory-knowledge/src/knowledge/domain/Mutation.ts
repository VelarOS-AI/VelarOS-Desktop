import { createHash } from 'node:crypto'

import { MemoryIndexStatuses } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import { Result } from '@velaros/core/result'

import type { EmbeddingRuntimeSelection, Embeddings } from '../../memory/storage'
import { logVectorFailureOnce } from '../../VectorFailureLog'
import type { KnowledgeRepo } from '../storage'
import type { KnowledgeVectors } from '../storage'

import type { KnowledgeChunk, KnowledgeChunkBuilder } from './Chunks'
import type { KnowledgeIndexRuntime, KnowledgeRecord, KnowledgeUpsertInput } from './Types'

const log = logRuntime.tag('KnowledgeMutation')

/**
 * 知识写入服务。
 *
 * 负责校验知识文档、生成 chunk、调用 embedding、同步 SQLite 和 LanceDB。
 * 这层只处理单篇文档，工作区扫描和候选选择由 KnowledgeIngestion 负责。
 */
export class KnowledgeMutation {
  constructor(
    private readonly repository: KnowledgeRepo,
    private readonly embeddingService: Embeddings,
    private readonly vectorStore: KnowledgeVectors,
    private readonly chunkBuilder: KnowledgeChunkBuilder
  ) {}

  /** 当前索引运行时，用来判断已有知识索引是否过期。 */
  public getCurrentIndexRuntime(): KnowledgeIndexRuntime {
    const embeddingRuntime = this.embeddingService.getRuntimeSelection()
    return {
      ...embeddingRuntime,
      indexRuntimeKey: this.chunkBuilder.getIndexRuntimeKey(embeddingRuntime),
    }
  }

  /**
   * 新建或更新知识文档。
   *
   * 执行流程：校验输入 -> 生成稳定 id -> 规范字段 -> 分块/hash -> 尝试复用索引 -> 必要时重建。
   */
  public async upsertKnowledge(input: KnowledgeUpsertInput): Promise<KnowledgeRecord> {
    if (input.workspaceRoot.isBlank || input.path.isBlank) {
      throw new AppError('VALIDATION', '知识文档必须包含 workspaceRoot 和 path')
    }
    if (input.title.isBlank || input.content.isBlank) {
      throw new AppError('VALIDATION', '知识文档标题和内容不能为空')
    }

    const now = Date.now()
    const existing = this.repository.findKnowledgeByWorkspaceAndPath(
      input.workspaceRoot,
      input.path
    )
    // 同一 workspaceRoot + path 对应同一知识文档 id，便于重复同步时做 upsert。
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
    const indexTextHash = this.buildIndexTextHash(
      this.chunkBuilder.buildIndexSource(record, chunks)
    )

    if (existing && this.canReuseExistingIndex(existing, indexTextHash, embeddingRuntime)) {
      // 内容、分块策略和 embedding runtime 都没变时，只刷新文档元信息，不重新写向量库。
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

  /** 对已有知识文档重新建立 chunk/embedding/向量索引。 */
  public async reindexKnowledge(documentId: string): Promise<KnowledgeRecord> {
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
          this.chunkBuilder.buildIndexSource(existing, chunks)
        ),
        embeddingRuntime: this.embeddingService.getRuntimeSelection(),
        updateTimestamp: existing.updatedAt,
      }
    )
  }

  /**
   * 写入知识索引。
   *
   * 先保存文档和 FTS，让文本搜索可用；随后生成 embedding 并替换 chunk/向量。
   * 向量侧失败时标记 PARTIAL，保留文本搜索和错误信息。
   */
  private async indexKnowledgeRecord(
    record: KnowledgeRecord,
    options: {
      chunks: KnowledgeChunk[]
      indexTextHash: string
      embeddingRuntime: EmbeddingRuntimeSelection
      updateTimestamp: number
    }
  ): Promise<KnowledgeRecord> {
    this.repository.upsertKnowledge({
      ...record,
      indexTextHash: options.indexTextHash,
      embeddingProvider: options.embeddingRuntime.provider,
      embeddingModel: options.embeddingRuntime.model,
    })

    if (options.chunks.isEmpty) {
      // 内容太短无法形成有效 chunk，清空旧索引并标记失败。
      this.repository.replaceChunks(record.id, [])
      const vectorClearResult = await Result.wrap(async () =>
        this.vectorStore.replaceKnowledgeChunks(record, [])
      )
      const indexError = vectorClearResult.ok
        ? '内容过短，无法建立索引'
        : `内容过短，且知识向量索引清理失败：${AppError.fromJSON(vectorClearResult.error).message}`

      this.repository.updateIndexState(
        record.id,
        MemoryIndexStatuses.FAILED,
        indexError,
        0,
        options.updateTimestamp
      )
      return this.getKnowledgeOrThrow(record.id)
    }

    const embeddingResult = await Result.wrap(async () =>
      this.embeddingService.embedTexts(options.chunks.map((chunk) => chunk.content))
    )

    const chunkTimestamp = Date.now()
    // 即使 embedding 失败，也写入 chunk 元数据；后续重建索引可以看到分块结果和失败状态。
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
        'knowledge-mutation',
        'knowledge indexed without complete vector sync',
        error,
        {
          knowledgeId: record.id,
        }
      )
      return this.getKnowledgeOrThrow(record.id)
    }

    // 向量库使用同 documentId 的 delete + add，保证旧 chunk 不会残留。
    const vectorWriteResult = await Result.wrap(async () =>
      this.vectorStore.replaceKnowledgeChunks(record, indexedChunks)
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
        : { code: 'UNKNOWN' as const, message: '知识向量索引状态未知' }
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
        'knowledge-mutation',
        'knowledge indexed without complete vector sync',
        error,
        {
          knowledgeId: record.id,
        }
      )
    }

    return this.getKnowledgeOrThrow(record.id)
  }

  /** 删除知识文档及其向量索引。 */
  public async deleteKnowledge(documentId: string): Promise<void> {
    this.getKnowledgeOrThrow(documentId)
    await this.vectorStore.deleteKnowledge(documentId)
    this.repository.deleteKnowledge(documentId)
  }

  /** 根据工作区和路径生成稳定 id。 */
  private buildKnowledgeId(workspaceRoot: string, path: string): string {
    return createHash('sha1').update(`${workspaceRoot}::${path}`).digest('hex')
  }

  /** 对索引输入文本求 hash，用来判断 chunk/embedding 是否可以复用。 */
  private buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }

  /** 判断现有 ready 索引是否仍适用于当前内容和 embedding runtime。 */
  private canReuseExistingIndex(
    existing: KnowledgeRecord,
    indexTextHash: string,
    embeddingRuntime: EmbeddingRuntimeSelection
  ): boolean {
    return (
      existing.indexStatus === MemoryIndexStatuses.READY &&
      existing.chunkCount > 0 &&
      existing.indexTextHash === indexTextHash &&
      existing.embeddingProvider === embeddingRuntime.provider &&
      existing.embeddingModel === embeddingRuntime.model
    )
  }

  /** 读取知识文档，不存在时抛业务错误。 */
  private getKnowledgeOrThrow(id: string): KnowledgeRecord {
    const knowledge = this.repository.findKnowledgeById(id)
    if (!knowledge) {
      throw new AppError('NOT_FOUND', `未找到知识文档：${id}`)
    }
    return knowledge
  }
}
