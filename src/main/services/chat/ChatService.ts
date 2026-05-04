import { BrowserWindow } from 'electron'
import type {
  ChatAbortRequest,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSendRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@shared/types'
import type { ChatStreamSnapshotRequest } from '@shared/types'
import { ExecutionService } from '../../domain/execution'
import { ChatExecutionCoordinator } from './ChatHelper'
import type { ChatSessionWorkspacePayloadStore } from '../../storage/chat/ChatSessionWorkspacePayloadStore'
import { chatStreamSnapshotStore } from './utils/ChatStreamSnapshotStore'

/**
 * ChatService — 纯业务逻辑层（不依赖 Electron ipcMain）
 *
 * IPC 注册职责已迁移到 src/main/ipc/ChatIpcAdapter.ts，
 * 本类只暴露可独立单测的 handle* 方法。
 */
class ChatService {
  private readonly log = Log.tag('ChatService')

  constructor(
    private readonly executionService: ExecutionService,
    private readonly executionCoordinator: ChatExecutionCoordinator,
    private readonly workspacePayloadStore: ChatSessionWorkspacePayloadStore
  ) {}

  // ─── IPC 处理方法（由 ChatIpcAdapter 调用） ───────────────────────────────

  async handleSend(win: BrowserWindow, payload: ChatSendRequest): Promise<void> {
    await this.executionCoordinator.run(win, payload)
  }

  handleProvideInput(payload: ExecutionProvideInputRequest): void {
    this.executionService.provideInputForSourceSession(payload)
  }

  handleResolveConfirmation(payload: ExecutionResolveConfirmationRequest): void {
    this.executionService.resolveConfirmationForSourceSession(payload)
  }

  handleAbort(winId: number | null, payload: ChatAbortRequest): void {
    if (!payload?.sessionId) return
    this.executionService.abortSourceSession(payload.sessionId)
    if (winId !== null) {
      this.log.info('stream abort requested', { winId, sessionId: payload.sessionId })
    }
  }

  handleGetStreamSnapshots(payload?: ChatStreamSnapshotRequest): ReturnType<typeof chatStreamSnapshotStore.getSnapshots> {
    return chatStreamSnapshotStore.getSnapshots(payload?.cursors)
  }

  async handlePersistSessionWorkspacePayloads(
    payload: ChatPersistSessionWorkspacePayloadsRequest
  ): Promise<void> {
    const sessions = Array.isArray(payload?.sessions) ? payload.sessions : []
    await Promise.all(
      sessions.map((session) => this.workspacePayloadStore.saveSessionPayloads(session))
    )
  }

  async handleLoadSessionWorkspacePayloads(
    payload: ChatLoadSessionWorkspacePayloadRequest
  ): Promise<ReturnType<ChatSessionWorkspacePayloadStore['loadSessionPayloads']>> {
    return this.workspacePayloadStore.loadSessionPayloads(payload?.sessionId ?? '')
  }

  // ─── 兼容旧调用（保持 registerHandlers 签名，委托给 ChatIpcAdapter） ────────
  /** @deprecated 请使用 ChatIpcAdapter.register()，本方法仅保留向后兼容 */
  registerHandlers(): void {
    // no-op：IPC 注册已迁移到 ChatIpcAdapter
  }
}
export { ChatService }
