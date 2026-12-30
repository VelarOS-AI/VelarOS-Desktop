import type { ChatUpdateGoalLifecycleRequest } from '@velaros/ipc'
import type {
  ChatDebugTraceRequest,
  ChatReviewAnswer,
  ChatListWorkingNotesRequest,
  ChatReadWorkingNoteRequest,
} from '@velaros/ipc'
import type { VelarHookEventInput } from '@velaros/ipc'
import { type ChatSendRequest } from '@velaros/ipc'
import type {
  ChatAbortRequest,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatUpdateGoalLifecycleResponse,
  ExecutionAnswerInteractionRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
} from '@velaros/ipc/protocol'
import type { ChatStreamEventEnvelope, ChatStreamSnapshotRequest } from '@velaros/ipc/protocol'
import { type BrowserWindow } from 'electron'

import { isPresent, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { goalArtifact } from '../../domain/rules/ConversationRules'
import type { ConversationRuntimeApi } from '../runtime/ConversationRuntime'
import type { StreamRecoveryStoreApi } from '../state/StreamRecoveryStore'
interface ChatServiceOptions {
  assertSessionWritable(sessionId: string): void
  conversationRuntime: ConversationRuntimeApi
  recordHookEvent?: (event: VelarHookEventInput) => void
  streamRecovery: Pick<StreamRecoveryStoreApi, 'recordEvent' | 'getSnapshots'>
  sendStreamEvent(window: BrowserWindow, envelope: ChatStreamEventEnvelope): void
}

/**
 * `Chat` 主进程**业务门面**（不注册 `ipcMain`，便于单测）。
 *
 * ## 分层
 * ```
 * ChatIpc（协议 + 窗口绑定）
 *   → ChatService（本类 `handle*`）
 *       → ConversationRuntime
 * ```
 *
 * ## 职责分组
 * | 分组 | 方法 | 委托 |
 * |------|------|------|
 * | 执行 | `handleSend`, `handleAbortAndReport`, `handleProvide*` | `SessionExecutionPort` |
 * | 流 | `handleGetStreamSnapshots` | `streamRecoveryStore` |
 */
class ChatService {
  private readonly conversationRuntime: ConversationRuntimeApi
  private readonly log = Log.tag('ChatService')
  private readonly hookEventRecorder: Nullable<(event: VelarHookEventInput) => void>

  constructor(private readonly options: ChatServiceOptions) {
    this.conversationRuntime = options.conversationRuntime
    this.hookEventRecorder = toNullable(options.recordHookEvent)
  }

  /**
   * 发起一轮 agent 聊天。
   * 两类运行时均在真实准入后返回；本条执行收尾由独立回执观察，终态由执行流投影。
   */
  public async handleSend(
    payload: ChatSendRequest,
    authorization: { assertCurrent(): void },
    onSubmitted?: (completed: Promise<void>) => void,
    signal?: AbortSignal
  ): Promise<void> {
    authorization.assertCurrent()
    this.options.assertSessionWritable(payload.sessionId)
    const runtime = this.conversationRuntime.resolve(payload.sessionId)
    const confirmSubmitted = (): void => {
      this.recordHookEvent('chat.send.accepted', payload.sessionId, {
        commandId: toNullable(payload.hookSubmission?.commandId),
        source: 'chat-service',
      })
      onSubmitted?.(submission.completed)
    }

    // 由运行时在准入成功、开始执行前同步确认。
    authorization.assertCurrent()
    const submission = runtime.submit(payload, authorization, signal)
    // accepted 与 completed 分别观察：Hook 不提前确认，执行失败也不会成为未处理拒绝。
    void submission.completed.catch((error) => {
      this.log.error('Session execution completed with an error', {
        sessionId: payload.sessionId,
        error: AppError.from(error),
      })
    })
    await submission.accepted
    confirmSubmitted()
  }

  /**
   * 注入一条非阻塞用户引导消息，下一轮 agent loop 消费一次。
   * 消息必须是 user role 的 ModelMessage。
   */
  public async handleProvideGuidance(
    payload: ExecutionProvideGuidanceRequest,
    authorization?: { assertCurrent(): void }
  ): Promise<void> {
    const runtime = this.conversationRuntime.resolve(payload.sessionId)
    this.options.assertSessionWritable(payload.sessionId)
    await runtime.guidance(payload.message, authorization)
  }

  /** 交互卡上的回答（选项、表单、确认、登录墙、能力申请）交回当前运行。 */
  public async handleAnswerInteraction(payload: ExecutionAnswerInteractionRequest): Promise<void> {
    const runtime = this.conversationRuntime.resolve(payload.sessionId)
    this.options.assertSessionWritable(payload.sessionId)
    await runtime.answer(payload.requestId, payload.answer)
  }

  /**
   * 查询某 session 是否存在指定 kind 的 pending interaction（UI 禁用发送等）。
   */
  public async handleHasPendingInteraction(
    payload: ExecutionHasPendingInteractionRequest
  ): Promise<ExecutionHasPendingInteractionResult> {
    const runtime = this.conversationRuntime.resolve(payload.sessionId)
    return runtime.pending(payload.kind)
  }

  /**
   * 中止会话的活跃执行并回报有没有停住；界面与 headless 驱动走同一条链路。
   *
   * 判据：`aborted=false` 的含义是「当时根本没有活跃执行」——打错会话、任务早就结束、
   * 或者中止请求晚到了一步。少了这个布尔，hook 的 abort 只能恒回 `requested:true`，调用方
   * 无法把"停住了"和"什么也没发生"分开，中止链路等于不可验证。
   *
   * `reason` 只落 hook 事件账：`ChatAbortRequest` 是包契约（只有 sessionId），中止对模型是硬
   * 切断而不是一条消息，硬塞给内核只会造出一个没人读的字段。
   */
  public async handleAbortAndReport(
    window: Nullable<BrowserWindow>,
    payload: ChatAbortRequest & { reason?: LooseOptional<string> },
    authorization?: { assertCurrent(): void }
  ): Promise<{ aborted: boolean; retainedInputIds?: string[] }> {
    authorization?.assertCurrent()
    if (!payload?.sessionId) return { aborted: false }

    this.recordHookEvent('chat.abort.requested', payload.sessionId, {
      source: 'chat-service',
      reason: toNullable(payload.reason),
    })

    const runtime = this.conversationRuntime.resolve(payload.sessionId)
    authorization?.assertCurrent()
    const result = await runtime.cancel()

    if (window && isPresent(window.id)) {
      this.log.info('stream abort requested', {
        winId: window.id,
        sessionId: payload.sessionId,
      })
    }
    return result
  }

  private recordHookEvent(
    kind: VelarHookEventInput['kind'],
    sessionId: string,
    payload: Record<string, unknown>
  ): void {
    if (!this.hookEventRecorder) return

    try {
      this.hookEventRecorder({
        kind,
        source: 'velar',
        sessionId,
        payload,
      })
    } catch (error) {
      this.log.warn('Velar hook event recording failed', AppError.from(error))
    }
  }

  /**
   * renderer 重连或 tab 恢复时，按 cursor 拉取未消费的 stream delta/event 快照。
   */
  public handleGetStreamSnapshots(
    payload?: ChatStreamSnapshotRequest
  ): ReturnType<StreamRecoveryStoreApi['getSnapshots']> {
    return this.options.streamRecovery.getSnapshots(payload?.cursors)
  }

  public subscribeReviewChanged(listener: (sessionId: string) => void) {
    return this.conversationRuntime.reviews.subscribe(listener)
  }
  public async handleGetReview(sessionId: string) {
    return this.conversationRuntime.reviews.read(sessionId)
  }
  public async handleAnswerReview(answer: ChatReviewAnswer) {
    this.options.assertSessionWritable(answer.sessionId)
    return this.conversationRuntime.reviews.answer(answer)
  }

  public subscribeWorkingNotesChanged(listener: (sessionId: string) => void): () => void {
    return this.conversationRuntime.subscribeNotesChanged(listener)
  }

  public async handleListWorkingNotes(payload: ChatListWorkingNotesRequest) {
    return this.conversationRuntime.listNotes(payload.sessionId, {
      after: payload.after,
      limit: payload.limit,
    })
  }

  public async handleReadWorkingNote(payload: ChatReadWorkingNoteRequest) {
    return this.conversationRuntime.readNote(payload.sessionId, payload)
  }

  /** 调试面板：这个会话（或它的一条支线）的模型回合摘要。 */
  public async handleGetDebugTrace(payload: ChatDebugTraceRequest) {
    return this.conversationRuntime.debugTrace(payload.sessionId, {
      contextId: payload.contextId,
      branch: payload.branch,
      cursor: payload.cursor,
      detailSequence: payload.detailSequence,
      recentBefore: payload.recentBefore,
      auxiliaryOnly: payload.auxiliaryOnly,
      methodsOnly: payload.methodsOnly,
    })
  }

  /** 用户侧按读取版本更新 Platform 目标，持久写入成功后停止活动执行。 */
  public async handleUpdateGoalLifecycle(
    payload: ChatUpdateGoalLifecycleRequest
  ): Promise<ChatUpdateGoalLifecycleResponse> {
    this.options.assertSessionWritable(payload.sessionId)
    const goal = await this.conversationRuntime.controlGoal(payload.sessionId, {
      action: payload.action,
      baseRevision: payload.baseRevision,
    })
    return { goal: goalArtifact(payload.sessionId, goal)! }
  }

  public async handleGetGoalLifecycle(
    payload: ChatGetGoalLifecycleRequest
  ): Promise<ChatGetGoalLifecycleResponse> {
    const goal = await this.conversationRuntime.getGoal(payload.sessionId)
    return { goal: goalArtifact(payload.sessionId, goal) }
  }
}
export { ChatService }
