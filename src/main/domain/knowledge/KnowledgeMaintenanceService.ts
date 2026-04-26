import {
  MemoryConfig,
  MemoryIndexStatuses,
} from '@shared/constants/storage'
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

interface KnowledgeStartupMaintenanceResult {
  reindexedDocuments: number
  failedReindexes: number
}

class KnowledgeMaintenanceService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly knowledgeMutationService: KnowledgeMutationService,
    private readonly knowledgeVectorStore: KnowledgeVectorStore,
  ) {}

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

  async runStartupMaintenance(): Promise<KnowledgeStartupMaintenanceResult> {
    const result = await this.reindexKnowledge({
      statuses: [
        MemoryIndexStatuses.PENDING,
        MemoryIndexStatuses.PARTIAL,
        MemoryIndexStatuses.FAILED,
      ],
      includeOutdated: true,
      limit: KNOWLEDGE_STARTUP_REINDEX_LIMIT,
    })

    return {
      reindexedDocuments: result.succeeded,
      failedReindexes: result.failed,
    }
  }

  async reindexKnowledge(options: KnowledgeReindexOptions = {}): Promise<KnowledgeReindexResult> {
    const requestedIds = options.ids ?? []
    const runtime = this.knowledgeMutationService.getCurrentIndexRuntime()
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
      runtime,
    )

    const failures: KnowledgeReindexFailure[] = []
    const foundIds = new Set(candidates.map((knowledge) => knowledge.id))

    for (const requestedId of requestedIds) {
      if (!foundIds.has(requestedId)) {
        failures.push({
          documentId: requestedId,
          message: '未找到可重建的知识文档，或该文档已被过滤',
        })
      }
    }

    let succeeded = 0
    for (const candidate of candidates) {
      try {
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
