import { type BrowserWindow } from 'electron'

import { type ChatContextRetrievalService, ChatKernelSessionBridge, type ExecutionSpanDebugProjection, type KernelBackgroundJobManager, projectExecutionSpanDebug, type PromptAuditRecord, readPromptAuditFile, readSpanLedgerFile } from '@velaros/agent-runtime'
import { type ExecutionService } from '@velaros/agent-runtime'
import { first,isArray, isBlank, isEmpty, isNonBlankString, isObject, isPlainObject, isPresent, isString, Log, toNullable, toOptional, truncate } from '@velaros/core'
import { chatStreamProtocol } from '@velaros/core/chat-stream'
import { resolveThinkingDepth } from '@velaros/core/constants/typedFieldAsserts'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { SerializedError } from '@velaros/core/error'
import { AppError } from '@velaros/core/error'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatFolderRegistrySnapshot,
  ChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveFolderRegistryRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionStateDiskEntry,
  ChatSessionWorkspacePayloadSnapshot,
  ChatStartupSessionStateResponse,
  ChatSummarizeForHandoffRequest,
  ChatSummarizeForHandoffResponse,
  ChatTranslateThinkingRequest,
  ChatTranslateThinkingResponse,
  ChatUpdateGoalLifecycleRequest,
  ChatUpdateGoalLifecycleResponse,
  ChatWorkspaceCrewBrowserPreviewRequest,
  ChatWorkspaceCrewDebugSnapshotRequest,
  ChatWorkspaceCrewEnvelopeRetryRequest,
  ChatWorkspaceCrewInstanceCancelRequest,
  ChatWorkspaceCrewPresenceSnapshotRequest,
  ChatWorkspaceCrewSessionClearRequest,
  ChatWorkspaceCrewSessionReconcileRequest,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionAbortSubAgentWorkerResult,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionRelaySubAgentGuidanceResult,
  ExecutionResolveConfirmationRequest,
  ModelRequestOptions,
  SystemSessionRequest,
  TurnContextPeekSnapshot,
  VelarHookListSessionsCommand,
  VelarHookListSessionsData,
} from '@velaros/core/types'
import type { ChatStreamSnapshotRequest } from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import {
  findCurrentGoalArtifact,
  goalLifecycleToUpsertInput,
} from '@velaros/core/utils/goalLifecycle'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { IpcChannel } from '@velaros/ipc'
import type { MemoryRecallItem, MemoryRecallOptions } from '@velaros/memory'
import type { MemoryEvidenceBridge, MemoryTurnRecallCoordinator } from '@velaros/memory-adapter-kernel'
import {
  AgentModelResolver,
  type ModelRequestLanguageModel,
  ModelRequestService,
  type ModelRequestStreamText,
} from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import { buildVelarHookSessionCatalog } from '../hooks/VelarHookSessionCatalog'
import { typedIpc } from '../ipc/TypedIpc'
import { resolveAuxiliaryModelRuntime } from '../model/AuxiliaryModelRuntime'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatFolderRegistryStore } from '../storage/chat/FolderRegistryStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'
import { storagePathService } from '../storage/core/PathService'

import type { ChatTurnContextFanIn } from './turncontext/FanIn'
import {
  type ChatSuggestionDraftSet,
  ChatSuggestionDraftSetSchema,
  formatSuggestionMemoryContext,
  MinimumNewSessionSuggestionMemoryCount,
  normalizeChatSuggestionDrafts,
  resolveChatSuggestionMemoryScope,
  selectEligibleSuggestionMemories,
} from './ChatSuggestions'
import { type ChatExecutionCoordinator } from './ExecutionCoordinator'
import {
  type ChatLedgerMirror,
  chatSessionRecordToProjectionSnapshot,
  type SessionLedgerReadAssembler,
} from './ledger'
import type { SessionSearchService } from './SessionSearchService'
import { chatStreamSnapshotStore } from './StreamSnapshots'

/** 统一请求层的流式调用不重试，失败由上层 AppError 处理。 */
const AiSdkMaxRetries = 0

/** 思考过程翻译输入的最大字符数，防止超大 thinking block 打爆模型。 */
const ThinkingTranslationMaxChars = 120_000
const ThinkingTranslationTimeoutMs = 30_000

/** 续跑简报总结输入的最大字符数与超时。 */
const HandoffBriefMaxChars = 160_000
const HandoffBriefTimeoutMs = 45_000
const ChatSuggestionsTimeoutMs = 35_000
const ChatSuggestionTranscriptMaxChars = 60_000

interface ChatSuggestionMemorySource {
  recall(query: string, options?: MemoryRecallOptions): MemoryRecallItem[]
}

interface ChatServiceOptions {
  thinkingTranslationTimeoutMs?: number
  modelRequestService?: ModelRequestService
  streamText?: ModelRequestStreamText
  kernelSessionBridge?: ChatKernelSessionBridge<BrowserWindow>
  backgroundJobManager?: KernelBackgroundJobManager
  velarHookRuntime?: VelarHookRuntime
  /** 环境回合上下文 fan-in：pre-send peek + accept 后 cursor 提交。 */
  turnContextFanIn?: ChatTurnContextFanIn
  /** 回合开始记忆自动召回：send accept 后异步触发，投递走 turn-context 协议。 */
  memoryTurnRecall?: Pick<MemoryTurnRecallCoordinator, 'notifyUserMessage'>
  /** 主进程 Evidence 采集桥；替代 renderer 自动记忆。 */
  memoryEvidenceBridge?: Pick<
    MemoryEvidenceBridge,
    'captureUserMessage' | 'captureSessionSnapshot' | 'markSessionSourceDeleted' | 'flush'
  >
  /** 推荐只读记忆源：renderer 不得直接读取 Claim。 */
  memorySuggestionSource?: ChatSuggestionMemorySource
  /** 阶段 B 会话账本影子镜像（纯观察者）：保存快照旁路投影成账本 entry，失败只 Log。 */
  chatLedgerMirror?: Pick<ChatLedgerMirror, 'mirrorSnapshot' | 'flush' | 'close'>
  /** 阶段 C 会话账本读路径装配器（读时保险）：加载时读账本对比现存快照，drift 自动回落 + 记账。 */
  sessionLedgerReadAssembler?: Pick<
    SessionLedgerReadAssembler,
    'verifyRead' | 'telemetrySnapshot'
  >
}

/**
 * `Chat` 主进程**业务门面**（不注册 `ipcMain`，便于单测）。
 *
 * ## 分层
 * ```
 * ChatIpc（协议 + 窗口绑定）
 *   → ChatService（本类 `handle*`）
 *       → ExecutionCoordinator / ExecutionService / `*Store` / `ContextRetrieval` / `SessionSearch`
 * ```
 *
 * ## 职责分组
 * | 分组 | 方法 | 委托 |
 * |------|------|------|
 * | 执行 | `handleSend`, `handleAbort`, `handleProvide*` | `ExecutionCoordinator` / `ExecutionService` |
 * | 上下文 | `handleCompactContext` | `ExecutionCoordinator.compactContextView` |
 * | 流 | `handleGetStreamSnapshots` | `chatStreamSnapshotStore` |
 * | 持久化 | `handleSave*` / `handlePersist*` / `flushPendingWrites` | `StateStore` / `PayloadStore` |
 * | 检索 | `handleGetContextRetrieval*`, `handleSearchSessions` | `ContextRetrieval` / `SessionSearch` |
 * | 活动上下文 | `handleList`/`Assess`/`Apply`/`Archive*` | `ActiveContextStore` |
 * | 辅助 | `handleTranslateThinking` | 独立流式模型请求 |
 */
