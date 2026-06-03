/**
 * ChatIpc — Chat / Execution 相关 IPC 注册适配器
 *
 * 职责：只负责 ipcMain.handle 注册 + 参数校验，
 * 业务逻辑全部委托给 ChatService / ExecutionService。
 * 这样 Service 层不再直接依赖 Electron ipcMain，可独立单测。
 */
import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import type {
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatLoadOlderMessagesRequest,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ChatSessionSearchRequest,
  ChatSessionWorkspacePayloadSnapshot,
  ChatStreamSnapshotRequest,
  ChatTranslateThinkingRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@shared/types'

import { IpcEndpoint } from '../ipc/Base'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'

import type { ChatService } from './Service'

class ChatIpc extends IpcEndpoint {
  constructor(private readonly chatService: ChatService) {
    super()
  }

  /** 注册聊天、执行输入和流快照相关 IPC。 */
  protected registerHandlers(): void {
    this.handleRaw(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      // TODO[主链路-08]: 一轮用户消息从 renderer 的 chat:send 到这里；先取发送窗口，后续 stream 事件会回传到这个窗口。
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      // TODO[主链路-09]: IPC 层只做协议/窗口绑定，真正的执行从 ChatService.handleSend 开始下沉。
      await this.chatService.handleSend(win, payload)
    })

    this.handleRaw(
      IpcChannel.Execution_ProvideInput,
      (_event, payload: ExecutionProvideInputRequest): void => {
        // 等待输入的执行通过这个通道恢复；模型侧统一使用用户动作卡表单。
        this.chatService.handleProvideInput(payload)
      }
    )

    this.handleRaw(
      IpcChannel.Execution_ProvideGuidance,
      (_event, payload: ExecutionProvideGuidanceRequest): void => {
        // 运行中的非阻塞引导会在下一次 agent loop 作为一条用户消息消费一次。
        this.chatService.handleProvideGuidance(payload)
      }
    )

    this.handleRaw(
      IpcChannel.Execution_ResolveConfirmation,
      (_event, payload: ExecutionResolveConfirmationRequest): void => {
        // confirmation 工具通过这个通道接收用户同意/拒绝结果。
        this.chatService.handleResolveConfirmation(payload)
      }
    )

    this.handleResult(
      IpcChannel.Execution_HasPendingInteraction,
      async (_event, payload: ExecutionHasPendingInteractionRequest) =>
        this.chatService.handleHasPendingInteraction(payload)
    )

    this.handleRaw(IpcChannel.Chat_Abort, (event, payload: ChatAbortRequest): void => {
      // Abort 按窗口隔离；找不到窗口时传 null，由服务层走更保守的处理。
      const win = BrowserWindow.fromWebContents(event.sender)
      this.chatService.handleAbort(toNullable(win?.id), payload)
    })

    this.handleResult(
      IpcChannel.Chat_TranslateThinking,
      (_event, payload: ChatTranslateThinkingRequest) =>
        this.chatService.handleTranslateThinking(payload)
    )

    this.handleResult(
      IpcChannel.Chat_CompactContext,
      (_event, payload: ChatCompactContextRequest) => this.chatService.handleCompactContext(payload)
    )

    this.handleRaw(
      IpcChannel.Chat_GetStreamSnapshots,
      (_event, payload?: LooseOptional<ChatStreamSnapshotRequest>) =>
        this.chatService.handleGetStreamSnapshots(payload || undefined)
    )

    this.handleResult(
      IpcChannel.Chat_PersistSessionWorkspacePayloads,
      (_event, payload: ChatPersistSessionWorkspacePayloadsRequest): Promise<void> =>
        // 持久化类调用用 Result 包装，renderer 可按 ok/error 统一处理。
        this.chatService.handlePersistSessionWorkspacePayloads(payload)
    )

    // sendSync 通道：beforeunload 时渲染层用 ipcRenderer.sendSync 同步写入，
    // 主进程用 saveSessionPayloadsSync（writeFileSync）保证关窗前数据已落盘。
    this.handleSync(
      IpcChannel.Chat_PersistSessionWorkspacePayloadsSync,
      (_event, payload: ChatPersistSessionWorkspacePayloadsRequest): void => {
        // sendSync 必须同步设置 returnValue，否则渲染进程会挂起。
        // 注意：必须先完成同步写入，再设置 returnValue——
        // 设置 returnValue 会立即解除渲染进程的阻塞，若写入未完成则进程可能已退出。
        this.chatService.handlePersistSessionWorkspacePayloadsSync(payload)
      }
    )

    this.handleResult(
      IpcChannel.Chat_LoadSessionWorkspacePayloads,
      (
        _event,
        payload: ChatLoadSessionWorkspacePayloadRequest
      ): Promise<ChatSessionWorkspacePayloadSnapshot> =>
        this.chatService.handleLoadSessionWorkspacePayloads(payload)
    )

    this.handleResult(
      IpcChannel.Chat_GetContextRetrievalIndexDiagnostics,
      (_event, payload: ChatContextRetrievalIndexDiagnosticsRequest) =>
        this.chatService.handleGetContextRetrievalIndexDiagnostics(payload)
    )

    // ── Session State（完整磁盘存储） ───────────────────────────────────────────

    this.handleResult(
      IpcChannel.Chat_SaveSessionState,
      (_event, payload: ChatSaveSessionStateRequest): Promise<void> =>
        this.chatService.handleSaveSessionState(payload)
    )

    // sendSync 版本： beforeunload 时渲染层用 ipcRenderer.sendSync 同步写入。
    this.handleSync(
      IpcChannel.Chat_SaveSessionStateSync,
      (_event, payload: ChatSaveSessionStateRequest): void =>
        this.chatService.handleSaveSessionStateSync(payload)
    )

    this.handleResult(IpcChannel.Chat_LoadAllSessionStates, () =>
      this.chatService.handleLoadAllSessionStates()
    )

    this.handleResult(IpcChannel.Chat_SearchSessions, (_event, payload: ChatSessionSearchRequest) =>
      embeddingChatProviderContext.runWithManualEmbedding(() =>
        this.chatService.handleSearchSessions(payload)
      )
    )

    this.handleResult(
      IpcChannel.Chat_LoadOlderMessages,
      (_event, payload: ChatLoadOlderMessagesRequest) =>
        this.chatService.handleLoadOlderMessages(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ListActiveContext,
      (_event, payload: ChatActiveContextRequest) =>
        this.chatService.handleListActiveContext(payload)
    )

    this.handleResult(
      IpcChannel.Chat_AssessActiveContextGovernance,
      (_event, payload: ChatAssessActiveContextGovernanceRequest) =>
        this.chatService.handleAssessActiveContextGovernance(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ApplyActiveContextGovernance,
      (_event, payload: ChatApplyActiveContextGovernanceRequest) =>
        this.chatService.handleApplyActiveContextGovernance(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ArchiveActiveContext,
      (_event, payload: ChatArchiveActiveContextRequest) =>
        this.chatService.handleArchiveActiveContext(payload)
    )
  }
}

export { ChatIpc, ChatIpc as ChatIpcAdapter }
