/**
 * `Chat` / `Execution` **IPC 注册层**。
 *
 * ## 职责边界
 * - **只做**：`ipcMain.handle` / `sendSync` 注册、从 `event` 解析 `BrowserWindow`、类型化 `payload`
 * - **不做**：业务逻辑（全部委托 {@link ChatService}）
 *
 * ## 与 ChatService 的关系
 * 这样 `Service` 不依赖 Electron `ipcMain`，单元测试可直接 `new ChatService(mock…)`。
 *
 * ## 通道分类
 * | 类型 | 示例 | 说明 |
 * |------|------|------|
 * | `handleRaw` | `Chat_Send`, `Chat_Abort` | 无统一 `Result` 包装 |
 * | `handleResult` | `Chat_SearchSessions` | `Promise` 结果包装 `ok`/`error` |
 * | `handleSync` | `Chat_SaveSessionStateSync` | `beforeunload` 同步落盘 |
 */
import type {
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatArchiveActiveDirectiveRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatGetGoalLifecycleRequest,
  ChatHookBridgePingEvent,
  ChatLoadSessionPayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatPersistSessionPayloadsRequest,
  ChatSaveFolderRegistryRequest,
  ChatSessionPayloadSnapshot,
  ChatSessionSearchRequest,
  ChatStreamSnapshotRequest,
  ChatUpdateGoalLifecycleRequest,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionResolveConfirmationRequest,
} from '@velaros-ai/agent/protocol'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { BrowserWindow } from 'electron'

