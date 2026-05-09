import { MemoryConfig, MemoryIndexStatuses } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type { KnowledgeRepository } from '../../storage/knowledge/KnowledgeRepository'
import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type { KnowledgeMutationService } from './KnowledgeMutationService'
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexFailure,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
} from './KnowledgeTypes'

const log = Log.tag('KnowledgeMaintenanceService')
const KNOWLEDGE_STARTUP_REINDEX_LIMIT = 64

/** 启动维护任务结果。 */
interface KnowledgeStartupMaintenanceResult {
  reindexedDocuments: number
  failedReindexes: number
}

/**
 * 知识库维护服务。
 *
 * 提供诊断、启动时补建索引和手动重建索引能力，主要面向设置页/系统启动流程。
 */
class KnowledgeMaintenanceService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly knowledgeMutationService: KnowledgeMutationService,
    private readonly knowledgeVectorStore: KnowledgeVectorStore
  ) {}

  /** 汇总 SQLite 文档统计、文件索引统计、向量库统计和当前索引 runtime。 */
  async getDiagnostics(): Promise<KnowledgeDiagnostics> {
    const runtime = this.knowledgeMutationService.getCurrentIndexRuntime()
    const [baseDiagnostics, vectorStore] = await Promise.all([
      Promise.resolve(this.repository.getDiagnosticsBase(runtime.indexRuntimeKey)),
      this.knowledgeVectorStore.getStats(),
    ])

    return {
      ...baseDiagnostics,
      vectorStore,
      runtime,
    }
  }

  /** 启动时自动重建 pending/partial/failed 文档，不含 outdated（embedding 模型变更后需手动触发）。 */
  async runStartupMaintenance(): Promise<KnowledgeStartupMaintenanceResult> {
    const result = await this.reindexKnowledge({
      statuses: [
        MemoryIndexStatuses.PENDING,
        MemoryIndexStatuses.PARTIAL,
        MemoryIndexStatuses.FAILED,
      ],
      includeOutdated: false,
      limit: KNOWLEDGE_STARTUP_REINDEX_LIMIT,
    })

    return {
      reindexedDocuments: result.succeeded,
      failedReindexes: result.failed,
    }
  }

  /** 重建一批知识文档索引。 */
  async reindexKnowledge(options: KnowledgeReindexOptions = {}): Promise<KnowledgeReindexResult> {
    const requestedIds = options.ids ?? []
    const runtime = this.knowledgeMutationService.getCurrentIndexRuntime()
    // 默认把异常状态和 runtime 过期的文档都纳入候选。
    const candidates = this.repository.listKnowledgeForReindex(
      {
        ...options,
        statuses: options.statuses ?? [
          MemoryIndexStatuses.PENDING,
          MemoryIndexStatuses.PARTIAL,
          MemoryIndexStatuses.FAILED,
        ],
        includeOutdated: options.includeOutdated ?? true,
        limit: options.limit ?? MemoryConfig.MAX_LIST_LIMIT,
      },
      runtime
    )

    const failures: KnowledgeReindexFailure[] = []
    const foundIds = new Set(candidates.map((knowledge) => knowledge.id))

    for (const requestedId of requestedIds) {
      if (!foundIds.has(requestedId)) {
        // 显式指定的 id 如果被过滤或不存在，也要反馈给调用方。
        failures.push({
          documentId: requestedId,
          message: '未找到可重建的知识文档，或该文档已被过滤',
        })
      }
    }

    let succeeded = 0
    for (const candidate of candidates) {
      try {
        // 单个文档失败不影响后续文档，最终统一返回失败列表。
        await this.knowledgeMutationService.reindexKnowledge(candidate.id)
        succeeded += 1
      } catch (error) {
        const message = AppError.getMessage(error)
        failures.push({
          documentId: candidate.id,
          message,
        })
        log.warn('knowledge reindex failed', {
          documentId: candidate.id,
          error: message,
        })
      }
    }

    return {
      requested: requestedIds.isEmpty ? candidates.length : requestedIds.length,
      succeeded,
      failed: failures.length,
      failures,
    }
  }
}

export { KnowledgeMaintenanceService }
export type { KnowledgeStartupMaintenanceResult }