class ChatService {
  private readonly log = Log.tag('ChatService')
  /** folder 注册表（虚拟文件夹元数据唯一落盘真值）；无状态，直接内部持有。 */
  private readonly folderRegistryStore = new ChatFolderRegistryStore()
  private readonly modelResolver = new AgentModelResolver()
  private readonly pendingWrites = new Set<Promise<void>>()
  private readonly thinkingTranslationTimeoutMs: number
  private readonly modelRequestService: ModelRequestService
  private readonly kernelSessionBridge: ChatKernelSessionBridge<BrowserWindow>
  private readonly velarHookRuntime: Nullable<VelarHookRuntime>
  private readonly turnContextFanIn: Nullable<ChatTurnContextFanIn>
  private readonly memoryTurnRecall: Nullable<
    Pick<MemoryTurnRecallCoordinator, 'notifyUserMessage'>
  >
  private readonly memorySuggestionSource: Nullable<ChatSuggestionMemorySource>
  private readonly memoryEvidenceBridge: Nullable<
    Pick<
      MemoryEvidenceBridge,
      'captureUserMessage' | 'captureSessionSnapshot' | 'markSessionSourceDeleted' | 'flush'
    >
  >
  private readonly chatLedgerMirror: Nullable<Pick<ChatLedgerMirror, 'mirrorSnapshot' | 'flush' | 'close'>>
  private readonly sessionLedgerReadAssembler: Nullable<
    Pick<SessionLedgerReadAssembler, 'verifyRead' | 'telemetrySnapshot'>
  >
  private readonly knownHookSessionIds = new Set<string>()

  constructor(
    /** 执行生命周期：abort、provideInput、confirmation、pending 检测。 */
    private readonly executionService: ExecutionService,
    /** 聊天 run + 上下文压缩。 */
    private readonly executionCoordinator: ChatExecutionCoordinator,
    /** 工具结果 / 大 payload 的会话级 workspace 存储。 */
    private readonly workspacePayloadStore: ChatPayloadStore,
    /** 会话完整状态（messages、title、context view 等）磁盘权威源。 */
    private readonly sessionStateStore: ChatStateStore,
    /** 不随历史压缩丢弃的 artifact / governance 存储。 */
    private readonly activeContextStore: ActiveContextStore,
    /** 单会话 Context OS 动态检索（索引、handle retrieve、history 搜索）。 */
    private readonly contextRetrievalService: ChatContextRetrievalService,
    /** 跨会话关键词搜索。 */
    private readonly sessionSearchService: SessionSearchService,
    /** 模型与 provider 配置（translateThinking 等轻量调用）。 */
    private readonly configService: ConfigService,
    options: ChatServiceOptions = {}
  ) {
    this.thinkingTranslationTimeoutMs = Math.max(
      1,
      options.thinkingTranslationTimeoutMs ?? ThinkingTranslationTimeoutMs
    )
    this.modelRequestService =
      options.modelRequestService ?? new ModelRequestService({ streamText: options.streamText })
    this.velarHookRuntime = toNullable(options.velarHookRuntime)
    this.turnContextFanIn = toNullable(options.turnContextFanIn)
    this.memoryTurnRecall = toNullable(options.memoryTurnRecall)
    this.memorySuggestionSource = toNullable(options.memorySuggestionSource)
    this.memoryEvidenceBridge = toNullable(options.memoryEvidenceBridge)
    this.chatLedgerMirror = toNullable(options.chatLedgerMirror)
    this.sessionLedgerReadAssembler = toNullable(options.sessionLedgerReadAssembler)
    this.kernelSessionBridge =
      options.kernelSessionBridge ??
      new ChatKernelSessionBridge<BrowserWindow>({
        executionService,
        executionCoordinator,
        backgroundJobManager: options.backgroundJobManager,
      })
  }

  /**
   * 发起一轮 agent 聊天。
   * 不 await 模型细节——Coordinator 内部 Solo run + stream 异步完成。
   */
  public async handleSend(win: BrowserWindow, payload: ChatSendRequest): Promise<void> {
    this.recordHookEvent('chat.send.accepted', payload.sessionId, {
      messageCount: isArray(payload.messages) ? payload.messages.length : 0,
      workspaceRoot: toNullable(payload.workspaceRoot),
      agentSurfaceId: toNullable(payload.agentSurfaceId),
      source: 'chat-service',
    })
    // 环境回合上下文：renderer 冻结的 receipt 在 accept 后立即提交（整向量幂等），
    // 保证 run 第一轮的 mid-run peek 不会重复投递已冻结进消息的 delta。
    if (payload.turnContextReceipt) {
      this.turnContextFanIn?.commit(payload.sessionId, payload.turnContextReceipt.observedThrough)
    }
    this.triggerMemoryTurnRecall(payload)
    this.memoryEvidenceBridge?.captureUserMessage(payload)
    await this.kernelSessionBridge.send(win, payload)
  }

  /**
   * 回合开始记忆自动召回：取本轮用户输入的首个文本块（不含冻结的环境块）作查询，
   * 后台召回后经只对模型可见的 turn-context 投递点注入；同步返回，不影响发送。
   */
  private triggerMemoryTurnRecall(payload: ChatSendRequest): void {
    if (!this.memoryTurnRecall || !isArray(payload.messages)) return

    const latestUserMessage = [...payload.messages]
      .reverse()
      .find((message) => message?.role === 'user')
    const query = first(latestUserMessage?.textBlocks ?? [])?.trim() ?? ''
    if (isBlank(query)) return

    this.memoryTurnRecall.notifyUserMessage({
      sessionId: payload.sessionId,
      query,
      space: payload.space,
    })
  }

  /** 环境回合上下文 pre-send peek：纯内存同步聚合，供 composer chips 渲染与发送冻结。 */
  public handleTurnContextPeek(payload: {
    sessionId: string
    space: WorkspaceSpaceKind
  }): Nullable<TurnContextPeekSnapshot> {
    return toNullable(this.turnContextFanIn?.peek(payload.sessionId, payload.space))
  }

  /**
   * 手动或自动触发上下文压缩，返回 {@link ChatSessionContextView} 或 skippedReason。
   */
  public handleCompactContext(
    payload: ChatCompactContextRequest
  ): Promise<ChatCompactContextResponse> {
    return this.executionCoordinator.compactContextView(payload)
  }

  /**
   * 恢复「等待用户输入」的执行（表单/选项卡片提交）。
   * 按 sessionId 定位当前活跃 execution。
   */
  public async handleProvideInput(payload: ExecutionProvideInputRequest): Promise<void> {
    await this.kernelSessionBridge.answer(payload)
  }

  /**
   * 注入一条非阻塞用户引导消息，下一轮 agent loop 消费一次。
   * 消息必须是 user role 的 ModelMessage。
   */
  public async handleProvideGuidance(
    payload: ExecutionProvideGuidanceRequest,
    authorization?: { assertCurrent(): void }
  ): Promise<void> {
    const [message] = this.executionCoordinator.toModelMessages([payload.message])
    if (!message || message.role !== 'user') {
      throw new AppError('VALIDATION', '引导消息为空或不是用户消息。')
    }

    await this.kernelSessionBridge.provideGuidance(payload, message, authorization)
  }

  /** 中断指定子智能体 worker，不影响主 execution。 */
  public handleAbortSubAgentWorker(
    payload: ExecutionAbortSubAgentWorkerRequest
  ): ExecutionAbortSubAgentWorkerResult {
    return this.executionService.abortSubAgentWorkerForSourceSession(payload)
  }

  /** 向指定子智能体 worker 直接 relay 用户引导。 */
  public handleRelaySubAgentGuidance(
    payload: ExecutionRelaySubAgentGuidanceRequest
  ): ExecutionRelaySubAgentGuidanceResult {
    return this.executionService.relaySubAgentGuidanceForSourceSession(payload)
  }

  /**
   * 用户对 permission/confirmation 卡片的 approve/reject。
   */
  public async handleResolveConfirmation(
    payload: ExecutionResolveConfirmationRequest
  ): Promise<void> {
    await this.kernelSessionBridge.approve(payload)
  }

  /**
   * 查询某 session 是否存在指定 kind 的 pending interaction（UI 禁用发送等）。
   */
  public async handleHasPendingInteraction(
    payload: ExecutionHasPendingInteractionRequest
  ): Promise<ExecutionHasPendingInteractionResult> {
    const interaction = await this.kernelSessionBridge.pendingInteraction(
      payload.sessionId,
      payload.kind
    )
    if (!interaction) return { available: false }

    return {
      available: true,
      interaction,
    }
  }

