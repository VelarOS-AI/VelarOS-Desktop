import type { ChatUpdateGoalLifecycleRequest } from '@velaros/ipc'
import type {
  ChatListWorkingNotesRequest,
  ChatReadWorkingNoteRequest,
  ChatSetWorkingNoteResidentRequest,
} from '@velaros/ipc'
import { userFacingError } from '@shared/errors/UserFacingError'
import type { TaskApprovalRecord } from '@velaros-ai/agent/protocol'
import { chatStreamProtocol, type ExecutionService } from '@velaros-ai/agent'
import { goalArtifact } from '../../domain/rules/ConversationRules'
import type {
  ChatAbortRequest,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatUpdateGoalLifecycleResponse,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionAbortSubAgentWorkerResult,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionRelaySubAgentGuidanceResult,
  ExecutionResolveConfirmationRequest,
} from '@velaros-ai/agent/protocol'
import type { ChatStreamSnapshotRequest, ChatStreamEventEnvelope } from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import { isArray, isPresent, Log, toNullable, toOptional } from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'
import { AppError } from '@velaros-ai/core/error'
import type {
  MemoryEvidenceBridge,
  MemoryHostUserMessageEvent,
} from '@velaros-ai/memory/adapter-kernel'
import { type BrowserWindow } from 'electron'

import {
  type ChatSendRequest,
} from '@velaros/ipc'
import type { VelarHookEventInput } from '@velaros/ipc'

import type { ChatFolderRegistryStore } from '../state/ChatFolderRegistryStore'

import type { StreamRecoveryStoreApi } from '../state/StreamRecoveryStore'
import type { SessionExecutionRouterApi } from '../runtime/SessionExecutionRouter'
import type { ConversationRuntimeApi } from '../runtime/ConversationRuntime'
interface ChatServiceOptions {
  folderRegistryStore: ChatFolderRegistryStore
  conversationRuntime: ConversationRuntimeApi
  recordHookEvent?: (event: VelarHookEventInput) => void
  streamRecovery: Pick<StreamRecoveryStoreApi, 'recordEvent' | 'getSnapshots'>
  sendStreamEvent(window: BrowserWindow, envelope: ChatStreamEventEnvelope): void
  execution: SessionExecutionRouterApi
  /** 主进程 Evidence 采集桥；替代 renderer 自动记忆。 */
  memoryEvidenceBridge?: Pick<MemoryEvidenceBridge, 'captureUserMessage'>
}

/**
 * `Chat` 主进程**业务门面**（不注册 `ipcMain`，便于单测）。
 *
 * ## 分层
 * ```
 * ChatIpc（协议 + 窗口绑定）
 *   → ChatService（本类 `handle*`）
 *       → ConversationRuntime / 外部引擎
 * ```
 *
 * ## 职责分组
 * | 分组 | 方法 | 委托 |
 * |------|------|------|
 * | 执行 | `handleSend`, `handleAbort`, `handleProvide*` | `SessionExecutionPort` |
 * | 流 | `handleGetStreamSnapshots` | `streamRecoveryStore` |
 */
class ChatService {
  private readonly conversationRuntime: ConversationRuntimeApi
  private readonly log = Log.tag('ChatService')
  /** 产品文件夹注册表及其写队列由组合根注入。 */
  private readonly folderRegistryStore: ChatFolderRegistryStore
  private readonly hookEventRecorder: Nullable<(event: VelarHookEventInput) => void>
  private readonly memoryEvidenceBridge: Nullable<Pick<MemoryEvidenceBridge, 'captureUserMessage'>>

  constructor(private readonly options: ChatServiceOptions) {
    this.folderRegistryStore = options.folderRegistryStore
    this.conversationRuntime = options.conversationRuntime
    this.hookEventRecorder = toNullable(options.recordHookEvent)
    this.memoryEvidenceBridge = toNullable(options.memoryEvidenceBridge)
  }

