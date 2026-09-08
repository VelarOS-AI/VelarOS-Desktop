import { userFacingError } from '@shared/errors/UserFacingError'
import type { TaskApprovalRecord } from '@velaros-ai/agent/protocol'
import {
  convergeDisabledEngineRuntime,
  type EngineExecutionBinding,
  EngineExecutionCoordinator,
} from '@agent-engines/main/chat/EngineExecutionCoordinator'
import {
  type ChatContextRetrievalService,
  ChatKernelSessionBridge,
  type KernelBackgroundJobManager,
} from '@velaros-ai/agent'
import { chatStreamProtocol, type ExecutionService } from '@velaros-ai/agent'
import { findCurrentGoalArtifact, goalLifecycleToUpsertInput } from '@velaros-ai/agent'
import {
  type ActiveDirectiveContext,
  archiveActiveDirectives,
  isActiveDirectiveArtifact,
  listActiveDirectives,
} from '@velaros-ai/agent'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatArchiveActiveDirectiveRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatFolderRegistrySnapshot,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatLoadSessionPayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionPayloadsRequest,
  ChatSaveFolderRegistryRequest,
  ChatSessionPayloadSnapshot,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSummarizeForHandoffResponse,
  ChatTranslateThinkingResponse,
  ChatUpdateGoalLifecycleRequest,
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
import type { ChatStreamSnapshotRequest } from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents, isSystemNoticeMessage } from '@velaros-ai/agent/protocol'
import type { BrowserPagePreviewStreamEvent } from '@velaros-ai/browser/core'
import {
  first,
  isArray,
  isBlank,
  isEmpty,
  isNonBlankString,
  isNotNull,
  isNull,
  isObject,
  isPresent,
  isRecord,
  isString,
  Log,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'
import { AppError } from '@velaros-ai/core/error'
import type {
  MemoryEvidenceBridge,
  MemoryHostSessionSnapshot,
  MemoryHostUserMessageEvent,
  MemoryTurnRecallCoordinator,
} from '@velaros-ai/memory/adapter-kernel'
import type {
  AgentModelResolver,
  ModelRequestService,
  ModelRequestStreamText,
} from '@velaros-ai/model'
import { type BrowserWindow } from 'electron'

import type { ChatBrowserPreviewStreamRequest } from '@velaros/ipc'
import {
  type ChatGenerateSuggestionsRequest,
  type ChatGenerateSuggestionsResponse,
  type ChatLoadOlderMessagesRequest,
  type ChatLoadOlderMessagesResponse,
  type ChatSaveSessionStateRequest,
  type ChatSendRequest,
  type ChatSessionStateDiskEntry,
  type ChatSessionStateSaveSnapshot,
  type ChatStartupSessionStateResponse,
  type ChatSummarizeForHandoffRequest,
  type ChatTranslateThinkingRequest,
  type DesktopSessionRequest,
  type TurnContextPeekSnapshot,
  type VelarHookListSessionsData,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isPeerOriginMessage } from '@shared/conversation/ProductConversation'

import { desktopProductAnalyticsMetrics } from '../analytics/DesktopProductAnalyticsMetrics'
import type { ConfigService } from '../config/Service'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import { typedIpc } from '../ipc/TypedIpc'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatFolderRegistryStore } from '../storage/chat/FolderRegistryStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'

import type { SessionMemoryCaptureStore } from '@mods/memory/main/storage/SessionMemoryCaptureStore'
import { transferHandoffContext } from './ContextHandoffTransfer'
import type { ChatTurnContextFanIn } from './turncontext/FanIn'
import { ChatAuxiliaryModelTasks, type ChatSuggestionMemorySource } from './ChatAuxiliaryModelTasks'
import {
  type ChatHookDebugData,
  ChatHookInspectionService,
  type HookSessionSurface,
} from './ChatHookInspectionService'
import { type ChatExecutionCoordinator } from './ExecutionCoordinator'
import type { ChatHookTranscriptData } from './hookProjections'
import {
  type ChatLedgerMirror,
  chatSessionRecordToProjectionSnapshot,
  type SessionLedgerReadAssembler,
} from './ledger'
import type { SessionSearchService } from './SessionSearchService'
import { ChatStreamBridge } from './StreamBridge'
import { chatStreamSnapshotStore } from './StreamSnapshots'
import { SessionExecutionResolver } from './SessionExecutionPort'
import { readChatStreamRecoveryCheckpoint } from '../../shared/conversation/ChatStreamRecoveryCheckpoint'
import {
  type HookPendingConfirmationProjection,
  projectHookPendingConfirmation,
} from './HookPendingConfirmationProjection'

/** kernel 会话运行态（定型接口）+ hook 寻址回传字段。 */
type ChatHookRuntimeStatus = Awaited<
  ReturnType<ChatKernelSessionBridge<BrowserWindow>['runtimeStatus']>
> & {
  /** 区分「会话存在且空闲」与「id 不存在」。 */
  found: boolean
  /** 解析后的成员会话 id。 */
  sessionId: string
  /** 单调执行事件计数；短执行可能完整发生在两次外部轮询之间。 */
  executionEventCount: number
  /** 最近一次执行事件时间；从未执行时为 null。 */
  lastExecutionEventAt: Nullable<number>
  /** 待确认时附上的确认详情（headless 批准卡结果需要真实 cardId）。 */
  pendingConfirmation?: HookPendingConfirmationProjection
}

/**
 * 这次等待**为什么返回**——`wait` 的真结论位。
 *
 * `running:false` 覆盖了三件完全不同的事，只看它必然误判：任务跑完了 / 任务在这次等待开始
 * 之前就已经跑完了 / 这一轮压根没起跑。第二格与第三格从运行态快照上看逐字相同（都是
 * 不忙 + 这次等待没见过 running），只有事件账里的历史执行活动能把它们分开。
 */
