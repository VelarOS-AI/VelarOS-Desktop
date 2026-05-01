import { ipcMain, BrowserWindow } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  ChatAbortRequest,
  ChatStreamSnapshotRequest,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSendRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@shared/types'
import { ExecutionService } from '../../domain/execution'
import { ChatExecutionCoordinator } from './ChatHelper'
import type { ChatSessionWorkspacePayloadStore } from '../../storage/chat/ChatSessionWorkspacePayloadStore'
import { chatStreamSnapshotStore } from './utils/ChatStreamSnapshotStore'

class ChatService {
  private readonly log = Log.tag('ChatService')

  constructor(
    private readonly executionService: ExecutionService,
    private readonly executionCoordinator: ChatExecutionCoordinator,
    private readonly workspacePayloadStore: ChatSessionWorkspacePayloadStore
  ) {}

  registerHandlers(): void {
    // ── 发送消息 ────────────────────────────────────────────────────────────
    ipcMain.handle(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      await this.executionCoordinator.run(win, payload)
    })

    ipcMain.handle(
      IpcChannel.Execution_ProvideInput,
      async (_event, payload: ExecutionProvideInputRequest) => {
        this.executionService.provideInputForSourceSession(payload)
      }
    )

    ipcMain.handle(
      IpcChannel.Execution_ResolveConfirmation,
      async (_event, payload: ExecutionResolveConfirmationRequest) => {
        this.executionService.resolveConfirmationForSourceSession(payload)
      }
    )

    // ── 中止当前流 ──────────────────────────────────────────────────────────
    ipcMain.handle(IpcChannel.Chat_Abort, (event, payload: ChatAbortRequest) => {
      if (!payload?.sessionId) {
        return
      }

      const win = BrowserWindow.fromWebContents(event.sender)
      this.executionService.abortSourceSession(payload.sessionId)
      if (win) {
        this.log.info('stream abort requested', {
          winId: win.id,
          sessionId: payload.sessionId,
        })
      }
    })

    ipcMain.handle(
      IpcChannel.Chat_GetStreamSnapshots,
      (_event, payload?: ChatStreamSnapshotRequest) =>
        chatStreamSnapshotStore.getSnapshots(payload?.cursors)
    )

    ipcMain.handle(
      IpcChannel.Chat_PersistSessionWorkspacePayloads,
      async (_event, payload: ChatPersistSessionWorkspacePayloadsRequest) =>
        Result.wrap(async () => {
          const sessions = Array.isArray(payload?.sessions) ? payload.sessions : []
          await Promise.all(
            sessions.map((session) => this.workspacePayloadStore.saveSessionPayloads(session))
          )
        })
    )

    ipcMain.handle(
      IpcChannel.Chat_LoadSessionWorkspacePayloads,
      async (_event, payload: ChatLoadSessionWorkspacePayloadRequest) =>
        Result.wrap(async () =>
          this.workspacePayloadStore.loadSessionPayloads(payload?.sessionId ?? '')
        )
    )
  }
}
export { ChatService }
