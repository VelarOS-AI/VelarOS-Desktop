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

/**
 * 知识库领域服务门面。
 *
 * 上层只关心“同步/搜索/诊断/重建”，这里负责协调摄取服务、查询服务、维护服务和向量库生命周期。
 */
class KnowledgeDomainService {
  constructor(
    private readonly ingestionService: KnowledgeIngestionService,
    private readonly queryService: KnowledgeQueryService,
    private readonly knowledgeMaintenanceService: KnowledgeMaintenanceService,
    private readonly vectorStore: KnowledgeVectorStore
  ) {}

  /** 预热知识向量库，通常在应用启动时调用。 */
  async warmup(): Promise<void> {
    await this.vectorStore.warmup()
  }

  /** 关闭向量库连接。 */
  close(): void {
    this.vectorStore.close()
  }

  /** 汇总知识库 SQLite、文件索引和向量库诊断。 */
  async getDiagnostics(): Promise<KnowledgeDiagnostics> {
    return this.knowledgeMaintenanceService.getDiagnostics()
  }

  /** 手动重建一批知识文档索引。 */
  async reindexKnowledge(options: KnowledgeReindexOptions = {}): Promise<KnowledgeReindexResult> {
    return this.knowledgeMaintenanceService.reindexKnowledge(options)
  }

  /** 启动时维护，例如补建 pending/failed/outdated 文档索引。 */
  async runStartupMaintenance(): Promise<KnowledgeStartupMaintenanceResult> {
    return this.knowledgeMaintenanceService.runStartupMaintenance()
  }

  /** 确保工作区文档类知识已经同步。 */
  async ensureWorkspaceSynced(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {}
  ): Promise<KnowledgeWorkspaceSyncResult> {
    return this.ingestionService.ensureWorkspaceSynced(workspaceRoot, options)
  }

  /**
   * 搜索知识库。
   *
   * 执行流程：判断要搜文档还是代码 -> 必要时同步文件 -> 代码搜索先筛候选文档 -> 交给 QueryService 混合搜索。
   */
  async searchKnowledge(
    query: string,
    options: KnowledgeSearchOptions
  ): Promise<KnowledgeSearchResult[]> {
    const requestedSourceKinds = options.sourceKinds ?? []
    const wantsCode = requestedSourceKinds.includes('code')
    const wantsDocuments =
      requestedSourceKinds.isEmpty || requestedSourceKinds.some((kind) => kind !== 'code')

    if (wantsDocuments) {
      // 文档类知识可以按工作区定期全量轻扫，搜索前保证最新即可。
      await this.ensureWorkspaceSynced(options.workspaceRoot)
    }

    let effectiveOptions = options
    if (wantsCode) {
      // 代码文件数量大，先按 path/symbol hint 选候选，再限制搜索范围。
      const codeSync = await this.ingestionService.syncCodeCandidates(options.workspaceRoot, {
        pathHints: options.pathHints,
        symbolHints: options.symbolHints,
        documentIds: options.documentIds,
      })
      if (!wantsDocuments && codeSync.candidateIds.isEmpty) {
        // 只搜代码且没有候选时直接返回，避免退化成全库代码搜索。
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