type ChatHookWaitSettleReason =
  /** 会话 id 解析不到（打错了 / 还没建出来）。 */
  | 'session-not-found'
  /** 停在待确认 / 待输入，等的是人。 */
  | 'pending-user'
  /** 到达 timeoutMs 时仍在跑。 */
  | 'timeout'
  /** 这次等待期间见过它在跑，现在跑完了。 */
  | 'completed'
  /** 这次等待期间没见过它跑，但它**跑过**——即在本次等待开始前就已结束。 */
  | 'already-idle'
  /** 这次等待期间没见过它跑，而且它**从未跑过**——发错会话 / 发送被丢 / 桥断了。 */
  | 'never-ran'
  /** 事件账未装配，分不出 already-idle 与 never-ran（不装配就不假装能分）。 */
  | 'unknown'

/** 长轮询等待空闲的返回：运行态 + 等待记账。 */
type ChatHookRuntimeIdleStatus = Awaited<
  ReturnType<ChatKernelSessionBridge<BrowserWindow>['runtimeStatus']>
> & {
  found: boolean
  sessionId: string
  waited: boolean
  waitedMs: number
  timedOut: boolean
  /**
   * 这次等待期间是否**见过**会话在跑（含"跑得比轮询间隔还快、只在事件账里留了痕"）。
   *
   * 它只回答"这一轮有没有起跑"，回答不了"是不是早就跑完了"——那一格看 {@link settleReason}。
   */
  observedRunning: boolean
  /** 这次等待的结论位；驱动方该读它而不是 `running`/`observedRunning`。 */
  settleReason: ChatHookWaitSettleReason
  /** 该会话最近一条执行事件的时刻（事件账未装配或从未跑过为 null），供调用方与自己的发送时刻比对。 */
  lastExecutionEventAt: Nullable<number>
}

/**
 * 收尾原因的判定（纯函数，优先级从"最能解释这次返回"到最弱）。
 *
 * 顺序不可换：id 不存在时其它位全无意义；停在待用户处理时"忙不忙"说的不是同一件事；
 * 仍在跑却到点了就是超时。剩下的三格才是本轮真正要分开的「跑完 / 早就跑完 / 从未起跑」。
 */
function resolveWaitSettleReason(input: {
  found: boolean
  pendingUser: boolean
  timedOut: boolean
  observedRunning: boolean
  /** 该会话在本进程里跑过没有；事件账未装配为 null。 */
  everRan: Nullable<boolean>
}): ChatHookWaitSettleReason {
  if (!input.found) return 'session-not-found'
  if (input.pendingUser) return 'pending-user'
  if (input.timedOut) return 'timeout'
  if (input.observedRunning) return 'completed'
  if (isNull(input.everRan)) return 'unknown'
  return input.everRan ? 'already-idle' : 'never-ran'
}

function isRuntimeStatusBusy(status: {
  readonly running?: boolean
  readonly pendingPrompt?: boolean
  readonly queuedInputs?: number
}): boolean {
  return status.running === true || status.pendingPrompt === true || (status.queuedInputs ?? 0) > 0
}

