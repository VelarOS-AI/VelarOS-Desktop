/**
 * MemoryIpc — Memory 相关 IPC 注册适配器
 */
import { randomUUID } from 'node:crypto'

import { AppError } from '@velaros/core/error'
import type {
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaBackgroundResult,
  MemoryCreateFromChatQaInput,
  MemoryCreateFromChatQaResult,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryDiagnostics,
  MemoryListOptions,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import { embeddingChatProviderContext } from './EmbeddingChatProviderContext'
import type { MemoryService } from './Service'

class MemoryIpc extends IpcEndpoint {
  private readonly timers = new TimerScope({ name: 'MemoryIpc' })

  constructor(private readonly memoryService: MemoryService) {
    super()
  }

  /** 注册记忆增删改查、搜索、诊断和索引维护通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Memory_Upsert,
      (_event, input: MemoryUpsertInput): Promise<MemoryRecord> =>
        // upsert 会在服务层完成字段校验、分块、embedding 和向量索引同步。
        this.runWithManualEmbedding(() => this.memoryService.upsertMemory(input))
    )
    this.handleResult(
      IpcChannel.Memory_ApproveCandidate,
      (_event, id: string): Promise<MemoryRecord> =>
        this.runWithManualEmbedding(() => this.memoryService.approveMemoryCandidate(id))
    )
    this.handleResult(
      IpcChannel.Memory_CreateFromChatQa,
      (_event, input: MemoryCreateFromChatQaInput): Promise<MemoryCreateFromChatQaResult> =>
        // 从聊天问答生成记忆时，由 MemoryService 统一构造标题、摘要和 metadata。
        this.runWithManualEmbeddingForTrigger(input.trigger, () =>
          this.memoryService.createMemoryFromChatQa(input)
        )
    )
    this.handleResult(
      IpcChannel.Memory_CreateFromChatQaBackground,
      (event, input: MemoryCreateFromChatQaInput): MemoryCreateFromChatQaBackgroundResult => {
        const jobId = randomUUID()
        const sender = event.sender

        this.timers.after(0, () => {
          void this.runChatQaMemoryJob(jobId, input, (payload) => {
            if (!sender.isDestroyed()) {
              typedIpc.renderer.send(sender, IpcChannel.Memory_BackgroundJobFinished, payload)
            }
          })
        })

        return { jobId }
      }
    )
    this.handleResult(
      IpcChannel.Memory_DeleteAfterCheckpoint,
      (
        _event,
        input: MemoryDeleteAfterCheckpointInput
      ): Promise<MemoryDeleteAfterCheckpointResult> =>
        // checkpoint 回滚用于撤销某次会话之后产生的记忆。
        this.memoryService.deleteMemoriesAfterCheckpoint(input)
    )
    this.handleResult(
      IpcChannel.Memory_Get,
      (_event, id: string): Promise<MemoryRecord> => this.memoryService.getMemory(id)
    )
    this.handleResult(
      IpcChannel.Memory_List,
      (_event, options?: LooseOptional<MemoryListOptions>): Promise<MemoryRecord[]> =>
        this.memoryService.listMemories(options || undefined)
    )
    this.handleResult(
      IpcChannel.Memory_Search,
      (_event, query: string, options?: MemorySearchOptions): Promise<MemorySearchResult[]> =>
        // 搜索会混合 SQLite FTS 和向量召回，IPC 层只转发 query/options。
        this.runWithManualEmbedding(() => this.memoryService.searchMemories(query, options))
    )
    this.handleResult(
      IpcChannel.Memory_SetArchived,
      (_event, id: string, archived: boolean): Promise<MemoryRecord> =>
        this.runWithManualEmbedding(() => this.memoryService.setMemoryArchived(id, archived))
    )
    this.handleResult(
      IpcChannel.Memory_Delete,
      (_event, id: string): Promise<void> => this.memoryService.deleteMemory(id)
    )
    this.handleResult(
      IpcChannel.Memory_GetDiagnostics,
      (): Promise<MemoryDiagnostics> => this.memoryService.getDiagnostics()
    )
    this.handleResult(
      IpcChannel.Memory_Reindex,
      (_event, options?: LooseOptional<MemoryReindexOptions>): Promise<MemoryReindexResult> =>
        // 重建索引支持按 id/status/runtime 过滤。
        this.runWithManualEmbedding(() => this.memoryService.reindexMemories(options || undefined))
    )
    this.handleResult(
      IpcChannel.Memory_Optimize,
      (): Promise<MemoryOptimizeResult> =>
        // 手动触发 LanceDB optimize，清理碎片和旧版本。
        this.memoryService.optimizeVectorStore()
    )
  }

  private async runChatQaMemoryJob(
    jobId: string,
    input: MemoryCreateFromChatQaInput,
    emit: (event: MemoryBackgroundJobFinishedEvent) => void
  ): Promise<void> {
    const basePayload = {
      jobId,
      kind: 'chat-qa' as const,
      input: {
        sessionId: input.sessionId,
        workspaceContextId: input.workspaceContextId?.trim() || undefined,
        userMessageId: input.userMessageId,
        assistantMessageId: input.assistantMessageId,
      },
      trigger: input.trigger ?? 'manual',
    }

    try {
      const result = await this.runWithManualEmbeddingForTrigger(input.trigger, () =>
        this.memoryService.createMemoryFromChatQa(input)
      )
      emit({
        ...basePayload,
        ok: true,
        memory: result.memory,
        skipped: result.skipped,
        skipReason: result.skipReason,
        completedAt: Date.now(),
      })
    } catch (error) {
      emit({
        ...basePayload,
        ok: false,
        error: AppError.from(error).toJSON(),
        completedAt: Date.now(),
      })
    }
  }

  private runWithManualEmbedding<T>(callback: () => T): T {
    return embeddingChatProviderContext.runWithManualEmbedding(callback)
  }

  private runWithManualEmbeddingForTrigger<T>(
    trigger: MemoryCreateFromChatQaInput['trigger'],
    callback: () => T
  ): T {
    if ((trigger ?? 'manual') === 'model') return embeddingChatProviderContext.runWithAnswerEmbedding(callback)
    return this.runWithManualEmbedding(callback)
  }
}

export { MemoryIpc, MemoryIpc as MemoryIpcAdapter }