  /**
   * 查询某 session 的实时运行态（running / 待确认 / 待输入 / 排队 / 后台 job 数），
   * 供外部 hook 实时观测与「何时该 approve」的自动放行决策。
   */
  public async handleRuntimeStatus(payload: {
    sessionId: string
  }): Promise<Record<string, unknown>> {
    const resolved = await this.resolveHookMemberSessionId(payload.sessionId)
    const status = await this.kernelSessionBridge.runtimeStatus(resolved.sessionId)
    // 待确认时附上确认详情(消息+内嵌卡片的 id/标题/动作 kind):headless 驱动要带
    // cardResults 批准「读卡结果决定语义」的卡(proposal_review 等),没有真实 cardId
    // 就只能瞎猜并被「卡片已过期」校验拒绝。只投影轻量字段,避免状态轮询payload膨胀。
    let pendingConfirmation: Record<string, unknown> | undefined
    if (status.hasPendingConfirmation) {
      const interaction = await this.kernelSessionBridge.pendingInteraction(
        resolved.sessionId,
        'confirmation'
      )
      if (interaction?.kind === 'confirmation') {
        pendingConfirmation = {
          message: interaction.message.slice(0, 600),
          userActionCards: (interaction.userActionCards ?? []).map((card) => ({
            id: card.id,
            title: card.title,
            blocking: card.blocking,
            actionKinds: card.actions.map((action) => action.kind),
          })),
        }
      }
    }
    // found 让调用方区分「会话存在且空闲」与「id 不存在」；sessionId 回传解析后的成员 id。
    return {
      ...status,
      found: resolved.found,
      sessionId: resolved.sessionId,
      ...(pendingConfirmation ? { pendingConfirmation } : {}),
    }
  }

  /**
   * 长轮询等待会话空闲：服务端每 {@link PollIntervalMs} 轮询自身运行态，直到 running=false、或出现
   * 待确认/待输入、或到达 timeoutMs（clamp 到安全上限）才返回；让 hook 调用方一条请求挂起到结束，
   * 免客户端 sleep 轮询。返回内容同 handleRuntimeStatus，另带 waited/waitedMs/timedOut。
   */
  public async handleWaitForRuntimeIdle(
    payload: {
      sessionId: string
      timeoutMs?: number
    },
    authorization?: { assertCurrent(): void }
  ): Promise<Record<string, unknown>> {
    const DefaultWaitMs = 110_000
    const MaxWaitMs = 300_000
    const PollIntervalMs = 400
    const timeoutMs = Math.min(MaxWaitMs, Math.max(1_000, payload.timeoutMs ?? DefaultWaitMs))
    authorization?.assertCurrent()
    const resolved = await this.resolveHookMemberSessionId(payload.sessionId)
    authorization?.assertCurrent()
    // 启动宽限：send 派发到 run 真正 running=true 之间有一小段窗口，此时 running 仍是 false，
    // 不能误判成「已空闲」立刻返回。宽限期内即使不忙也继续等（待用户处理除外）。
    const StartupGraceMs = 3_000
    const startedAt = Date.now()

    for (;;) {
      authorization?.assertCurrent()
      const status = await this.kernelSessionBridge.runtimeStatus(resolved.sessionId)
      authorization?.assertCurrent()
      const busy =
        status.running === true || status.pendingPrompt === true || (status.queuedInputs ?? 0) > 0
      const pendingUser = status.hasPendingConfirmation === true || status.hasPendingInput === true
      const elapsed = Date.now() - startedAt
      const idleSettled = !busy && elapsed >= StartupGraceMs
      const timedOut = busy && elapsed >= timeoutMs

      // 收尾条件：id 不存在 / 待用户处理 / 过启动窗口后确认空闲 / 超时。
      if (!resolved.found || pendingUser || idleSettled || timedOut) {
        authorization?.assertCurrent()
        return {
          ...status,
          found: resolved.found,
          sessionId: resolved.sessionId,
          waited: true,
          waitedMs: elapsed,
          timedOut,
        }
      }

      await new Promise<void>((resolve) => setTimeout(resolve, PollIntervalMs))
      authorization?.assertCurrent()
    }
  }

  /**
   * 解析 hook 传入的会话 id 到「成员（工作区）会话 id」：
   * 精确命中成员 → 该成员；否则按 folder（对话）id 取其最近更新的成员（≈活跃成员）；都不命中 found:false。
   * 统一 send（renderer 解析）与读/控命令（main 解析）的 id 语义，并让事件流落到同一成员 id 下。
   */
  public async resolveHookMemberSessionId(
    rawSessionId: string
  ): Promise<{ sessionId: string; found: boolean }> {
    const sessionId = (rawSessionId ?? '').trim()
    if (!sessionId) return { sessionId, found: false }

    const entries = await this.sessionStateStore.loadAllSessions()
    if (entries.some((entry) => entry.sessionId === sessionId)) return { sessionId, found: true }

    let best: Nullable<{ id: string; updatedAt: number }> = null
    for (const entry of entries) {
      let session: Record<string, unknown>
      try {
        session = JSON.parse(entry.data) as Record<string, unknown>
      } catch {
        continue
      }
      if (this.normalizeHookText(session.folderId) !== sessionId) continue
      const updatedAt = typeof session.updatedAt === 'number' ? session.updatedAt : 0
      if (!best || updatedAt > best.updatedAt) best = { id: entry.sessionId, updatedAt }
    }
    return best ? { sessionId: best.id, found: true } : { sessionId, found: false }
  }

  /**
   * 解析 hook 目标会话的 surface 与项目根：workbench 会话返回其项目根，用于 hook 驱动
   * （send/focus/screenshot）把操作路由到正确的项目窗口而非任意窗口。
   * 会话不存在或非 workbench 时 projectRoot 为 null（走主窗口）。
   */
  public async resolveHookSessionSurface(
    rawSessionId: string
  ): Promise<{ surface: 'chat' | 'workbench'; projectRoot: Nullable<string> }> {
    const sessionId = (rawSessionId ?? '').trim()
    if (!sessionId) return { surface: 'chat', projectRoot: null }

    const entries = await this.sessionStateStore.loadAllSessions()
    const registry = await this.folderRegistryStore.load()
    const catalog = buildVelarHookSessionCatalog(entries, registry)
    for (const folder of catalog.folders) {
      const isMember =
        folder.activeMemberSessionId === sessionId ||
        folder.members.some((member) => member.sessionId === sessionId)
      if (isMember)
        return {
          surface: folder.surface,
          projectRoot: folder.surface === 'workbench' ? toNullable(folder.projectRoot) : null,
        }
    }
    return { surface: 'chat', projectRoot: null }
  }

  /** 列出 folder 及成员，并按普通聊天/Workbench 项目过滤，供 hook 发现真实成员会话 id。 */
  public async handleListHookSessions(
    query: Pick<VelarHookListSessionsCommand, 'surface' | 'projectRoot'> = {}
  ): Promise<VelarHookListSessionsData> {
    const entries = await this.sessionStateStore.loadAllSessions()
    const registry = await this.folderRegistryStore.load()
    return buildVelarHookSessionCatalog(entries, registry, query)
  }

