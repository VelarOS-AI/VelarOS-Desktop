/**
 * KnowledgeIpcAdapter — Knowledge 相关 IPC 注册适配器
 */
import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from '@shared/types'
import type { KnowledgeService } from '../services/knowledge/KnowledgeService'

export class KnowledgeIpcAdapter {
  private registered = false

  constructor(private readonly knowledgeService: KnowledgeService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Knowledge_GetDiagnostics, () =>
      Result.wrap(async (): Promise<KnowledgeDiagnostics> => this.knowledgeService.getDiagnostics())
    )
    ipcMain.handle(IpcChannel.Knowledge_Reindex, (_event, options?: KnowledgeReindexOptions) =>
      Result.wrap(async (): Promise<KnowledgeReindexResult> =>
        this.knowledgeService.reindexKnowledge(options)
      )
    )
    ipcMain.handle(
      IpcChannel.Knowledge_SyncWorkspace,
      (_event, workspaceRoot: string, options?: KnowledgeWorkspaceSyncOptions) =>
        Result.wrap(
          async (): Promise<KnowledgeWorkspaceSyncResult> =>
            this.knowledgeService.syncWorkspace(workspaceRoot, options)
        )
    )

    this.registered = true
  }
}
