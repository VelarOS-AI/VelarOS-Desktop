import { ipcMain } from 'electron'
import { AppError } from '@shared/error'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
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

  registerHandlers(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Knowledge_GetDiagnostics, () =>
      Result.wrap(async (): Promise<KnowledgeDiagnostics> => this.getDiagnostics())
    )
    ipcMain.handle(IpcChannel.Knowledge_Reindex, (_event, options?: KnowledgeReindexOptions) =>
      Result.wrap(async (): Promise<KnowledgeReindexResult> => this.reindexKnowledge(options))
    )
    ipcMain.handle(
      IpcChannel.Knowledge_SyncWorkspace,
      (_event, workspaceRoot: string, options?: KnowledgeWorkspaceSyncOptions) =>
        Result.wrap(
          async (): Promise<KnowledgeWorkspaceSyncResult> =>
            this.syncWorkspace(workspaceRoot, options)
        )
    )

    this.registered = true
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