  /**
   * 中止指定 workspace context 的活跃执行；未指定 context 时按已知 scope 兜底。
   * 若存在活跃执行，立即向发起 abort 的窗口推送 aborted/end 流事件，避免 renderer 仅依赖 agent 收尾。
   */
  public handleAbort(window: Nullable<BrowserWindow>, payload: ChatAbortRequest): void {
    if (!payload?.sessionId) return

    this.recordHookEvent('chat.abort.requested', payload.sessionId, {
      source: 'chat-service',
    })

    void this.kernelSessionBridge
      .cancel(payload)
      .then((result) => {
        if (result.aborted && window && !window.isDestroyed()) {
          this.emitSourceSessionStreamAborted(window, payload.sessionId, '用户停止了运行。')
        }

        if (window && isPresent(window.id)) {
          this.log.info('stream abort requested', {
            winId: window.id,
            sessionId: payload.sessionId,
          })
        }
      })
      .catch((error) => {
        this.log.error('kernel session cancel failed', AppError.from(error))
      })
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
      typedIpc.renderer.send(
        window.webContents,
        IpcChannel.Chat_StreamEvent,
        chatStreamSnapshotStore.recordEvent(sourceSessionId, event)
      )
    }
  }

  /**
   * 将模型 thinking 原文翻译为界面语言（zh-CN → 简体中文，否则 English）。
   * 使用与聊天相同的 provider/model 解析，独立流式模型请求。
   */
  public async handleTranslateThinking(
    payload: ChatTranslateThinkingRequest
  ): Promise<ChatTranslateThinkingResponse> {
    const sourceText = payload.text.trim()
    if (isBlank(sourceText)) {
      throw new AppError('VALIDATION', '没有可翻译的思考过程。')
    }

    const targetLanguage = payload.locale === 'zh-CN' ? '简体中文' : 'English'
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: payload.provider,
      model: payload.model,
    })
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'thinkingTranslation',
      chatConfig: effectiveChatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      thinkingDepth: resolveThinkingDepth(
        payload.thinkingDepth,
        systemConfig.thinkingDepth,
        'ChatTranslateThinkingRequest.thinkingDepth'
      ),
    })
    const translatedText = await this.generateThinkingTranslationText({
      model: runtime.provider(runtime.model, {
        ...(runtime.modelRequestOptions ?? {}),
        runtimeContext: {
          ...(runtime.modelRequestOptions?.runtimeContext ?? {}),
          sessionId: payload.sessionId,
        },
      }),
      modelRequestOptions: runtime.modelRequestOptions,
      sourceText: truncate(sourceText, ThinkingTranslationMaxChars),
      targetLanguage,
    })
    const normalizedText = translatedText.trim()
    if (isBlank(normalizedText)) {
      throw new AppError('INTERNAL', '模型没有返回翻译结果。')
    }

    return {
      text: normalizedText,
    }
  }

  public async handleSummarizeForHandoff(
    payload: ChatSummarizeForHandoffRequest
  ): Promise<ChatSummarizeForHandoffResponse> {
    const transcript = payload.transcript.trim()
    if (isBlank(transcript)) {
      throw new AppError('VALIDATION', '没有可用于生成续跑简报的对话内容。')
    }

    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: payload.provider,
      model: payload.model,
    })
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'sessionHandoffBrief',
      chatConfig: effectiveChatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      thinkingDepth: resolveThinkingDepth(
        payload.thinkingDepth,
        systemConfig.thinkingDepth,
        'ChatSummarizeForHandoffRequest.thinkingDepth'
      ),
    })

    const timers = new TimerScope({ name: 'ChatService.summarizeForHandoff' })
    try {
      const brief = await timers.withTimeout(
        HandoffBriefTimeoutMs,
        async (abortSignal) =>
          this.modelRequestService.generateSessionHandoffBrief({
            model: runtime.provider(runtime.model, {
              ...(runtime.modelRequestOptions ?? {}),
              runtimeContext: {
                ...(runtime.modelRequestOptions?.runtimeContext ?? {}),
                sessionId: payload.sessionId,
              },
            }),
            modelRequestOptions: runtime.modelRequestOptions,
            transcript: truncate(transcript, HandoffBriefMaxChars),
            workspaceHint: payload.workspaceHint?.trim() || undefined,
            locale: payload.locale,
            maxRetries: AiSdkMaxRetries,
            abortSignal,
            onError: () => undefined,
          }),
        {
          label: 'chat.sessionHandoffBrief',
          timeoutMessage: '续跑简报生成请求超时。',
        }
      )
      const normalizedBrief = brief.trim()
      if (isBlank(normalizedBrief)) {
        throw new AppError('INTERNAL', '模型没有返回续跑简报。')
      }
      return { brief: normalizedBrief }
    } catch (error) {
      if (this.isTimeoutOrAbortError(error)) {
        throw new AppError('TIMEOUT', '续跑简报生成请求超时。', error)
      }
      throw error
    } finally {
      timers.dispose()
    }
  }

  public async handleGenerateSuggestions(
    payload: ChatGenerateSuggestionsRequest
  ): Promise<ChatGenerateSuggestionsResponse> {
    const transcript = payload.transcript?.trim() ?? ''
    if (payload.phase === 'next-turn' && isBlank(transcript)) {
      throw new AppError('VALIDATION', '没有可用于生成下一步建议的对话内容。')
    }

    const systemConfig = this.configService.systemConfig
    if (systemConfig.auxiliaryModels.chatSuggestions.enabled === false)
      return { suggestions: [], memoryCount: 0 }

    const recallQuery = payload.phase === 'next-turn' ? transcript.slice(-2_000) : ''
    // 建议卡比正常回合召回更严格：必须先有可验证的空间实体键，且只允许当前 scope。
    // browser 起始页 / 无根 project 不降级到 system 共享池，global Claim 也不逃逸进来。
    const memoryScopeId = resolveChatSuggestionMemoryScope({
      space: payload.space,
      browserSiteUrl: payload.browserSiteUrl,
      workspaceRoot: payload.workspaceRoot,
    })
    const recalledMemories = memoryScopeId
      ? (this.memorySuggestionSource?.recall(recallQuery, {
          limit: payload.phase === 'new-session' ? 18 : 8,
          scopeId: memoryScopeId,
          workspaceRoot: payload.workspaceRoot?.trim() || undefined,
          includeGlobal: false,
          excludeSessionId: payload.sessionId,
          excludeAgentConversationEchoes: true,
          categories: ['preference', 'goal', 'task', 'project', 'interest', 'procedure', 'fact'],
        }) ?? [])
      : []
    const memories = memoryScopeId
      ? selectEligibleSuggestionMemories(recalledMemories, memoryScopeId)
      : []

    // 新会话推荐宁缺毋滥：稳定 Claim 不够时直接返回空，不让模型从零猜用户。
    if (payload.phase === 'new-session' && memories.length < MinimumNewSessionSuggestionMemoryCount)
      return { suggestions: [], memoryCount: memories.length }

    const chatConfig = this.configService.chatConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: payload.provider,
      model: payload.model,
    })
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'chatSuggestions',
      chatConfig: effectiveChatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      thinkingDepth: resolveThinkingDepth(
        payload.thinkingDepth,
        systemConfig.thinkingDepth,
        'ChatGenerateSuggestionsRequest.thinkingDepth'
      ),
    })
    const promptSections = [
      payload.workspaceHint?.trim() ? `Workspace context:\n${payload.workspaceHint.trim()}` : '',
      memories.length
        ? `Relevant long-term memories:\n${formatSuggestionMemoryContext(memories)}`
        : '',
      payload.phase === 'next-turn'
        ? `Recent conversation:\n${transcript.slice(-ChatSuggestionTranscriptMaxChars)}`
        : '',
    ].filter((section) => !isBlank(section))

    const timers = new TimerScope({ name: 'ChatService.generateSuggestions' })
    try {
      const draftSet = await timers.withTimeout(
        ChatSuggestionsTimeoutMs,
        (abortSignal) =>
          this.modelRequestService.generateChatSuggestions<ChatSuggestionDraftSet>({
            model: runtime.provider(runtime.model, {
              ...(runtime.modelRequestOptions ?? {}),
              runtimeContext: {
                ...(runtime.modelRequestOptions?.runtimeContext ?? {}),
                sessionId: payload.sessionId,
              },
            }),
            modelRequestOptions: runtime.modelRequestOptions,
            phase: payload.phase,
            locale: payload.locale,
            prompt: promptSections.join('\n\n'),
            schema: ChatSuggestionDraftSetSchema,
            schemaName: 'ChatSuggestionSet',
            schemaDescription: 'Ordered optional chat composer suggestions with confidence scores.',
            maxRetries: AiSdkMaxRetries,
            abortSignal,
          }),
        {
          label: `chat.suggestions.${payload.phase}`,
          timeoutMessage: '聊天建议生成请求超时。',
        }
      )

      return {
        suggestions: normalizeChatSuggestionDrafts(payload.phase, draftSet),
        memoryCount: memories.length,
      }
    } catch (error) {
      if (this.isTimeoutOrAbortError(error)) {
        throw new AppError('TIMEOUT', '聊天建议生成请求超时。', error)
      }
      throw error
    } finally {
      timers.dispose()
    }
  }

  /** 内部：通过统一请求层收集全文，system prompt 约束仅翻译、不改代码字面量。 */
  private async generateThinkingTranslationText(args: {
    model: ModelRequestLanguageModel
    modelRequestOptions?: ModelRequestOptions
    sourceText: string
    targetLanguage: string
  }): Promise<string> {
    const timers = new TimerScope({ name: 'ChatService.translateThinking' })

    try {
      return await timers.withTimeout(
        this.thinkingTranslationTimeoutMs,
        async (abortSignal) =>
          this.modelRequestService.translateThinkingText({
            model: args.model,
            modelRequestOptions: args.modelRequestOptions,
            sourceText: args.sourceText,
            targetLanguage: args.targetLanguage,
            maxRetries: AiSdkMaxRetries,
            abortSignal,
            onError: () => undefined,
          }),
        {
          label: 'chat.thinkingTranslation',
          timeoutMessage: '思考过程翻译请求超时。',
        }
      )
    } catch (error) {
      if (this.isTimeoutOrAbortError(error)) {
        throw new AppError('TIMEOUT', '思考过程翻译请求超时。', error)
      }

      throw error
    } finally {
      timers.dispose()
    }
  }

  private isTimeoutOrAbortError(error: unknown): boolean {
    return (
      error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    )
  }

  private recordHookEvent(
    kind: Parameters<VelarHookRuntime['recordEvent']>[0]['kind'],
    sessionId: string,
    payload: Record<string, unknown>
  ): void {
    if (!this.velarHookRuntime) return

    try {
      this.velarHookRuntime.recordEvent({
        kind,
        source: 'velar',
        sessionId,
        payload,
      })
    } catch (error) {
      this.log.warn('Velar hook event recording failed', AppError.from(error))
    }
  }

  private recordSessionSavedHookEvent(
    sessionId: string,
    snapshot: NonNullable<ChatSaveSessionStateRequest['snapshot']>
  ): void {
    const known = this.knownHookSessionIds.has(sessionId)
    this.knownHookSessionIds.add(sessionId)
    const summary = this.summarizeSessionSaveSnapshot(snapshot)
    this.recordHookEvent(known ? 'session.saved' : 'session.created', sessionId, {
      source: 'session-state-save',
      ...summary.payload,
    })
  }

  private recordSessionLoadedHookEvent(
    entry: ChatSessionStateDiskEntry,
    loadSource: 'load-all' | 'startup'
  ): void {
    this.knownHookSessionIds.add(entry.sessionId)
    const summary = this.summarizeSessionDiskEntry(entry)
    this.recordHookEvent('session.loaded', entry.sessionId, {
      source: loadSource,
      ...summary.payload,
    })
  }

  private summarizeSessionSaveSnapshot(
    snapshot: NonNullable<ChatSaveSessionStateRequest['snapshot']>
  ): {
    payload: Record<string, unknown>
  } {
    const session = isObject(snapshot.session) ? (snapshot.session as Record<string, unknown>) : {}
    return {
      payload: {
        title: toNullable(this.normalizeHookText(session.title)),
        kind: toNullable(this.normalizeHookText(session.kind)),
        timelineCount: isArray(snapshot.timelines) ? snapshot.timelines.length : 0,
      },
    }
  }

  private summarizeSessionDiskEntry(entry: ChatSessionStateDiskEntry): {
    payload: Record<string, unknown>
  } {
    const session = this.parseSessionDiskData(entry.data)
    return {
      payload: {
        title: toNullable(this.normalizeHookText(session.title)),
        kind: toNullable(this.normalizeHookText(session.kind)),
      },
    }
  }

  private parseSessionDiskData(data: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(data)
      return isObject(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch (error) {
      this.log.warn(
        'failed to parse session disk entry for Velar hook summary',
        AppError.from(error)
      )
      return {}
    }
  }

  private normalizeHookText(value: unknown): Nullable<string> {
    return isNonBlankString(value) ? value.trim() : null
  }

  /**
   * renderer 重连或 tab 恢复时，按 cursor 拉取未消费的 stream delta/event 快照。
   */
  public handleGetStreamSnapshots(
    payload?: ChatStreamSnapshotRequest
  ): ReturnType<typeof chatStreamSnapshotStore.getSnapshots> {
    return chatStreamSnapshotStore.getSnapshots(payload?.cursors)
  }

  /**
   * 异步批量保存多会话 workspace payload（工具结果、serialized message 等）。
   * 任一会话失败则整批 Promise reject。
   */
  public handlePersistSessionWorkspacePayloads(
    payload: ChatPersistSessionWorkspacePayloadsRequest
  ): Promise<void> {
    const write = (async () => {
      const sessions = isArray(payload?.sessions) ? payload.sessions : []
      await Promise.all(
        sessions.map((session) =>
          this.workspacePayloadStore.saveSessionPayloads(session, {
            preserveContentAddressedToolResults: true,
          })
        )
      )
    })()
    return this.trackPendingWrite(write)
  }

  /**
   * beforeunload 同步通道：writeFileSync 阻塞直到落盘，防止关窗丢 payload。
   * 单会话失败只 log，不抛（避免阻塞 renderer 退出）。
   */
  public handlePersistSessionWorkspacePayloadsSync(
    payload: ChatPersistSessionWorkspacePayloadsRequest
  ): void {
    const sessions = isArray(payload?.sessions) ? payload.sessions : []
    for (const session of sessions) {
      try {
        this.workspacePayloadStore.saveSessionPayloadsSync(session, {
          preserveContentAddressedToolResults: true,
        })
      } catch (error) {
        this.log.error('workspace payload sync write failed', {
          error,
          sessionId: session.sessionId,
        })
      }
    }
  }

  /**
   * shutdown 时等待飞行中的异步 payload 写入。
   * 正常关窗路径已走 sendSync；此方法等待 ChatService 已启动的异步写入。
   */
  public async flushPendingWrites(): Promise<void> {
    let firstError: unknown = null
    while (this.pendingWrites.size > 0) {
      const results = await Promise.allSettled([...this.pendingWrites])
      for (const result of results) {
        if (result.status === 'rejected' && !firstError) {
          firstError = result.reason
        }
      }
    }

    if (firstError) {
      throw firstError
    }
    await this.memoryEvidenceBridge?.flush()
    // 退出 flush：排空影子镜像每会话挂起的追加（每条 append 已 fsync，drain 即持久化），再关闭全部账本
    // handle + 持久化 sidecar（P2-7：mirror.close 挂进 shutdown 链，句柄生命周期不泄漏）。
    await this.chatLedgerMirror?.flush()
    await this.chatLedgerMirror?.close()
  }

  // ─── Session State（完整磁盘存储） ─────────────────────────────────────────

  /** 异步保存单会话完整状态 snapshot。 */
  public handleSaveSessionState(payload: ChatSaveSessionStateRequest): Promise<void> {
    const write = (async () => {
      const input = payload.snapshot
      if (!input) return
      await this.sessionStateStore.saveSession(payload.sessionId, input)
      this.memoryEvidenceBridge?.captureSessionSnapshot(payload.sessionId, input)
      this.recordSessionSavedHookEvent(payload.sessionId, input)
    })()
    // 影子镜像旁路追加（观察者，恒不抛）：独立于主保存 promise，另行纳入 pendingWrites 供退出前 flush。
    this.mirrorSessionSnapshot(payload)
    return this.trackPendingWrite(write)
  }

  /** 删除单个成员 session 的聊天磁盘状态。 */
  public handleDeleteSessionState(payload: SystemSessionRequest): Promise<void> {
    const write = this.sessionStateStore.deleteSession(payload.sessionId).then(() => {
      this.memoryEvidenceBridge?.markSessionSourceDeleted(payload.sessionId)
    })
    return this.trackPendingWrite(write)
  }

  /** 同步保存 session state（beforeunload sendSync）。 */
  public handleSaveSessionStateSync(payload: ChatSaveSessionStateRequest): void {
    try {
      const input = payload.snapshot
      if (!input) return
      this.sessionStateStore.saveSessionSync(payload.sessionId, input)
      this.memoryEvidenceBridge?.captureSessionSnapshot(payload.sessionId, input)
      this.recordSessionSavedHookEvent(payload.sessionId, input)
    } catch (error) {
      this.log.error('session state sync write failed', { error, sessionId: payload.sessionId })
    }
    // 影子镜像是异步（SessionStore async）：sendSync 路径最佳努力调度，退出前 flush 保证落地。
    this.mirrorSessionSnapshot(payload)
  }

  /**
   * 影子镜像旁路投影：把保存快照喂给会话账本影子镜像（纯观察者）。
   * 恒不抛（镜像内部 log-only）；返回的追加 promise 纳入 pendingWrites，退出前一并 flush。
   */
  private mirrorSessionSnapshot(payload: ChatSaveSessionStateRequest): void {
    if (!this.chatLedgerMirror || !payload.snapshot) return
    void this.trackPendingWrite(
      this.chatLedgerMirror.mirrorSnapshot(payload.sessionId, payload.snapshot)
    )
  }

  /**
   * 阶段 C 读时保险：对一次「现存快照读」做账本读对照（fire-and-forget，**绝不阻塞、绝不改动 serve 的
   * 负载**）。verify 档只把 drift 记进遥测恒 serve 快照；authoritative 一致时把账本声明为权威源（渲染负载
   * 切换属后续工作，本阶段 renderer 一行不动）；任何 drift / 异常由装配器内部自动回落快照 + Log.error。
   */
  private scheduleLedgerReadVerification(entry: ChatSessionStateDiskEntry): void {
    const assembler = this.sessionLedgerReadAssembler
    if (!assembler) return
    let session: Record<string, unknown>
    try {
      const parsed = JSON.parse(entry.data) as unknown
      if (!isObject(parsed)) return
      session = parsed as Record<string, unknown>
    } catch {
      // arch-guard:silent-catch-ok 快照 JSON 解析失败非账本问题，交既有 load 路径告警体现，读对照静默跳过
      return
    }
    const snapshot = chatSessionRecordToProjectionSnapshot(session)
    void assembler.verifyRead(entry.sessionId, snapshot).catch(() => undefined)
  }

  /** 异步整表保存 folder 注册表。 */
  public handleSaveFolderRegistry(payload: ChatSaveFolderRegistryRequest): Promise<void> {
    return this.trackPendingWrite(this.folderRegistryStore.save(payload.snapshot))
  }

  /** 同步保存 folder 注册表（beforeunload sendSync）。 */
  public handleSaveFolderRegistrySync(payload: ChatSaveFolderRegistryRequest): void {
    try {
      this.folderRegistryStore.saveSync(payload.snapshot)
    } catch (error) {
      this.log.error('folder registry sync write failed', { error })
    }
  }

  /** 启动时加载 folder 注册表；缺失/损坏返回 null，renderer 走成员分组兜底。 */
  public handleLoadFolderRegistry(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    return this.folderRegistryStore.load()
  }

  /** 启动时加载全部会话磁盘条目（sessionId + raw data）。 */
  public async handleLoadAllSessionStates(): Promise<ChatSessionStateDiskEntry[]> {
    const entries = await this.sessionStateStore.loadAllSessions()
    for (const entry of entries) {
      this.recordSessionLoadedHookEvent(entry, 'load-all')
      // 全量扫描是后台路径（PERF GUARD 已把重活归于此）：读时保险在此逐会话对照账本，fire-and-forget。
      this.scheduleLedgerReadVerification(entry)
    }
    return entries
  }

  /**
   * 读取会话调试包（外部调试 hook 用）：等价于调试面板「下载」按钮里的 providerTurns。
   * 从磁盘权威源取出 turnContexts，每轮压缩为 rawRequest(发给模型的 provider messages +
   * systemPrompt 概要) + rawResponse(assistantResponse) + 工具/分类遥测，长字符串截断控体积。
   */
  public async handleLoadSessionDebug(payload: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<Record<string, unknown>> {
    const sessionId = payload.sessionId.trim()
    const entries = await this.sessionStateStore.loadAllSessions()
    const entry = entries.find((candidate) => candidate.sessionId === sessionId)
    if (!entry) return { found: false, sessionId }

    let session: Record<string, unknown>
    try {
      session = JSON.parse(entry.data) as Record<string, unknown>
    } catch {
      return { found: false, sessionId, error: 'session_data_parse_failed' }
    }

    // member=session：会话即工作区，turnContexts 直接落在 session 顶层。
    const turns = isArray(session.turnContexts) ? session.turnContexts : []
    const limit = payload.limit && payload.limit > 0 ? payload.limit : turns.length
    const project = payload.full ? fullHookDebugTurn : compactHookDebugTurn
    // 执行观测段重定向（#37 阶段 C 片 1）：优先读执行 span 旁账本投影；账本缺失/空/损坏则回落
    // legacy turnContexts 通道（本片绝不删旧家，退役随 WS2）。数据源标注供真机双源核对。
    const spanProjection = await this.loadExecutionSpanDebugProjection(sessionId, {
      full: !!payload.full,
      limit: payload.limit,
    })
    return {
      found: true,
      sessionId,
      space: session.space,
      turnCount: turns.length,
      // legacy 转录权威：turnContexts 未随会话落盘则为空——此时 hook 如实返回 0。
      // 执行指标/结构改由 executionSpans（span 账本）承载，转录内容仍靠此段（D3 prompt 审计侧信道前）。
      turns: turns.slice(-limit).map((turn) => project(turn)),
      context: projectHookSessionContextState(session),
      // 执行观测段数据源：'spans'=读到 span 旁账本；'legacy'=账本缺失回落旧通道。
      source: spanProjection ? 'spans' : 'legacy',
      executionSpans: toNullable(spanProjection),
      // 阶段 C 会话账本读对照遥测（drift 计数/分类可见面；正式 span 归 #37）。
      ledgerRead: toNullable(this.sessionLedgerReadAssembler?.telemetrySnapshot()),
    }
  }

  /**
   * 读取并投影本会话的执行 span 旁账本（#37 阶段 C 片 1 的 get_debug 重定向核心）。
   * 账本不存在/空/损坏一律返回 null（get_debug 是只读调试面，绝不因观测账本异常而崩），
   * 调用方据此回落 legacy 通道并标注数据源。
   */
  private async loadExecutionSpanDebugProjection(
    sessionId: string,
    options: { full: boolean; limit?: number }
  ): Promise<Nullable<ExecutionSpanDebugProjection & { truncatedTail: boolean }>> {
    try {
      const ledgerPath = storagePathService.getExecutionSpanLedgerPath(sessionId)
      const read = await readSpanLedgerFile(ledgerPath)
      if (isEmpty(read.spans)) return null
      // D3：full 档带出 prompt 审计侧信道（best-effort；sidecar 缺失/损坏则不带，projection 不受影响）。
      const promptAudit = options.full ? await this.loadPromptAuditRecords(sessionId) : []
      const projection = projectExecutionSpanDebug(read.spans, {
        full: options.full,
        promptAudit,
        ...(options.limit && options.limit > 0 ? { limit: options.limit } : {}),
      })
      return { ...projection, truncatedTail: read.truncatedTail }
    } catch (error) {
      this.log.warn('execution span debug projection failed; falling back to legacy', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  /**
   * D3：读取本会话 prompt 审计侧信道记录（get_debug full 档关联带出）。sidecar 不存在/损坏返回空数组
   * （best-effort——审计侧信道异常绝不影响 span 投影或 get_debug）。
   */
  private async loadPromptAuditRecords(sessionId: string): Promise<PromptAuditRecord[]> {
    try {
      const path = storagePathService.getPromptAuditLedgerPath(sessionId)
      const read = await readPromptAuditFile(path)
      return read.records
    } catch (error) {
      this.log.warn('prompt audit sidecar read failed; omitting from debug', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  /**
   * 读取会话转录（外部调试 hook 用）：从磁盘权威源取出 messages，压缩成
   * role/text/思考/工具调用(toolName+args)+截断后的工具结果，便于外部分析模型实际行为。
   */
  public async handleLoadSessionTranscript(payload: {
    sessionId: string
    limit?: number
  }): Promise<Record<string, unknown>> {
    const sessionId = payload.sessionId.trim()
    const entries = await this.sessionStateStore.loadAllSessions()
    const entry = entries.find((candidate) => candidate.sessionId === sessionId)
    if (!entry) return { found: false, sessionId }

    let session: Record<string, unknown>
    try {
      session = JSON.parse(entry.data) as Record<string, unknown>
    } catch {
      return { found: false, sessionId, error: 'session_data_parse_failed' }
    }

    // member=session：会话即工作区，messages 直接落在 session 顶层。
    const allMessages = isArray(session.messages) ? session.messages : []
    const limit = payload.limit && payload.limit > 0 ? payload.limit : allMessages.length
    return {
      found: true,
      sessionId,
      title: session.title,
      space: session.space,
      pureChatMode: session.pureChatMode,
      messageCount: allMessages.length,
      messages: allMessages.slice(-limit).map((message) => compactHookTranscriptMessage(message)),
    }
  }

  /** 启动首屏快速加载最近会话的可显示窗口（活跃成员由 folder 注册表决定）。 */
  public async handleLoadStartupSessionState(): Promise<ChatStartupSessionStateResponse> {
    const activeMemberSessionId = await this.folderRegistryStore.loadActiveMemberSessionId()
    const response = await this.sessionStateStore.loadStartupSessionState(activeMemberSessionId)
    if (response.activeEntry) {
      this.recordSessionLoadedHookEvent(response.activeEntry, 'startup')
      // 首屏活跃会话读时保险（fire-and-forget，不阻塞首帧 serve）。
      this.scheduleLedgerReadVerification(response.activeEntry)
    }
    return response
  }

  /**
   * 分页加载更早消息（虚拟滚动 / 分支）。
   * beforeIndex、count、branchId 委托 StateStore。
   */
  public async handleLoadOlderMessages(
    payload: ChatLoadOlderMessagesRequest
  ): Promise<ChatLoadOlderMessagesResponse> {
    return this.sessionStateStore.loadOlderMessages(
      payload.sessionId,
      payload.beforeIndex,
      payload.count,
      payload.branchId
    )
  }

  public async handleLoadWorkerThreadDetail(
    payload: ChatLoadWorkerThreadDetailRequest
  ): Promise<ChatLoadWorkerThreadDetailResponse> {
    return {
      workerThread: await this.sessionStateStore.loadWorkerThreadDetail(
        payload.sessionId,
        payload.threadId
      ),
    }
  }

  /** 加载单会话 workspace payload 快照；空 sessionId 由 Store 返回空结构。 */
  public async handleLoadSessionWorkspacePayloads(
    payload: ChatLoadSessionWorkspacePayloadRequest
  ): Promise<ChatSessionWorkspacePayloadSnapshot> {
    return this.workspacePayloadStore.loadSessionPayloads(payload?.sessionId ?? '')
  }

  /** Context OS 检索索引诊断（新鲜度、构建耗时、recentQueries）。 */
  public async handleGetContextRetrievalIndexDiagnostics(
    payload: ChatContextRetrievalIndexDiagnosticsRequest
  ): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
    return this.contextRetrievalService.getRetrievalIndexDiagnostics(payload.sessionId)
  }

  public handleGetWorkspaceCrewPresenceSnapshot(
    payload: ChatWorkspaceCrewPresenceSnapshotRequest
  ): Nullable<Record<string, unknown>> {
    return this.executionCoordinator.getWorkspaceCrewPresenceSnapshot(payload.sessionId)
  }

  public handleGetWorkspaceCrewDebugSnapshot(
    payload: ChatWorkspaceCrewDebugSnapshotRequest
  ): Nullable<Record<string, unknown>> {
    return this.executionCoordinator.getWorkspaceCrewDebugSnapshot(
      payload.sessionId,
      payload.selectedScope ?? { kind: 'crew' }
    )
  }

  public handleCaptureWorkspaceCrewBrowserPreview(
    payload: ChatWorkspaceCrewBrowserPreviewRequest
  ): Promise<BrowserPagePreviewFrame> {
    return this.executionCoordinator.captureWorkspaceCrewBrowserPreview(payload)
  }

  public handleStartWorkspaceCrewBrowserPreviewStream(
    payload: ChatWorkspaceCrewBrowserPreviewRequest,
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    return this.executionCoordinator.startWorkspaceCrewBrowserPreviewStream(payload, onEvent)
  }

  public handleCancelWorkspaceCrewInstance(
    payload: ChatWorkspaceCrewInstanceCancelRequest
  ): Array<Record<string, unknown>> {
    return this.executionCoordinator.cancelWorkspaceCrewInstance(
      payload.sessionId,
      payload.instanceId,
      toOptional(payload.reason)
    )
  }

  public handleRetryWorkspaceCrewEnvelope(
    payload: ChatWorkspaceCrewEnvelopeRetryRequest
  ): Promise<Record<string, unknown>> {
    return this.executionCoordinator.retryWorkspaceCrewEnvelope(
      payload.sessionId,
      payload.envelopeId,
      toOptional(payload.reason)
    )
  }

  public handleReconcileWorkspaceCrewSession(
    payload: ChatWorkspaceCrewSessionReconcileRequest
  ): Array<Record<string, unknown>> {
    return this.executionCoordinator.reconcileWorkspaceCrewSession(
      payload.sessionId,
      toOptional(payload.reason)
    )
  }

  public handleClearWorkspaceCrewSession(
    payload: ChatWorkspaceCrewSessionClearRequest
  ): Array<Record<string, unknown>> {
    return this.executionCoordinator.clearWorkspaceCrewSession(
      payload.sessionId,
      toOptional(payload.reason)
    )
  }

  /** 列出 session 下 status=active 的 Active Context artifact。 */
  public async handleListActiveContext(
    payload: ChatActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    return this.activeContextStore.listActive(payload.sessionId, { status: 'active' })
  }

  /** 评估 artifact 治理建议（归档重复、完成 plan 等）。 */
  public async handleAssessActiveContextGovernance(
    payload: ChatAssessActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceReport> {
    return this.activeContextStore.assessGovernance(payload.sessionId, payload.options ?? {})
  }

  /** 应用用户确认的治理决策。 */
  public async handleApplyActiveContextGovernance(
    payload: ChatApplyActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceApplyResult> {
    return this.activeContextStore.applyGovernanceDecision(
      payload.sessionId,
      payload,
      payload.options ?? {}
    )
  }

  /** 按 filter 归档 artifact。 */
  public async handleArchiveActiveContext(
    payload: ChatArchiveActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    return this.activeContextStore.archive(payload.sessionId, payload.filter)
  }

  /** 用户侧更新目标生命周期，并在非恢复动作时停止当前长跑。 */
  public async handleUpdateGoalLifecycle(
    window: Nullable<BrowserWindow>,
    payload: ChatUpdateGoalLifecycleRequest
  ): Promise<ChatUpdateGoalLifecycleResponse> {
    const artifacts = await this.activeContextStore.listActive(payload.sessionId, {
      status: 'all',
      kinds: ['requirement'],
    })
    const goal = findCurrentGoalArtifact(artifacts)
    if (!goal) {
      throw new AppError('VALIDATION', 'No goal exists in this session.')
    }

    const updated = await this.activeContextStore.upsert(
      payload.sessionId,
      goalLifecycleToUpsertInput(goal, payload.action)
    )

    if (payload.action !== 'resume') {
      this.handleAbort(window, { sessionId: payload.sessionId })
    }

    return { goal: updated }
  }

  public async handleGetGoalLifecycle(
    payload: ChatGetGoalLifecycleRequest
  ): Promise<ChatGetGoalLifecycleResponse> {
    const artifacts = await this.activeContextStore.listActive(payload.sessionId, {
      status: 'all',
      kinds: ['requirement'],
    })

    return { goal: findCurrentGoalArtifact(artifacts) }
  }

  /** 跨会话关键词搜索，委托 {@link SessionSearchService}。 */
  public async handleSearchSessions(
    payload: ChatSessionSearchRequest
  ): Promise<ChatSessionSearchResponse> {
    return this.sessionSearchService.searchSessions(payload)
  }

  private trackPendingWrite(write: Promise<void>): Promise<void> {
    this.pendingWrites.add(write)
    write.then(
      () => {
        this.pendingWrites.delete(write)
      },
      () => {
        this.pendingWrites.delete(write)
      }
    )
    return write
  }
}

function truncateHookText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…(+${value.length - max} chars)` : value
}

function compactHookTranscriptBlock(block: unknown): Nullable<Record<string, unknown>> {
  if (!isPlainObject(block)) return null
  const type = (block as { type?: unknown }).type
  if (type === 'text') {
    const text = (block as { text?: unknown }).text
    return isNonBlankString(text) ? { kind: 'text', text: truncateHookText(text, 4000) } : null
  }
  if (type === 'thinking') {
    const text = (block as { text?: unknown }).text
    return isNonBlankString(text) ? { kind: 'thinking', text: truncateHookText(text, 1200) } : null
  }
  if (type === 'tool-call') {
    const call = block as {
      toolName?: unknown
      args?: unknown
      result?: unknown
      serializedResult?: unknown
      error?: unknown
      isRunning?: unknown
    }
    const resultText = isNonBlankString(call.serializedResult)
      ? call.serializedResult
      : isPresent(call.result)
        ? JSON.stringify(call.result)
        : null
    return {
      kind: 'tool',
      tool: isString(call.toolName) ? call.toolName : 'unknown',
      args: call.args ?? {},
      ...(call.isRunning ? { running: true } : {}),
      ...(isNonBlankString(call.error) ? { error: truncateHookText(call.error, 600) } : {}),
      ...(resultText ? { result: truncateHookText(resultText, 4000) } : {}),
    }
  }
  return { kind: isString(type) ? type : 'block' }
}

function deepTruncateHookValue(value: unknown, maxStringChars: number, depth = 0): unknown {
  if (isNonBlankString(value) || isString(value))
    return (value as string).length > maxStringChars
      ? `${(value as string).slice(0, maxStringChars)}…(+${(value as string).length - maxStringChars} chars)`
      : value
  if (depth >= 8) return '…(max depth)'
  if (isArray(value)) {
    const capped = value.slice(0, 200)
    const out = capped.map((item) => deepTruncateHookValue(item, maxStringChars, depth + 1))
    if (value.length > capped.length) out.push(`…(+${value.length - capped.length} items)`)
    return out
  }
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        deepTruncateHookValue(item, maxStringChars, depth + 1),
      ])
    )
  return value
}

function compactHookDebugTurn(turn: unknown): Record<string, unknown> {
  const record = isPlainObject(turn) ? (turn as Record<string, unknown>) : {}
  return {
    turn: record.turn,
    role: record.roleLabel ?? record.roleId,
    model: record.roleRuntimeModel,
    enabledToolCategories: record.enabledToolCategories,
    contextPhaseTelemetry: record.contextPhaseTelemetry,
    allowedToolCount: isArray(record.allowedTools) ? record.allowedTools.length : undefined,
    systemPromptChars: isString(record.systemPrompt) ? record.systemPrompt.length : undefined,
    rawRequest: deepTruncateHookValue(record.messages, 6000),
    rawResponse: deepTruncateHookValue(record.assistantResponse, 6000),
  }
}

/**
 * 完整调试投影（full=true）：不截断，交出这一轮的全部上下文可观测性——供自动化测试工作台
 * 把内部 agent 的每一步与完整上下文归档到磁盘，做提示词/上下文/工具的量化优化。
 * 逐段 promptSegments（含文本）让外部能审计系统提示词的每一段；controlPlaneLedger/各 telemetry
 * 暴露注意力路由、工具分配与规划决策。
 */
function fullHookDebugTurn(turn: unknown): Record<string, unknown> {
  const record = isPlainObject(turn) ? (turn as Record<string, unknown>) : {}
  return {
    turn: record.turn,
    roleId: record.roleId,
    roleLabel: record.roleLabel,
    workflowType: record.workflowType,
    model: record.roleRuntimeModel,
    contextPhaseTelemetry: record.contextPhaseTelemetry,
    systemPrompt: record.systemPrompt,
    systemPromptChars: isString(record.systemPrompt) ? record.systemPrompt.length : undefined,
    promptSegments: record.promptSegments,
    skippedPromptSegments: record.skippedPromptSegments,
    recalledMemories: record.recalledMemories,
    devEnvironmentContext: record.devEnvironmentContext,
    stableCutoff: record.stableCutoff,
    enabledToolCategories: record.enabledToolCategories,
    allowedTools: record.allowedTools,
    toolSchemaTelemetry: record.toolSchemaTelemetry,
    toolAllocatorTelemetry: record.toolAllocatorTelemetry,
    turnPlanningTelemetry: record.turnPlanningTelemetry,
    runProfileTelemetry: record.runProfileTelemetry,
    controlPlaneLedger: record.controlPlaneLedger,
    messages: record.messages,
    assistantResponse: record.assistantResponse,
  }
}

/**
 * 会话级上下文治理投影（压缩/转交可观测性）：contextViews 每代压缩的前后 token、
 * runtime 的 contextCompaction/handoffSuggestion 状态机、usageTelemetry 供应方真值 token、
 * trace 里的 context-compaction 事件。全部是已落盘字段的只读摘要，供 headless 压测断言
 * ——不加这层投影，外部只能靠截图/间接 marker 猜「有没有压缩过」。
 */
function projectHookSessionContextState(session: Record<string, unknown>): Record<string, unknown> {
  const runtime = isPlainObject(session.runtime) ? (session.runtime as Record<string, unknown>) : {}
  const viewStore = isPlainObject(session.contextViewStore)
    ? (session.contextViewStore as Record<string, unknown>)
    : {}
  const views = isArray(viewStore.views) ? viewStore.views : []
  const trace = isArray(session.trace) ? session.trace : []
  const usageTelemetry = isArray(runtime.usageTelemetry) ? runtime.usageTelemetry : []
  return {
    contextViews: views.map((view) => {
      const record = isPlainObject(view) ? (view as Record<string, unknown>) : {}
      return {
        id: record.id,
        trigger: record.trigger,
        createdAt: record.createdAt,
        coveredMessageCount: record.coveredMessageCount,
        removedMessages: record.removedMessages,
        passes: record.passes,
        estimatedBefore: record.estimatedBefore,
        estimatedAfter: record.estimatedAfter,
        tokenStats: record.tokenStats,
      }
    }),
    contextCompaction: runtime.contextCompaction,
    lastContextCompactionAt: runtime.lastContextCompactionAt,
    lastContextUsageEstimate: runtime.lastContextUsageEstimate,
    handoffSuggestion: runtime.handoffSuggestion,
    stickyDockItems: deepTruncateHookValue(runtime.stickyDockItems, 400),
    usageTelemetry: usageTelemetry.slice(-12),
    compactionTrace: trace
      .filter(
        (entry) =>
          isPlainObject(entry) && (entry as Record<string, unknown>).kind === 'context-compaction'
      )
      .slice(-12),
  }
}

function compactHookTranscriptMessage(message: unknown): Record<string, unknown> {
  const record = isPlainObject(message) ? (message as Record<string, unknown>) : {}
  const blocks = isArray(record.blocks) ? record.blocks : []
  return {
    role: record.role,
    timestamp: record.timestamp,
    blocks: blocks.map(compactHookTranscriptBlock).filter(isPresent),
  }
}

export { ChatService }