  /**
   * 发起一轮 agent 聊天。
   * 两类运行时均在真实准入后返回；本条执行收尾由独立回执观察，终态由执行流投影。
   */
  public async handleSend(
    win: BrowserWindow,
    payload: ChatSendRequest,
    authorization: { assertCurrent(): void },
    onSubmitted?: (completed: Promise<void>) => void
  ): Promise<void> {
    authorization.assertCurrent()
    if (payload.hookSubmission) {
      const folders = (await this.folderRegistryStore.load())?.folders ?? []
      if (!folders.some((folder) => folder.memberSessionIds.includes(payload.sessionId)))
        throw new AppError('VALIDATION', 'Hook target session is not registered.')
    }
    const runtime = await this.options.execution.resolve(payload.sessionId)
    if (payload.hookSubmission && payload.space === 'engine' && runtime.kind !== 'engine')
      throw new AppError('VALIDATION', 'Hook engine session has no execution binding.')
    const confirmSubmitted = (): void => {
      this.recordHookEvent('chat.send.accepted', payload.sessionId, {
        commandId: toNullable(payload.hookSubmission?.commandId),
        messageCount: isArray(payload.messages) ? payload.messages.length : 0,
        workspaceRoot: toNullable(payload.workspaceRoot),
        agentSurfaceId: toNullable(payload.agentSurfaceId),
        source: 'chat-service',
      })
      onSubmitted?.(submission.completed)
    }

    // 由运行时在准入成功、开始执行前同步确认。
    authorization.assertCurrent()
    const submission = runtime.submit(win, payload, () => {
      this.memoryEvidenceBridge?.captureUserMessage(this.toMemoryUserMessageEvent(payload))
    })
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

  private toMemoryUserMessageEvent(payload: ChatSendRequest): MemoryHostUserMessageEvent {
    return {
      sessionId: payload.sessionId,
      workspaceRoot: payload.workspaceRoot,
      contextId: payload.space,
      agentSurfaceId: payload.agentSurfaceId,
      messages: payload.messages.map((message) => ({
        role: message.role,
        textBlocks: message.textBlocks,
        messageId: message.messageId,
        timestamp: message.timestamp,
      })),
    }
  }

  /**
   * 恢复「等待用户输入」的执行（表单/选项卡片提交）。
   * 按 sessionId 定位当前活跃 execution。
   */
  public async handleProvideInput(payload: ExecutionProvideInputRequest): Promise<void> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    await runtime.input(payload.answer)
  }

