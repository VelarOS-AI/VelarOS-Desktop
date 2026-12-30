import type { ChatUpdateGoalLifecycleRequest } from '@velaros/ipc'
import { type ChatHookTaskFailureRequest, type ChatSendRequest } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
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
  ExecutionAnswerInteractionRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionProvideGuidanceRequest,
} from '@velaros/ipc/protocol'
import { BrowserWindow } from 'electron'

import { toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { ChatService } from '../../application/services/ChatService'
import type { HookBridgeApi } from '../hooks/HookBridge'
import type { HookTaskDeliveryApi } from '../hooks/VelarHookTaskDeliveryRegistry'

import { IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

const LocalChatAuthorization = Object.freeze({ assertCurrent: (): void => undefined })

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
    this.onRelease(
      this.chatService.subscribeWorkingNotesChanged((sessionId) => {
        typedIpc.renderer.broadcast(IpcChannel.Chat_WorkingNotesChanged, { sessionId })
      })
    )
    this.onRelease(
      this.chatService.subscribeReviewChanged((sessionId) => {
        typedIpc.renderer.broadcast(IpcChannel.Chat_ReviewChanged, { sessionId })
      })
    )
    this.handleResult(IpcChannel.Chat_GetReview, (_event, payload) =>
      this.chatService.handleGetReview(payload.sessionId)
    )
    this.handleResult(IpcChannel.Chat_AnswerReview, (_event, payload) =>
      this.chatService.handleAnswerReview(payload)
    )
    this.handleResult(IpcChannel.Chat_ListWorkingNotes, (_event, payload) =>
      this.chatService.handleListWorkingNotes(payload)
    )
    this.handleResult(IpcChannel.Chat_ReadWorkingNote, (_event, payload) =>
      this.chatService.handleReadWorkingNote(payload)
    )
    this.handleResult(IpcChannel.Chat_GetDebugTrace, (_event, payload) =>
      this.chatService.handleGetDebugTrace(payload)
    )

    this.handleRaw(IpcChannel.Chat_Send, async (event, payload: ChatSendRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new AppError('UNAVAILABLE', 'Chat sender window is unavailable.')
      if (payload.hookSubmission) {
        await this.hookTaskDelivery.submit(
          event.sender.id,
          payload.hookSubmission,
          payload.sessionId,
          (onSubmitted, deliveryAuthorization, signal) =>
            this.chatService.handleSend(payload, deliveryAuthorization, onSubmitted, signal)
        )
        return
      }
      // 普通聊天使用本机模型配置，不依赖 VelarOS Cloud 登录态。
      await this.chatService.handleSend(payload, LocalChatAuthorization)
    })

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
      async (_event, payload: ExecutionHasPendingInteractionRequest) =>
        this.chatService.handleHasPendingInteraction(payload)
    )

    this.handleRaw(IpcChannel.Chat_Abort, async (event, payload: ChatAbortRequest) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return this.chatService.handleAbortAndReport(toNullable(win), payload)
    })

    // hook 桥就绪上报：主进程据此决定何时可以向该窗口投递 Chat_HookSendTask。
    this.handleRaw(IpcChannel.Chat_HookBridgeReady, (event): void => {
      this.hookBridge.markReady(event.sender)
    })

    // hook 桥活性 pong：renderer 对 Chat_HookBridgePing(nonce) 的回执，证明桥监听真在消费事件。
    this.handleRaw(
      IpcChannel.Chat_HookBridgePong,
      (event, payload: ChatHookBridgePingEvent): void => {
        this.hookBridge.resolvePong(event.sender.id, payload.nonce)
      }
    )

    this.handleRaw(
      IpcChannel.Chat_HookTaskFailed,
      (event, payload: ChatHookTaskFailureRequest): void => {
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
      (_event, payload: ChatUpdateGoalLifecycleRequest) =>
        this.chatService.handleUpdateGoalLifecycle(payload)
    )

    this.handleResult(
      IpcChannel.Chat_GetGoalLifecycle,
      (_event, payload: ChatGetGoalLifecycleRequest) =>
        this.chatService.handleGetGoalLifecycle(payload)
    )
  }
}

export { ChatIpc }
