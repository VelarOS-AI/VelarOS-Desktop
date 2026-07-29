/**
 * KnowledgeIpc — Knowledge 相关 IPC 注册适配器
 */
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from '@velaros-ai/memory/knowledge'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'

import type { KnowledgeService } from './Service'

class KnowledgeIpc extends IpcEndpoint {
  constructor(private readonly knowledgeService: KnowledgeService) {
    super()
  }

  /** 注册知识库诊断、重建索引和工作区同步通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Knowledge_GetDiagnostics,
      (): Promise<KnowledgeDiagnostics> =>
        // 诊断会汇总 SQLite、文件索引和 LanceDB 向量库状态。
        this.knowledgeService.getDiagnostics()
    )
    this.handleResult(
      IpcChannel.Knowledge_Reindex,
      (_event, options?: LooseOptional<KnowledgeReindexOptions>): Promise<KnowledgeReindexResult> =>
        // options 可为空；服务层会选择 pending/failed/outdated 的默认候选。
        this.runWithManualEmbedding(() =>
          this.knowledgeService.reindexKnowledge(options || undefined)
        )
    )
    this.handleResult(
      IpcChannel.Knowledge_SyncWorkspace,
      (
        _event,
        workspaceRoot: string,
        options?: KnowledgeWorkspaceSyncOptions
      ): Promise<KnowledgeWorkspaceSyncResult> =>
        // workspaceRoot 从 renderer 传入，服务层负责校验空路径和同步 TTL。
        this.runWithManualEmbedding(() =>
          this.knowledgeService.syncWorkspace(workspaceRoot, options)
        )
    )
  }

  private runWithManualEmbedding<T>(callback: () => T): T {
    return embeddingChatProviderContext.runWithManualEmbedding(callback)
  }
}

export { KnowledgeIpc, KnowledgeIpc as KnowledgeIpcAdapter }