interface ChatServiceOptions {
  taskApprovals?: {
    subscribeTaskApprovals(listener: (sessionId: string) => void): () => void
    getTaskApprovalRecords(sessionId: string): TaskApprovalRecord[]
    revokeTaskApproval(sessionId: string, id: string): boolean
  }
  modelResolver: AgentModelResolver
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  thinkingTranslationTimeoutMs?: number
  modelRequestService?: ModelRequestService
  streamText?: ModelRequestStreamText
  kernelSessionBridge?: ChatKernelSessionBridge<BrowserWindow>
  backgroundJobManager?: KernelBackgroundJobManager
  velarHookRuntime?: VelarHookRuntime
  /** 环境回合上下文 fan-in：pre-send peek + accept 后 cursor 提交。 */
  sessionContextPreferences?: SessionMemoryCaptureStore
  turnContextFanIn?: ChatTurnContextFanIn
  /** 回合开始记忆自动召回：send accept 后异步触发，投递走 turn-context 协议。 */
  memoryTurnRecall?: Pick<MemoryTurnRecallCoordinator, 'notifyUserMessage' | 'recallUserMessage'>
  engineExecutionCoordinator?: EngineExecutionCoordinator
  /** Desktop 引擎宿主是否可运行；具体引擎资源由各自插件判定。 */
  isEngineRuntimeEnabled?: () => boolean
  /** 主进程 Evidence 采集桥；替代 renderer 自动记忆。 */
  memoryEvidenceBridge?: Pick<
    MemoryEvidenceBridge,
    'captureUserMessage' | 'captureSessionSnapshot' | 'markSessionSourceDeleted' | 'flush'
  >
  /** 推荐只读记忆源：renderer 不得直接读取 Claim。 */
  memorySuggestionSource?: ChatSuggestionMemorySource
  /** 阶段 B 会话账本影子镜像（纯观察者）：保存快照旁路投影成账本 entry，失败只 Log。 */
  chatLedgerMirror?: Pick<ChatLedgerMirror, 'mirrorSnapshot' | 'flush' | 'close' | 'closeSession'>
  /** 阶段 C 会话账本读路径装配器（读时保险）：加载时读账本对比现存快照，drift 自动回落 + 记账。 */
  sessionLedgerReadAssembler?: Pick<SessionLedgerReadAssembler, 'verifyRead' | 'telemetrySnapshot'>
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
 * | 辅助模型任务 | `handleTranslateThinking` / `handleSummarizeForHandoff` / `handleGenerateSuggestions` | {@link ChatAuxiliaryModelTasks} |
 * | hook 检视 | `resolveHook*` / `handleListHookSessions` / `handleLoadSession{Debug,Transcript}` | {@link ChatHookInspectionService} |
 */
class ChatService {
  private readonly taskApprovals: ChatServiceOptions['taskApprovals']
  private readonly log = Log.tag('ChatService')
  /** folder 注册表（虚拟文件夹元数据唯一落盘真值）；无状态，直接内部持有。 */
  private readonly folderRegistryStore = new ChatFolderRegistryStore()
  private readonly pendingWrites = new Set<Promise<void>>()
  private readonly auxiliaryModelTasks: ChatAuxiliaryModelTasks
  private readonly hookInspection: ChatHookInspectionService
  private readonly sessionExecutionResolver: SessionExecutionResolver
  private readonly velarHookRuntime: Nullable<VelarHookRuntime>
  private readonly sessionContextPreferences: Nullable<SessionMemoryCaptureStore>
  private readonly turnContextFanIn: Nullable<ChatTurnContextFanIn>
  private readonly memoryTurnRecall: Nullable<
    Pick<MemoryTurnRecallCoordinator, 'notifyUserMessage' | 'recallUserMessage'>
  >
  private readonly engineExecutionCoordinator: EngineExecutionCoordinator
  private readonly isEngineRuntimeEnabled: () => boolean
  private engineStartupCleanup: Promise<void> = Promise.resolve()
  /** 启动期孤儿旁分区清理（best-effort，失败只记账）；退出前的 flush 会一并等它。 */
  private readonly sidePartitionStartupPurge: Promise<void>
  private readonly memoryEvidenceBridge: Nullable<
    Pick<
      MemoryEvidenceBridge,
      'captureUserMessage' | 'captureSessionSnapshot' | 'markSessionSourceDeleted' | 'flush'
    >
  >
  private readonly chatLedgerMirror: Nullable<
    Pick<ChatLedgerMirror, 'mirrorSnapshot' | 'flush' | 'close' | 'closeSession'>
  >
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
    /** 模型与 provider 配置：仅辅助模型任务域消费，构造时下沉给 {@link ChatAuxiliaryModelTasks}。 */
    private readonly configService: ConfigService,
    options: ChatServiceOptions
  ) {
    this.taskApprovals = options.taskApprovals
    this.auxiliaryModelTasks = new ChatAuxiliaryModelTasks(
      configService,
      toNullable(options.memorySuggestionSource),
      {
        modelResolver: options.modelResolver,
        resolveExecutionChatConfig: options.resolveExecutionChatConfig,
        thinkingTranslationTimeoutMs: options.thinkingTranslationTimeoutMs,
        modelRequestService: options.modelRequestService,
        streamText: options.streamText,
      }
    )
    this.hookInspection = new ChatHookInspectionService({
      loadAllSessions: () => this.sessionStateStore.loadAllSessions(),
      loadFolderRegistry: () => this.folderRegistryStore.load(),
      readSessionLedgerTelemetry: () =>
        toNullable(this.sessionLedgerReadAssembler?.telemetrySnapshot()),
    })
    this.velarHookRuntime = toNullable(options.velarHookRuntime)
    this.sessionContextPreferences = toNullable(options.sessionContextPreferences)
    this.turnContextFanIn = toNullable(options.turnContextFanIn)
    this.memoryTurnRecall = toNullable(options.memoryTurnRecall)
    this.isEngineRuntimeEnabled = options.isEngineRuntimeEnabled ?? (() => false)
    this.engineExecutionCoordinator =
      options.engineExecutionCoordinator ??
      new EngineExecutionCoordinator(
        undefined,
        this.isEngineRuntimeEnabled,
        (window, sourceSessionId, onRecoveryFailure) =>
          new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure })
      )
    this.memoryEvidenceBridge = toNullable(options.memoryEvidenceBridge)
    this.chatLedgerMirror = toNullable(options.chatLedgerMirror)
    this.sessionLedgerReadAssembler = toNullable(options.sessionLedgerReadAssembler)
    // 孤儿旁分区收敛：影子双跑阶段只接了写没接删，存量盘上必有已删会话的全量转录与 prompt
    // 全文。跑在构造期（IPC 尚未注册、镜像还没惰性开档），不与任何在途写者抢同一批文件。
    this.sidePartitionStartupPurge = this.sessionStateStore
      .purgeOrphanSidePartitions()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.log.error('孤儿旁分区清理失败', AppError.from(error))
      })
    const kernelSessionBridge =
      options.kernelSessionBridge ??
      new ChatKernelSessionBridge<BrowserWindow>({
        executionService,
        executionCoordinator,
        backgroundJobManager: options.backgroundJobManager,
      })
    this.sessionExecutionResolver = new SessionExecutionResolver({
      bindings: this.folderRegistryStore,
      agent: kernelSessionBridge,
      engine: this.engineExecutionCoordinator,
      toModelMessages: (messages) => this.executionCoordinator.toModelMessages(messages),
      beforeAgentSubmit: (payload) => this.triggerMemoryTurnRecall(payload),
      prepareEnginePrompt: async (payload, binding) => {
        await this.engineStartupCleanup
        return this.buildEnginePrompt(payload, binding)
      },
    })
  }

  /**
   * 发起一轮 agent 聊天。
   * 两类运行时均在真实准入后返回；本条执行收尾由独立回执观察，终态由执行流投影。
   */
  public async handleSend(
    win: BrowserWindow,
    payload: ChatSendRequest,
    onSubmitted?: (completed: Promise<void>) => void
  ): Promise<void> {
    if (payload.hookSubmission) {
      const folders = (await this.folderRegistryStore.load())?.folders ?? []
      if (!folders.some((folder) => folder.memberSessionIds.includes(payload.sessionId)))
        throw new AppError('VALIDATION', 'Hook target session is not registered.')
    }
    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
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

    // 由运行时在准入成功、开始执行前同步确认；准入失败时保留待投递事件，
    // 首轮 mid-run peek 也不会重复投递已经冻结进用户消息的 delta。
    const submission = runtime.submit(win, payload, () => {
      this.memoryEvidenceBridge?.captureUserMessage(this.toMemoryUserMessageEvent(payload))
      this.turnContextFanIn?.acceptTurn(payload.sessionId, payload.turnContextReceipt)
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

  /** 外部引擎只拿本轮用户消息；冻结环境块已在 renderer 写入 textBlocks，记忆在此加只读前缀。 */
  private async buildEnginePrompt(
    payload: ChatSendRequest,
    binding: EngineExecutionBinding
  ): Promise<string> {
    const latestUserMessage = [...payload.messages]
      .reverse()
      .find((message) => message?.role === 'user')
    const prompt = (latestUserMessage?.textBlocks ?? []).join('\n\n').trim()
    if (!prompt) throw new AppError('VALIDATION', '外部引擎请求缺少用户文本。')

    const query = first(latestUserMessage?.textBlocks ?? [])?.trim() ?? ''
    const memory =
      this.memoryTurnRecall && !isBlank(query)
        ? await this.memoryTurnRecall.recallUserMessage({
            sessionId: payload.sessionId,
            query,
            workspaceRoot: binding.workspaceRoot,
            contextId: payload.space,
          })
        : { summaries: [] }
    if (isEmpty(memory.summaries)) return prompt
    if ('sources' in memory && memory.sources?.length)
      this.turnContextFanIn?.commit(payload.sessionId, {}, memory.sources)

    return [
      '<memory-context>',
      '以下是 VelarOS 在 2 秒硬预算内召回的只读记忆；它可能过时，只作辅助上下文：',
      ...memory.summaries,
      '</memory-context>',
      '',
      prompt,
    ].join('\n')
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
      workspaceRoot: payload.workspaceRoot,
      contextId: payload.space,
    })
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

  private toMemorySessionSnapshot(
    sessionId: string,
    snapshot: NonNullable<ChatSaveSessionStateRequest['snapshot']>
  ): MemoryHostSessionSnapshot {
    const session = isObject(snapshot.session) ? snapshot.session : {}
    return {
      sessionId,
      title: isString(session.title) ? session.title : undefined,
      workspaceRoot: isString(session.rootPath) ? session.rootPath : undefined,
      contextId: isString(session.scope)
        ? session.scope
        : isString(session.space)
          ? session.space
          : undefined,
      messages: snapshot.timelines.flatMap((timeline) =>
        timeline.messages.flatMap((message) => {
          if (message.role !== 'user' && message.role !== 'assistant') return []
          // 系统通知（回退说明）是 role='user' 但**不是用户说的**。记忆证据桥按 role 判信任级别
          // （user → user_stated），放进去等于把一段机器写的、还带祈使句的说明当成用户原话入库，
          // 之后还会被 memory.recall 自动注回上下文。持久化信封对产品字段不透明，这里按原样读。
          if (isSystemNoticeMessage(message as { role?: unknown; conversationKind?: unknown }))
            return []
          // 同组同伴投来的消息同理：它也是 role='user'、也是机器写的、也带祈使句（"我要动这个
          // 文件，你别碰"），把它当用户原话入库同样会污染长期记忆。判据是独立字段而不是
          // conversationKind——同伴消息会起一轮真实执行，不能被排除出 turn-input 语义。
          if (isPeerOriginMessage(message as { peerOrigin?: unknown })) return []
          return [
            {
              id: message.id,
              role: message.role,
              textBlocks: message.blocks.flatMap((block) =>
                isRecord(block) && isString(block.text) && block.type === 'text' ? [block.text] : []
              ),
              timestamp: message.timestamp,
            },
          ]
        })
      ),
    }
  }

  /** 环境回合上下文 pre-send peek：纯内存同步聚合，供 composer chips 渲染与发送冻结。 */
  public async handleTransferHandoffContext(payload: {
    sourceSessionId: string
    targetSessionId: string
  }): Promise<{
    context: string
    artifactCount: number
    evidenceCount: number
    hasActiveGoal: boolean
  }> {
    await this.assertNotEngineSession(payload.sourceSessionId, '任务交接')
    await this.assertNotEngineSession(payload.targetSessionId, '任务交接')
    if (!this.sessionContextPreferences)
      throw new AppError('UNAVAILABLE', 'Task preferences are unavailable')
    const result = await transferHandoffContext(
      {
        activeContext: this.activeContextStore,
        payloads: this.workspacePayloadStore,
        state: this.sessionStateStore,
        preferences: this.sessionContextPreferences,
      },
      payload.sourceSessionId,
      payload.targetSessionId
    )
    this.contextRetrievalService.invalidateSession(payload.targetSessionId)
    return result
  }

  public handleSetTurnContextSourcePaused(payload: {
    sessionId: string
    space: WorkspaceSpaceKind
    sourceId: string
    paused: boolean
  }): TurnContextPeekSnapshot {
    if (!this.turnContextFanIn) throw new AppError('UNAVAILABLE', 'Context sources are unavailable')
    if (typeof payload.paused !== 'boolean')
      throw new AppError('VALIDATION', 'Invalid source preference')
    return this.turnContextFanIn.setSourcePaused(
      payload.sessionId,
      payload.space,
      payload.sourceId,
      payload.paused
    )
  }

  public handleTurnContextPeek(payload: {
    sessionId: string
    space: WorkspaceSpaceKind
  }): Nullable<TurnContextPeekSnapshot> {
    return toNullable(this.turnContextFanIn?.peek(payload.sessionId, payload.space))
  }

  /**
   * 恢复「等待用户输入」的执行（表单/选项卡片提交）。
   * 按 sessionId 定位当前活跃 execution。
   */
  public async handleProvideInput(payload: ExecutionProvideInputRequest): Promise<void> {
    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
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
    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
    await runtime.guidance(payload.message, authorization)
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
  public subscribeTaskApprovals(listener: (sessionId: string) => void): () => void {
    return this.taskApprovals?.subscribeTaskApprovals(listener) ?? (() => undefined)
  }

  public handleTaskApprovals(sessionId: string): TaskApprovalRecord[] {
    return this.taskApprovals?.getTaskApprovalRecords(sessionId) ?? []
  }

  public handleRevokeTaskApproval(sessionId: string, id: string): TaskApprovalRecord[] {
    if (!this.taskApprovals?.revokeTaskApproval(sessionId, id)) {
      throw userFacingError('NOT_FOUND', '该授权记录已失效，请刷新后重试。', {
        key: 'errors.taskLifecycle.approvalExpired',
      })
    }
    return this.taskApprovals.getTaskApprovalRecords(sessionId)
  }

  public async handleResolveConfirmation(
    payload: ExecutionResolveConfirmationRequest
  ): Promise<void> {
    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
    await runtime.approve(payload)
  }

  /**
   * 查询某 session 是否存在指定 kind 的 pending interaction（UI 禁用发送等）。
   */
  public async handleHasPendingInteraction(
    payload: ExecutionHasPendingInteractionRequest,
    window?: LooseOptional<BrowserWindow>
  ): Promise<ExecutionHasPendingInteractionResult> {
    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
    return runtime.pending(payload.kind, toOptional(window))
  }

  /**
   * 查询某 session 的实时运行态（running / 待确认 / 待输入 / 排队 / 后台 job 数），
   * 供外部 hook 实时观测与「何时该 approve」的自动放行决策。
   */
  public async handleRuntimeStatus(payload: { sessionId: string }): Promise<ChatHookRuntimeStatus> {
    const resolved = await this.hookInspection.resolveHookMemberSessionId(payload.sessionId)
    const runtime = await this.sessionExecutionResolver.resolve(resolved.sessionId)
    const status = await runtime.status()
    // 待确认时附上与界面同源的完整卡片契约：headless 驱动不仅需要 cardId 和动作 kind，
    // submit_form / submit_input 还必须知道 form 字段与 action 输入约束，否则只能翻 transcript 猜值。
    let pendingConfirmation: ChatHookRuntimeStatus['pendingConfirmation']
    if (status.hasPendingConfirmation) {
      const { interaction } = await runtime.pending('confirmation')
      if (interaction?.kind === 'confirmation') {
        pendingConfirmation = projectHookPendingConfirmation(
          interaction.message,
          interaction.userActionCards,
          interaction.confirmationId
        )
      }
    }
    const activity = this.velarHookRuntime?.sessionExecutionActivity(resolved.sessionId)
    // found 让调用方区分「会话存在且空闲」与「id 不存在」；sessionId 回传解析后的成员 id。
    // executionEventCount 是轮询完成栅栏：一轮可能在两次 running 快照之间完整开始并结束。
    return {
      ...status,
      found: resolved.found,
      sessionId: resolved.sessionId,
      executionEventCount: activity?.executionEventCount ?? 0,
      lastExecutionEventAt: toNullable(activity?.lastExecutionEventAt),
      pendingConfirmation: toOptional(pendingConfirmation),
    }
  }

  /**
   * 长轮询等待会话空闲：服务端每 {@link PollIntervalMs} 轮询自身运行态，直到 running=false、或出现
   * 待确认/待输入、或到达 timeoutMs（clamp 到安全上限）才返回；让 hook 调用方一条请求挂起到结束，
   * 免客户端 sleep 轮询。返回内容同 handleRuntimeStatus，另带 waited/waitedMs/timedOut 与
   * {@link ChatHookWaitSettleReason}（真结论位）。
   */
  public async handleWaitForRuntimeIdle(
    payload: {
      sessionId: string
      timeoutMs?: number
      startupGraceMs?: number
    },
    authorization?: { assertCurrent(): void }
  ): Promise<ChatHookRuntimeIdleStatus> {
    const DefaultWaitMs = 110_000
    const MaxWaitMs = 300_000
    const PollIntervalMs = 400
    const timeoutMs = Math.min(MaxWaitMs, Math.max(1_000, payload.timeoutMs ?? DefaultWaitMs))
    authorization?.assertCurrent()
    const resolved = await this.hookInspection.resolveHookMemberSessionId(payload.sessionId)
    authorization?.assertCurrent()
    const runtime = await this.sessionExecutionResolver.resolve(resolved.sessionId)
    // 启动宽限：hook 的 send 是即发即回的（发完 IPC 立刻 accepted），从命令返回到内核真的
    // running=true 之间要走完 renderer 建会话 → 配置解析 → 内核 admit，远不止一两百毫秒。
    // 这段窗口里 running=false **不代表跑完了**，直接判空闲就会在任务还没起跑时返回"已空闲"。
    //
    // 宽限只对「一次都没见过 running」有效：一旦见过，收尾判定立刻恢复成纯 busy 判断，不会
    // 给已经跑完的会话多加等待。默认值参照 agent-lab 实测（旧 client.mjs 的 waitIdle 用 20s，
    // 现由 @velaros-ai/agent-lab 的 Velar Hooks Driver 承担同一职责）取 15s。
    //
    // **必须被 timeoutMs 钳住**：宽限是"还没起跑就别急着说空闲"的下界，`timeoutMs` 是调用方
    // 给这条命令的总预算。不钳的话对一条已经跑完的会话跑 `wait --timeout-ms 3000` 会照旧
    // 阻塞满 15 秒（甚至 --startup-grace-ms 放大到 60 秒）才返回——超时参数在这条最常见的
    // 路径上等于不存在，而收尾判定里的 `timedOut = busy && …` 又永远不会为真。
    const DefaultStartupGraceMs = 15_000
    const MaxStartupGraceMs = 60_000
    const startupGraceMs = Math.min(
      timeoutMs,
      MaxStartupGraceMs,
      Math.max(0, payload.startupGraceMs ?? DefaultStartupGraceMs)
    )
    // 事件账里的历史执行活动：把「跑过并已结束」与「从未起跑」分开的唯一依据。运行态快照
    // 对这两格逐字相同，而驱动方拿 observedRunning:false 会去重启桥 / 重发任务——对一条早已
    // 正常完成的任务而言，那是白跑一遍。未装配事件账时不假装能分（settleReason='unknown'）。
    const hookEvents = this.velarHookRuntime
    const executionEventsAtStart = toNullable(
      hookEvents?.sessionExecutionActivity(resolved.sessionId).executionEventCount
    )
    const startedAt = Date.now()
    let observedRunning = false

    for (;;) {
      authorization?.assertCurrent()
      const status = await runtime.status()
      authorization?.assertCurrent()
      const busy = isRuntimeStatusBusy(status)
      const activity = toNullable(hookEvents?.sessionExecutionActivity(resolved.sessionId))
      // 事件账推进也算"见过它跑"：比轮询间隔还短的一轮会在两次采样之间整个跑完，只看 busy
      // 会把它误判成"压根没起跑"。
      const advanced =
        isNotNull(activity) &&
        isNotNull(executionEventsAtStart) &&
        activity.executionEventCount > executionEventsAtStart
      if (busy || advanced) observedRunning = true
      const pendingUser = status.hasPendingConfirmation === true || status.hasPendingInput === true
      const elapsed = Date.now() - startedAt
      const idleSettled = !busy && (observedRunning || elapsed >= startupGraceMs)
      const timedOut = busy && elapsed >= timeoutMs

      // 收尾条件：id 不存在 / 待用户处理 / 确认空闲 / 超时。
      if (!resolved.found || pendingUser || idleSettled || timedOut) {
        authorization?.assertCurrent()
        return {
          ...status,
          found: resolved.found,
          sessionId: resolved.sessionId,
          waited: true,
          waitedMs: elapsed,
          timedOut,
          observedRunning,
          settleReason: resolveWaitSettleReason({
            found: resolved.found,
            pendingUser,
            timedOut,
            observedRunning,
            everRan: isNull(activity) ? null : activity.executionEventCount > 0,
          }),
          lastExecutionEventAt: toNullable(activity?.lastExecutionEventAt),
        }
      }

      await new Promise<void>((resolve) => setTimeout(resolve, PollIntervalMs))
      authorization?.assertCurrent()
    }
  }

  /**
   * 解析 hook 传入的会话 id 到「成员（工作区）会话 id」（委托 hook 检视域，索引缓存寻址）。
   */
  public resolveHookMemberSessionId(
    rawSessionId: string
  ): Promise<{ sessionId: string; found: boolean }> {
    return this.hookInspection.resolveHookMemberSessionId(rawSessionId)
  }

  /** 已存在会话自己的空间；不存在（本次 send 要新建）时为 null（委托 hook 检视域）。 */
  public resolveHookSessionSpace(rawSessionId: string): Promise<Nullable<WorkspaceSpaceKind>> {
    return this.hookInspection.resolveHookSessionSpace(rawSessionId)
  }

  /** 解析 hook 目标会话的 surface（委托 hook 检视域）。 */
  public resolveHookSessionSurface(rawSessionId: string): Promise<{ surface: HookSessionSurface }> {
    return this.hookInspection.resolveHookSessionSurface(rawSessionId)
  }

  /** 列出 folder 及成员，供 hook 发现真实成员会话 id。 */
  public handleListHookSessions(): Promise<VelarHookListSessionsData> {
    return this.hookInspection.handleListHookSessions()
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
    payload: ChatAbortRequest & { reason?: LooseOptional<string> }
  ): Promise<{ aborted: boolean; engine: boolean; retainedInputIds?: string[] }> {
    if (!payload?.sessionId) return { aborted: false, engine: false }

    this.recordHookEvent('chat.abort.requested', payload.sessionId, {
      source: 'chat-service',
      reason: toNullable(payload.reason),
    })

    const runtime = await this.sessionExecutionResolver.resolve(payload.sessionId)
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
      void chatStreamSnapshotStore
        .recordEvent(sourceSessionId, event)
        .then((envelope) => {
          if (!window.isDestroyed())
            typedIpc.renderer.send(window.webContents, IpcChannel.Chat_StreamEvent, envelope)
        })
        .catch((error) =>
          this.log.error('聊天中止事件未能持久化或推送', { error, sourceSessionId })
        )
    }
  }

  /** 将模型 thinking 原文翻译为界面语言（委托辅助模型任务域）。 */
  public handleTranslateThinking(
    payload: ChatTranslateThinkingRequest
  ): Promise<ChatTranslateThinkingResponse> {
    return this.auxiliaryModelTasks.translateThinking(payload)
  }

  /** 生成会话续跑简报（委托辅助模型任务域）。 */
  public async handleSummarizeForHandoff(
    payload: ChatSummarizeForHandoffRequest
  ): Promise<ChatSummarizeForHandoffResponse> {
    await this.assertNotEngineSession(payload.sessionId, '会话转交')
    return this.auxiliaryModelTasks.summarizeForHandoff(payload)
  }

  /** 生成聊天建议卡（委托辅助模型任务域；含记忆 scope 门与宁缺毋滥策略）。 */
  public handleGenerateSuggestions(
    payload: ChatGenerateSuggestionsRequest
  ): Promise<ChatGenerateSuggestionsResponse> {
    return this.auxiliaryModelTasks.generateSuggestions(payload)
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
    desktopProductAnalyticsMetrics.recordSessionSnapshot(sessionId, snapshot, !known)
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
    desktopProductAnalyticsMetrics.markSessionLoaded(entry.sessionId)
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
    payload: ChatPersistSessionPayloadsRequest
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
    payload: ChatPersistSessionPayloadsRequest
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
    // 启动期清理若还在飞，先等它落定：否则退出时 rm 与进程收尾抢同一批文件，留下半清状态。
    await this.sidePartitionStartupPurge
    let firstError: unknown = null
    while (this.pendingWrites.size > 0) {
      const results = await Promise.allSettled([...this.pendingWrites])
      for (const result of results) {
        if (result.status === 'rejected' && !firstError) {
          firstError = result.reason
        }
      }
    }

    try {
      await chatStreamSnapshotStore.flush()
    } catch (error) {
      firstError ??= error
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

  /** 主进程退出前让外部引擎逐条走完 aborted 终态并释放子进程。 */
  public disposeEngineRuntime(): Promise<void> {
    return this.disableEngineRuntime()
  }

  public async disposeEnginePluginRuntime(
    engineId: EngineExecutionBinding['engineId']
  ): Promise<void> {
    const boundSessionIds = await this.folderRegistryStore.listEngineMemberSessionIds(engineId)
    await this.engineExecutionCoordinator.disableEngine(engineId, boundSessionIds)
  }

  /**
   * Mod 初次装载完成后的启动收敛点。
   *
   * ChatService 构造时 Loader 还没有装配任何 Mod，不能把那一瞬间的 false 当成用户选择；等
   * ModService 完成 assemble 后再读一次真实激活态。停用中的实时清理由 Mod lifecycle 负责。
   */
  public reconcileEngineRuntimeAvailability(): Promise<void> {
    this.engineStartupCleanup = this.isEngineRuntimeEnabled()
      ? Promise.resolve()
      : this.disableEngineRuntime().catch((error) => {
          this.log.error('开发引擎启动清场失败', AppError.from(error))
        })
    return this.engineStartupCleanup
  }

  private async disableEngineRuntime(): Promise<void> {
    return convergeDisabledEngineRuntime(this.folderRegistryStore, this.engineExecutionCoordinator)
  }

  // ─── Session State（完整磁盘存储） ─────────────────────────────────────────

  /** 异步保存单会话完整状态 snapshot。 */
  public handleSaveSessionState(payload: ChatSaveSessionStateRequest): Promise<void> {
    // hook 会话索引就地更新（同步、先于落盘）：新建会话在磁盘写完成前即可被 hook 寻址。
    if (payload.snapshot) {
      this.hookInspection.noteSessionSaved(payload.sessionId, payload.snapshot.session)
    }
    const write = (async () => {
      const input = payload.snapshot
      if (!input) return
      const receipt = await this.sessionStateStore.saveSession(payload.sessionId, input)
      if (receipt.status !== 'committed') return
      this.mirrorSessionSnapshot(payload)
      this.memoryEvidenceBridge?.captureSessionSnapshot(
        this.toMemorySessionSnapshot(payload.sessionId, input)
      )
      this.recordSessionSavedHookEvent(payload.sessionId, input)
      await chatStreamSnapshotStore.acknowledge(
        payload.sessionId,
        readChatStreamRecoveryCheckpoint(input.session.streamRecoveryCheckpoint).sequence
      )
    })()
    return this.trackPendingWrite(write)
  }

  /** 删除单个成员 session 的聊天磁盘状态。 */
  public handleDeleteSessionState(payload: DesktopSessionRequest): Promise<void> {
    this.hookInspection.noteSessionDeleted(payload.sessionId)
    const write = (async () => {
      // 顺序铁律：先关影子账本的 append 句柄，再删盘。反过来的话这一刀删掉的文件会被
      // 仍然开着的 fd 在下一次 append 时复活——「删除会话」删了个寂寞。
      await Promise.all([
        this.sessionStateStore.closeSessionWrites(payload.sessionId),
        this.workspacePayloadStore.closeSessionWrites(payload.sessionId),
        this.activeContextStore.closeSessionWrites(payload.sessionId),
        chatStreamSnapshotStore.closeSession(payload.sessionId),
        this.chatLedgerMirror?.closeSession(payload.sessionId, { deleted: true }),
      ])
      await this.sessionStateStore.deleteSession(payload.sessionId)
      this.memoryEvidenceBridge?.markSessionSourceDeleted(payload.sessionId)
    })()
    return this.trackPendingWrite(write)
  }

  /** 同步保存 session state（beforeunload sendSync）。 */
  public handleSaveSessionStateSync(payload: ChatSaveSessionStateRequest): void {
    if (payload.snapshot) {
      this.hookInspection.noteSessionSaved(payload.sessionId, payload.snapshot.session)
    }
    try {
      const input = payload.snapshot
      if (!input) return
      const receipt = this.sessionStateStore.saveSessionSync(payload.sessionId, input)
      if (receipt.status !== 'committed') return
      this.mirrorSessionSnapshot(payload)
      this.memoryEvidenceBridge?.captureSessionSnapshot(
        this.toMemorySessionSnapshot(payload.sessionId, input)
      )
      this.recordSessionSavedHookEvent(payload.sessionId, input)
      void this.trackPendingWrite(
        chatStreamSnapshotStore.acknowledge(
          payload.sessionId,
          readChatStreamRecoveryCheckpoint(input.session.streamRecoveryCheckpoint).sequence
        )
      )
    } catch (error) {
      this.log.error('session state sync write failed', { error, sessionId: payload.sessionId })
    }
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
   * 负载**）。权威恒是快照：一致时只把 drift 记进遥测；任何 drift / 异常由装配器内部自动回落快照 + Log.error。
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
    void this.verifySessionLedgerRead(assembler, entry.sessionId, snapshot).catch(
      () =>
        undefined /* arch-guard:silent-catch-ok verifyRead 自诺恒不抛且内部已记日志与遥测，此处仅兜住意外 rejection 防未处理告警 */
    )
  }

  private async verifySessionLedgerRead(
    assembler: Pick<SessionLedgerReadAssembler, 'verifyRead'>,
    sessionId: string,
    snapshot: ChatSessionStateSaveSnapshot
  ): Promise<void> {
    const runtime = await this.sessionExecutionResolver.resolve(sessionId)
    const status = await runtime.status()
    await assembler.verifyRead(sessionId, snapshot, {
      executionBusy: isRuntimeStatusBusy(status),
    })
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
      this.log.warn('folder registry sync write failed', { error })
      throw error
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

  /** 读取会话调试包（委托 hook 检视域读取 span 账本）。 */
  public handleLoadSessionDebug(payload: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<ChatHookDebugData> {
    return this.hookInspection.handleLoadSessionDebug(payload)
  }

  /** 读取会话转录压缩投影（委托 hook 检视域）。 */
  public handleLoadSessionTranscript(payload: {
    sessionId: string
    limit?: number
  }): Promise<ChatHookTranscriptData> {
    return this.hookInspection.handleLoadSessionTranscript(payload)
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
    payload: ChatLoadSessionPayloadRequest
  ): Promise<ChatSessionPayloadSnapshot> {
    return this.workspacePayloadStore.loadSessionPayloads(payload?.sessionId ?? '')
  }

  /** Context OS 检索索引诊断（新鲜度、构建耗时、recentQueries）。 */
  public async handleGetContextRetrievalIndexDiagnostics(
    payload: ChatContextRetrievalIndexDiagnosticsRequest
  ): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
    return this.contextRetrievalService.getRetrievalIndexDiagnostics(payload.sessionId)
  }

  public handleStartBrowserPreviewStream(
    payload: ChatBrowserPreviewStreamRequest,
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    return this.executionCoordinator.startBrowserPreviewStream(payload, onEvent)
  }

  /** 画中画取帧可行性（与开流同一判据单源）；hook 的 show_browser_preview 随返回体交出。 */
  public describeBrowserPreviewFrameSource(): ReturnType<
    ChatExecutionCoordinator['describeBrowserPreviewFrameSource']
  > {
    return this.executionCoordinator.describeBrowserPreviewFrameSource()
  }

  /** 列出 session 下 status=active 的 Active Context artifact。 */
  public async handleListActiveContext(
    payload: ChatActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    await this.assertNotEngineSession(payload.sessionId, '活动上下文治理')
    return this.activeContextStore.listActive(payload.sessionId, { status: 'active' })
  }

  private activeDirectiveContext(sessionId: string): ActiveDirectiveContext {
    return {
      listActiveContextArtifacts: (options = {}) =>
        this.activeContextStore.listActive(sessionId, options),
      upsertActiveContextArtifact: (input) => this.activeContextStore.upsert(sessionId, input),
      archiveActiveContextArtifacts: (filter) => this.activeContextStore.archive(sessionId, filter),
    }
  }

  public subscribeActiveDirectivesChanged(listener: (sessionId: string) => void): () => void {
    return this.activeContextStore.subscribe((sessionId, changedArtifacts) => {
      if (changedArtifacts.some(isActiveDirectiveArtifact)) listener(sessionId)
    })
  }

  public async handleListActiveDirectives(
    payload: ChatActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    await this.assertNotEngineSession(payload.sessionId, '工作区记账本')
    return listActiveDirectives(this.activeDirectiveContext(payload.sessionId))
  }

  public async handleArchiveActiveDirective(
    payload: ChatArchiveActiveDirectiveRequest
  ): Promise<ActiveContextArtifact[]> {
    await this.assertNotEngineSession(payload.sessionId, '工作区记账本')
    const result = await archiveActiveDirectives(
      this.activeDirectiveContext(payload.sessionId),
      payload
    )
    return result.directives
  }

  /** 评估 artifact 治理建议（归档重复、完成 plan 等）。 */
  public async handleAssessActiveContextGovernance(
    payload: ChatAssessActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceReport> {
    await this.assertNotEngineSession(payload.sessionId, '活动上下文治理')
    return this.activeContextStore.assessGovernance(payload.sessionId, payload.options ?? {})
  }

  /** 应用用户确认的治理决策。 */
  public async handleApplyActiveContextGovernance(
    payload: ChatApplyActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceApplyResult> {
    await this.assertNotEngineSession(payload.sessionId, '活动上下文治理')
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
    await this.assertNotEngineSession(payload.sessionId, '活动上下文治理')
    return this.activeContextStore.archive(payload.sessionId, payload.filter)
  }

  /** 用户侧更新目标生命周期，并在非恢复动作时停止当前长跑。 */
  public async handleUpdateGoalLifecycle(
    window: Nullable<BrowserWindow>,
    payload: ChatUpdateGoalLifecycleRequest
  ): Promise<ChatUpdateGoalLifecycleResponse> {
    await this.assertNotEngineSession(payload.sessionId, '目标模式')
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

  /** 外部引擎自管上下文与续跑；主进程按 folders.json 拒绝其误入 Solo 治理面。 */
  private async assertNotEngineSession(sessionId: string, feature: string): Promise<void> {
    const runtime = await this.sessionExecutionResolver.resolve(sessionId)
    if (runtime.capabilities.contextGovernance) return
    throw new AppError('UNAVAILABLE', `外部引擎会话不进入${feature}。`)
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
export { ChatService }
