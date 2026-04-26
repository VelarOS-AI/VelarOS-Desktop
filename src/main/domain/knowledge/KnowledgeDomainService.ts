import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from './KnowledgeTypes'
import type { KnowledgeIngestionService } from './KnowledgeIngestionService'
import type { KnowledgeMaintenanceService } from './KnowledgeMaintenanceService'
import type { KnowledgeQueryService } from './KnowledgeQueryService'

import type { KnowledgeStartupMaintenanceResult } from './KnowledgeMaintenanceService'

class KnowledgeDomainService {
  constructor(
    private readonly ingestionService: KnowledgeIngestionService,
    private readonly queryService: KnowledgeQueryService,
    private readonly knowledgeMaintenanceService: KnowledgeMaintenanceService,
    private readonly vectorStore: KnowledgeVectorStore,
  ) {}

  async warmup(): Promise<void> {
    await this.vectorStore.warmup()
  }

  close(): void {
    this.vectorStore.close()
  }

  async getDiagnostics(): Promise<KnowledgeDiagnostics> {
    return this.knowledgeMaintenanceService.getDiagnostics()
  }

  async reindexKnowledge(options: KnowledgeReindexOptions = {}): Promise<KnowledgeReindexResult> {
    return this.knowledgeMaintenanceService.reindexKnowledge(options)
  }

  async runStartupMaintenance(): Promise<KnowledgeStartupMaintenanceResult> {
    return this.knowledgeMaintenanceService.runStartupMaintenance()
  }

  async ensureWorkspaceSynced(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {},
  ): Promise<KnowledgeWorkspaceSyncResult> {
    return this.ingestionService.ensureWorkspaceSynced(workspaceRoot, options)
  }

  async searchKnowledge(
    query: string,
    options: KnowledgeSearchOptions,
  ): Promise<KnowledgeSearchResult[]> {
    const requestedSourceKinds = options.sourceKinds ?? []
    const wantsCode = requestedSourceKinds.includes('code')
    const wantsDocuments =
      requestedSourceKinds.isEmpty
      || requestedSourceKinds.some((kind) => kind !== 'code')

    if (wantsDocuments) {
      await this.ensureWorkspaceSynced(options.workspaceRoot)
    }

    let effectiveOptions = options
    if (wantsCode) {
      const codeSync = await this.ingestionService.syncCodeCandidates(options.workspaceRoot, {
        pathHints: options.pathHints,
        symbolHints: options.symbolHints,
        documentIds: options.documentIds,
      })
      if (!wantsDocuments && codeSync.candidateIds.isEmpty) {
        return []
      }
      effectiveOptions = {
        ...options,
        documentIds: codeSync.candidateIds,
      }
    }

    return this.queryService.searchKnowledge(query, effectiveOptions)
  }
}

export { KnowledgeDomainService }
