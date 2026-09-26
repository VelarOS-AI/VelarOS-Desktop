import type { ChatUpdateGoalLifecycleRequest } from '@velaros/ipc'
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
 * | `handleResult` | `Chat_GetGoalLifecycle` | `Promise` 结果包装 `ok`/`error` |
 */
import type {
  ChatAbortRequest,
  ChatGetGoalLifecycleRequest,
  ChatHookBridgePingEvent,
  ChatStreamSnapshotRequest,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionAnswerInteractionRequest,
} from '@velaros/ipc/protocol'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { BrowserWindow } from 'electron'

import {
  type ChatHookTaskFailureRequest,
  type ChatSendRequest,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { sessionAccess } from '../../application/runtime/SessionAccess'
import type { HookBridgeApi } from '../hooks/HookBridge'
import type { HookTaskDeliveryApi } from '../hooks/VelarHookTaskDeliveryRegistry'
import { IpcEndpoint, typedIpc } from './index'

import type { ChatService } from '../../application/services/ChatService'

class ChatIpc extends IpcEndpoint {
  constructor(
    private readonly chatService: ChatService,
    private readonly hookBridge: HookBridgeApi,
    private readonly hookTaskDelivery: HookTaskDeliveryApi
  ) {
    super()
  }

  /** 注册 chat + execution 相关全部 IPC handler。 */
  protected registerHandlers(): void {
    this.chatService.subscribeWorkingNotesChanged((sessionId) => {
      typedIpc.renderer.broadcast(IpcChannel.Chat_WorkingNotesChanged, { sessionId })
    })
    this.handleResult(IpcChannel.Chat_ListWorkingNotes, (_event, payload) =>
      this.chatService.handleListWorkingNotes(payload)
    )
    this.handleResult(IpcChannel.Chat_ReadWorkingNote, (_event, payload) =>
      this.chatService.handleReadWorkingNote(payload)
    )
    this.handleResult(IpcChannel.Chat_SetWorkingNoteResident, (_event, payload) =>
      this.chatService.handleSetWorkingNoteResident(payload)
    )
    this.handleResult(IpcChannel.Chat_GetDebugTrace, (_event, payload) =>
      this.chatService.handleGetDebugTrace(payload)
    )
    this.handleResult(IpcChannel.Chat_GetDebugTurnDetail, (_event, payload) =>
      this.chatService.handleGetDebugTurnDetail(payload)
    )

    this.handleRaw(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      const authorization = sessionAccess.createLease()
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new AppError('UNAVAILABLE', 'Chat sender window is unavailable.')
      if (payload.hookSubmission) {
        await this.hookTaskDelivery.submit(
          event.sender.id,
          payload.hookSubmission,
          payload.sessionId,
          (onSubmitted, deliveryAuthorization) =>
            this.chatService.handleSend(win, payload, deliveryAuthorization, onSubmitted)
        )
        return
      }
      await this.chatService.handleSend(win, payload, authorization)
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
      IpcChannel.Execution_AnswerInteraction,
      async (_event, payload: ExecutionAnswerInteractionRequest): Promise<void> => {
        await this.chatService.handleAnswerInteraction(payload)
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

    this.handleRaw(IpcChannel.Chat_Abort, async (event, payload: ChatAbortRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return this.chatService.handleAbortAndReport(toNullable(win), payload)
    })

    // hook 桥就绪上报：主进程据此决定何时可以向该窗口投递 Chat_HookSendTask。
    this.handleRaw(IpcChannel.Chat_HookBridgeReady, (event): void => {
      sessionAccess.assertAuthenticated()
      this.hookBridge.markReady(event.sender)
    })

    // hook 桥活性 pong：renderer 对 Chat_HookBridgePing(nonce) 的回执，证明桥监听真在消费事件。
    this.handleRaw(
      IpcChannel.Chat_HookBridgePong,
      (event, payload: ChatHookBridgePingEvent): void => {
        sessionAccess.assertAuthenticated()
        this.hookBridge.resolvePong(event.sender.id, payload.nonce)
      }
    )

    this.handleRaw(
      IpcChannel.Chat_HookTaskFailed,
      (event, payload: ChatHookTaskFailureRequest): void => {
        sessionAccess.assertAuthenticated()
        this.hookTaskDelivery.fail(event.sender.id, payload)
      }
    )

    this.handleRaw(
      IpcChannel.Chat_GetStreamSnapshots,
      (_event, payload?: LooseOptional<ChatStreamSnapshotRequest>) =>
        this.chatService.handleGetStreamSnapshots(payload || undefined)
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
