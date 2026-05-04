/**
 * ChatIpcAdapter — Chat / Execution 相关 IPC 注册适配器
 *
 * 职责：只负责 ipcMain.handle 注册 + 参数校验，
 * 业务逻辑全部委托给 ChatService / ExecutionService。
 * 这样 Service 层不再直接依赖 Electron ipcMain，可独立单测。
 */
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
import type { ChatService } from '../services/chat/ChatService'

export class ChatIpcAdapter {
  private registered = false

  constructor(private readonly chatService: ChatService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      await this.chatService.handleSend(win, payload)
    })

    ipcMain.handle(
      IpcChannel.Execution_ProvideInput,
      async (_event, payload: ExecutionProvideInputRequest) => {
        this.chatService.handleProvideInput(payload)
      }
    )

    ipcMain.handle(
      IpcChannel.Execution_ResolveConfirmation,
      async (_event, payload: ExecutionResolveConfirmationRequest) => {
        this.chatService.handleResolveConfirmation(payload)
      }
    )

    ipcMain.handle(IpcChannel.Chat_Abort, (event, payload: ChatAbortRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      this.chatService.handleAbort(win?.id ?? null, payload)
    })

    ipcMain.handle(
      IpcChannel.Chat_GetStreamSnapshots,
      (_event, payload?: ChatStreamSnapshotRequest) =>
        this.chatService.handleGetStreamSnapshots(payload)
    )

    ipcMain.handle(
      IpcChannel.Chat_PersistSessionWorkspacePayloads,
      async (_event, payload: ChatPersistSessionWorkspacePayloadsRequest) =>
        Result.wrap(async () => this.chatService.handlePersistSessionWorkspacePayloads(payload))
    )

    ipcMain.handle(
      IpcChannel.Chat_LoadSessionWorkspacePayloads,
      async (_event, payload: ChatLoadSessionWorkspacePayloadRequest) =>
        Result.wrap(async () => this.chatService.handleLoadSessionWorkspacePayloads(payload))
    )

    this.registered = true
  }
}