import type { ChatBrowserPreviewStreamRequest } from '@velaros/ipc'
import {
  type ChatGenerateSuggestionsRequest,
  type ChatHookTaskFailureRequest,
  type ChatLoadOlderMessagesRequest,
  type ChatSaveSessionStateRequest,
  type ChatSendRequest,
  type ChatSummarizeForHandoffRequest,
  type ChatTranslateThinkingRequest,
  type ChatTurnContextPeekRequest,
  type DesktopSessionRequest,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { velarHookBridgePing, velarHookBridgeReady } from '../hooks/VelarHookBridgeReady'
import { velarHookTaskDelivery } from '../hooks/VelarHookTaskDelivery'
import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { ChatService } from './Service'

class ChatIpc extends IpcEndpoint {
  private readonly browserPreviewStreamStops = new Map<number, () => Promise<void>>()

  constructor(private readonly chatService: ChatService) {
    super()
  }

  private readonly stopBrowserPreviewStream = async (senderId: number): Promise<void> => {
    const stop = this.browserPreviewStreamStops.get(senderId)
    if (!stop) return
    this.browserPreviewStreamStops.delete(senderId)
    await stop()
  }

  /** 注册 chat + execution 相关全部 IPC handler。 */
  protected registerHandlers(): void {
    this.chatService.subscribeTaskApprovals((sessionId) => {
      typedIpc.renderer.broadcast(IpcChannel.Chat_TaskApprovalsChanged, { sessionId })
    })
    this.chatService.subscribeActiveDirectivesChanged((sessionId) => {
      typedIpc.renderer.broadcast(IpcChannel.Chat_ActiveDirectivesChanged, { sessionId })
    })

    this.handleRaw(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      cloudSessionAccess.assertAuthenticated()
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new AppError('UNAVAILABLE', 'Chat sender window is unavailable.')
      if (payload.hookSubmission) {
        await velarHookTaskDelivery.submit(
          event.sender.id,
          payload.hookSubmission,
          payload.sessionId,
          (onSubmitted) => this.chatService.handleSend(win, payload, onSubmitted)
        )
        return
      }
      await this.chatService.handleSend(win, payload)
    })

    this.handleRaw(
      IpcChannel.Execution_ProvideInput,
      async (_event, payload: ExecutionProvideInputRequest): Promise<void> => {
        await this.chatService.handleProvideInput(payload)
      }
    )

    this.handleRaw(
      IpcChannel.Execution_ProvideGuidance,
      async (_event, payload: ExecutionProvideGuidanceRequest): Promise<void> => {
        await this.chatService.handleProvideGuidance(payload)
      }
    )

    this.handleRaw(
      IpcChannel.Execution_ResolveConfirmation,
      async (_event, payload: ExecutionResolveConfirmationRequest): Promise<void> => {
        await this.chatService.handleResolveConfirmation(payload)
      }
    )

    this.handleResult(
      IpcChannel.Execution_HasPendingInteraction,
      async (event, payload: ExecutionHasPendingInteractionRequest) =>
        this.chatService.handleHasPendingInteraction(
          payload,
          toNullable(BrowserWindow.fromWebContents(event.sender))
        )
    )

    this.handleResult(
      IpcChannel.Execution_AbortSubAgentWorker,
      async (_event, payload: ExecutionAbortSubAgentWorkerRequest) =>
        this.chatService.handleAbortSubAgentWorker(payload)
    )

    this.handleResult(
      IpcChannel.Execution_RelaySubAgentGuidance,
      async (_event, payload: ExecutionRelaySubAgentGuidanceRequest) =>
        this.chatService.handleRelaySubAgentGuidance(payload)
    )

    this.handleRaw(IpcChannel.Chat_Abort, async (event, payload: ChatAbortRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return this.chatService.handleAbortAndReport(toNullable(win), payload)
    })

    this.handleResult(
      IpcChannel.Chat_TranslateThinking,
      (_event, payload: ChatTranslateThinkingRequest) =>
        this.chatService.handleTranslateThinking(payload)
    )

    this.handleResult(
      IpcChannel.Chat_SummarizeForHandoff,
      (_event, payload: ChatSummarizeForHandoffRequest) =>
        this.chatService.handleSummarizeForHandoff(payload)
    )

    this.handleResult(
      IpcChannel.Chat_GenerateSuggestions,
      (_event, payload: ChatGenerateSuggestionsRequest) =>
        this.chatService.handleGenerateSuggestions(payload)
    )

    this.handleResult(IpcChannel.Chat_TaskApprovals, (_event, payload) =>
      this.chatService.handleTaskApprovals(payload.sessionId)
    )
    this.handleResult(IpcChannel.Chat_RevokeTaskApproval, (_event, payload) =>
      this.chatService.handleRevokeTaskApproval(payload.sessionId, payload.id)
    )

    this.handleRaw(IpcChannel.Chat_TurnContextPeek, (_event, payload: ChatTurnContextPeekRequest) =>
      this.chatService.handleTurnContextPeek(payload)
    )

    this.handleResult(IpcChannel.Chat_SetTurnContextSourcePaused, (_event, payload) =>
      this.chatService.handleSetTurnContextSourcePaused(payload)
    )
    this.handleResult(IpcChannel.Chat_TransferHandoffContext, (_event, payload) =>
      this.chatService.handleTransferHandoffContext(payload)
    )

    // hook 桥就绪上报：主进程据此决定何时可以向该窗口投递 Chat_HookSendTask。
    this.handleRaw(IpcChannel.Chat_HookBridgeReady, (event): void => {
      cloudSessionAccess.assertAuthenticated()
      const webContentsId = event.sender.id
      velarHookBridgeReady.markReady(webContentsId)
      event.sender.once('destroyed', () => velarHookBridgeReady.forget(webContentsId))
    })

    // hook 桥活性 pong：renderer 对 Chat_HookBridgePing(nonce) 的回执，证明桥监听真在消费事件。
    this.handleRaw(
      IpcChannel.Chat_HookBridgePong,
      (_event, payload: ChatHookBridgePingEvent): void => {
        cloudSessionAccess.assertAuthenticated()
        velarHookBridgePing.resolvePong(payload.nonce)
      }
    )

    this.handleRaw(
      IpcChannel.Chat_HookTaskFailed,
      (event, payload: ChatHookTaskFailureRequest): void => {
        cloudSessionAccess.assertAuthenticated()
        velarHookTaskDelivery.fail(event.sender.id, payload)
      }
    )

    this.handleRaw(
      IpcChannel.Chat_GetStreamSnapshots,
      (_event, payload?: LooseOptional<ChatStreamSnapshotRequest>) =>
        this.chatService.handleGetStreamSnapshots(payload || undefined)
    )

    this.handleResult(
      IpcChannel.Chat_PersistSessionWorkspacePayloads,
      (_event, payload: ChatPersistSessionPayloadsRequest): Promise<void> =>
        this.chatService.handlePersistSessionWorkspacePayloads(payload)
    )

    /** beforeunload：须同步 writeFileSync，returnValue 解除阻塞前必须写完。 */
    this.handleSync(
      IpcChannel.Chat_PersistSessionWorkspacePayloadsSync,
      (_event, payload: ChatPersistSessionPayloadsRequest): void => {
        this.chatService.handlePersistSessionWorkspacePayloadsSync(payload)
      }
    )

    this.handleResult(
      IpcChannel.Chat_LoadSessionWorkspacePayloads,
      (_event, payload: ChatLoadSessionPayloadRequest): Promise<ChatSessionPayloadSnapshot> =>
        this.chatService.handleLoadSessionWorkspacePayloads(payload)
    )

    this.handleResult(
      IpcChannel.Chat_GetContextRetrievalIndexDiagnostics,
      (_event, payload: ChatContextRetrievalIndexDiagnosticsRequest) =>
        this.chatService.handleGetContextRetrievalIndexDiagnostics(payload)
    )

    this.handleResult(
      IpcChannel.Chat_StartBrowserPreviewStream,
      async (event, payload: ChatBrowserPreviewStreamRequest): Promise<void> => {
        const senderId = event.sender.id
        await this.stopBrowserPreviewStream(senderId)
        const stop = await this.chatService.handleStartBrowserPreviewStream(
          payload,
          (previewEvent) => {
            if (event.sender.isDestroyed()) return
            typedIpc.renderer.send(event.sender, IpcChannel.Chat_BrowserPreviewEvent, previewEvent)
          }
        )
        if (event.sender.isDestroyed()) {
          await stop()
          return
        }
        this.browserPreviewStreamStops.set(senderId, stop)
        event.sender.once('destroyed', () => {
          void this.stopBrowserPreviewStream(senderId).catch(
            () => undefined /* arch-guard:silent-catch-ok sender 已销毁，停止预览流是尽力而为 */
          )
        })
      }
    )

    this.handleResult(IpcChannel.Chat_StopBrowserPreviewStream, (event): Promise<void> =>
      this.stopBrowserPreviewStream(event.sender.id)
    )

    this.handleResult(
      IpcChannel.Chat_SaveSessionState,
      (_event, payload: ChatSaveSessionStateRequest): Promise<void> =>
        this.chatService.handleSaveSessionState(payload)
    )

    this.handleResult(
      IpcChannel.Chat_DeleteSessionState,
      (_event, payload: DesktopSessionRequest): Promise<void> =>
        this.chatService.handleDeleteSessionState(payload)
    )

    this.handleSync(
      IpcChannel.Chat_SaveSessionStateSync,
      (_event, payload: ChatSaveSessionStateRequest): void =>
        this.chatService.handleSaveSessionStateSync(payload)
    )

    this.handleResult(IpcChannel.Chat_LoadAllSessionStates, () =>
      this.chatService.handleLoadAllSessionStates()
    )

    this.handleResult(IpcChannel.Chat_LoadStartupSessionState, () =>
      this.chatService.handleLoadStartupSessionState()
    )

    this.handleResult(
      IpcChannel.Chat_SaveFolderRegistry,
      (_event, payload: ChatSaveFolderRegistryRequest): Promise<void> =>
        this.chatService.handleSaveFolderRegistry(payload)
    )

    this.handleSyncResult(
      IpcChannel.Chat_SaveFolderRegistrySync,
      (_event, payload: ChatSaveFolderRegistryRequest): void =>
        this.chatService.handleSaveFolderRegistrySync(payload)
    )

    this.handleResult(IpcChannel.Chat_LoadFolderRegistry, () =>
      this.chatService.handleLoadFolderRegistry()
    )

    this.handleResult(IpcChannel.Chat_SearchSessions, (_event, payload: ChatSessionSearchRequest) =>
      this.chatService.handleSearchSessions(payload)
    )

    this.handleResult(
      IpcChannel.Chat_LoadOlderMessages,
      (_event, payload: ChatLoadOlderMessagesRequest) =>
        this.chatService.handleLoadOlderMessages(payload)
    )

    this.handleResult(
      IpcChannel.Chat_LoadWorkerThreadDetail,
      (_event, payload: ChatLoadWorkerThreadDetailRequest) =>
        this.chatService.handleLoadWorkerThreadDetail(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ListActiveContext,
      (_event, payload: ChatActiveContextRequest) =>
        this.chatService.handleListActiveContext(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ListActiveDirectives,
      (_event, payload: ChatActiveContextRequest) =>
        this.chatService.handleListActiveDirectives(payload)
    )

    this.handleResult(
      IpcChannel.Chat_ArchiveActiveDirective,
      (_event, payload: ChatArchiveActiveDirectiveRequest) =>
        this.chatService.handleArchiveActiveDirective(payload)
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

    this.handleResult(
      IpcChannel.Chat_UpdateGoalLifecycle,
      (event, payload: ChatUpdateGoalLifecycleRequest) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        return this.chatService.handleUpdateGoalLifecycle(toNullable(win), payload)
      }
    )

    this.handleResult(
      IpcChannel.Chat_GetGoalLifecycle,
      (_event, payload: ChatGetGoalLifecycleRequest) =>
        this.chatService.handleGetGoalLifecycle(payload)
    )
  }
}

export { ChatIpc }
