import { AppError } from '@shared/error'
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from '@shared/types'
import type { KnowledgeDomainService } from '../../domain/knowledge'

const log = Log.tag('KnowledgeService')

/**
 * 知识服务应用层。
 *
 * 提供给 IPC/组合根调用的窄接口，把启动维护、诊断、同步和关闭动作转发到领域层。
 */
class KnowledgeService {
  constructor(private readonly knowledgeDomainService: KnowledgeDomainService) {}

  /** 启动时预热向量库，并尝试补建异常或过期索引。 */
  async warmup(): Promise<void> {
    await this.knowledgeDomainService.warmup()

    try {
      const result = await this.knowledgeDomainService.runStartupMaintenance()
      if (result.reindexedDocuments > 0 || result.failedReindexes > 0) {
        // 只有发生实质维护时才记日志，避免启动日志噪音。
        log.info('knowledge startup maintenance completed', result)
      }
    } catch (error) {
      log.warn('knowledge startup maintenance failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  /** 获取知识库诊断信息。 */
  async getDiagnostics(): Promise<KnowledgeDiagnostics> {
    return this.knowledgeDomainService.getDiagnostics()
  }

  /** 手动重建知识索引。 */
  async reindexKnowledge(options: KnowledgeReindexOptions = {}): Promise<KnowledgeReindexResult> {
    return this.knowledgeDomainService.reindexKnowledge(options)
  }

  /** 手动同步工作区知识文档。 */
  async syncWorkspace(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {}
  ): Promise<KnowledgeWorkspaceSyncResult> {
    return this.knowledgeDomainService.ensureWorkspaceSynced(workspaceRoot, options)
  }

  /** 关闭知识库底层资源。 */
  close(): void {
    this.knowledgeDomainService.close()
  }
}

export { KnowledgeService }