  /**
   * 注入一条非阻塞用户引导消息，下一轮 agent loop 消费一次。
   * 消息必须是 user role 的 ModelMessage。
   */
  public async handleProvideGuidance(
    payload: ExecutionProvideGuidanceRequest,
    authorization?: { assertCurrent(): void }
  ): Promise<void> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    await runtime.guidance(payload.message, authorization)
  }

  public async handleResolveConfirmation(
    payload: ExecutionResolveConfirmationRequest
  ): Promise<void> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    await runtime.approve(payload)
  }

  /**
   * 查询某 session 是否存在指定 kind 的 pending interaction（UI 禁用发送等）。
   */
  public async handleHasPendingInteraction(
    payload: ExecutionHasPendingInteractionRequest,
    window?: LooseOptional<BrowserWindow>
  ): Promise<ExecutionHasPendingInteractionResult> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    return runtime.pending(payload.kind, toOptional(window))
  }

  /**
   * 中止指定 workspace context 的活跃执行；未指定 context 时按已知 scope 兜底。
   * 若存在活跃执行，立即向发起 abort 的窗口推送 aborted/end 流事件，避免 renderer 仅依赖 agent 收尾。
   */
  public handleAbort(window: Nullable<BrowserWindow>, payload: ChatAbortRequest): void {
    void this.handleAbortAndReport(window, payload).catch((error) => {
      this.log.error('kernel session cancel failed', AppError.from(error))
    })
  }

  /**
   * 同一条中止链路的**等结果**版本：UI 侧不关心（用户已经看到界面停了），headless 驱动关心。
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
  ): Promise<{ aborted: boolean; engine: boolean; retainedInputIds?: string[] }> {
    authorization?.assertCurrent()
    if (!payload?.sessionId) return { aborted: false, engine: false }

    this.recordHookEvent('chat.abort.requested', payload.sessionId, {
      source: 'chat-service',
      reason: toNullable(payload.reason),
    })

    const runtime = await this.options.execution.resolve(payload.sessionId)
    authorization?.assertCurrent()
    const result = { ...(await runtime.cancel()), engine: runtime.kind === 'engine' }

    if (result.aborted && !result.engine && window && !window.isDestroyed()) {
      this.emitSourceSessionStreamAborted(window, payload.sessionId, '用户停止了运行。')
    }
    if (window && isPresent(window.id)) {
      this.log.info('stream abort requested', {
        winId: window.id,
        sessionId: payload.sessionId,
      })
    }
    return result
  }

  private emitSourceSessionStreamAborted(
    window: BrowserWindow,
    sourceSessionId: string,
    message: string
  ): void {
    const serializeError = (payload: { message: string; code?: string }): SerializedError => ({
      code: payload.code ?? 'UNKNOWN',
      message: payload.message,
    })
    const streamEvents = chatStreamProtocol.materializeRuntimeEvents(
      ChatRuntimeEvents.aborted(message, undefined, 'EXECUTION_ABORTED'),
      serializeError
    )

    for (const event of streamEvents) {
      void this.options.streamRecovery
        .recordEvent(sourceSessionId, event)
        .then((envelope) => {
          if (!window.isDestroyed()) this.options.sendStreamEvent(window, envelope)
        })
        .catch((error) =>
          this.log.error('聊天中止事件未能持久化或推送', { error, sourceSessionId })
        )
    }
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

  public subscribeWorkingNotesChanged(listener: (sessionId: string) => void): () => void {
    return this.conversationRuntime.subscribeNotesChanged(listener)
  }

  private async assertWorkingNotebook(sessionId: string): Promise<void> {
    if ((await this.options.execution.resolve(sessionId)).kind !== 'agent')
      throw userFacingError('UNAVAILABLE', '此会话由外部引擎管理工作笔记。', {
        key: 'errors.chat.workingNotesExternalEngine',
      })
  }

  public async handleListWorkingNotes(payload: ChatListWorkingNotesRequest) {
    await this.assertWorkingNotebook(payload.sessionId)
    return this.conversationRuntime.listNotes(payload.sessionId, {
      after: payload.after,
      limit: payload.limit,
    })
  }

  public async handleReadWorkingNote(payload: ChatReadWorkingNoteRequest) {
    await this.assertWorkingNotebook(payload.sessionId)
    return this.conversationRuntime.readNote(payload.sessionId, payload)
  }

  public async handleSetWorkingNoteResident(payload: ChatSetWorkingNoteResidentRequest) {
    await this.assertWorkingNotebook(payload.sessionId)
    return this.conversationRuntime.setNoteResident(payload.sessionId, payload)
  }

  /** 用户侧按读取版本更新 Platform 目标，持久写入成功后停止活动执行。 */
  public async handleUpdateGoalLifecycle(
    _window: Nullable<BrowserWindow>,
    payload: ChatUpdateGoalLifecycleRequest
  ): Promise<ChatUpdateGoalLifecycleResponse> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    if (runtime.kind !== 'agent')
      throw new AppError('UNAVAILABLE', '当前会话运行时暂未接入目标控制。')
    const goal = await this.conversationRuntime.controlGoal(payload.sessionId, {
      action: payload.action,
      baseRevision: payload.baseRevision,
    })
    return { goal: goalArtifact(payload.sessionId, goal)! }
  }

  public async handleGetGoalLifecycle(
    payload: ChatGetGoalLifecycleRequest
  ): Promise<ChatGetGoalLifecycleResponse> {
    const runtime = await this.options.execution.resolve(payload.sessionId)
    if (runtime.kind === 'agent') {
      return {
        goal: goalArtifact(
          payload.sessionId,
          await this.conversationRuntime.getGoal(payload.sessionId)
        ),
      }
    }
    return { goal: null }
  }
}
export { ChatService }
