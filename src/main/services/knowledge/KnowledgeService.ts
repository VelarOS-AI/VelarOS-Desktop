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

class KnowledgeService {
  private registered = false

  constructor(private readonly knowledgeDomainService: KnowledgeDomainService) {}

  async warmup(): Promise<void> {
    await this.knowledgeDomainService.warmup()

    try {
      const result = await this.knowledgeDomainService.runStartupMaintenance()
      if (result.reindexedDocuments > 0 || result.failedReindexes > 0) {
        log.info('knowledge startup maintenance completed', result)
      }
    } catch (error) {
      log.warn('knowledge startup maintenance failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  /** @deprecated 请使用 KnowledgeIpcAdapter.register()，本方法仅保留向后兼容 */
  registerHandlers(): void {
    // no-op：IPC 注册已迁移到 KnowledgeIpcAdapter
  }

  async getDiagnostics(): Promise<KnowledgeDiagnostics> {
    return this.knowledgeDomainService.getDiagnostics()
  }

  async reindexKnowledge(
    options: KnowledgeReindexOptions = {},
  ): Promise<KnowledgeReindexResult> {
    return this.knowledgeDomainService.reindexKnowledge(options)
  }

  async syncWorkspace(
    workspaceRoot: string,
    options: KnowledgeWorkspaceSyncOptions = {},
  ): Promise<KnowledgeWorkspaceSyncResult> {
    return this.knowledgeDomainService.ensureWorkspaceSynced(workspaceRoot, options)
  }

  close(): void {
    this.knowledgeDomainService.close()
  }
}

export { KnowledgeService }
