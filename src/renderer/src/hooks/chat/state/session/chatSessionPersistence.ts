/**
 * `chatSessionPersistence.ts` — 聊天会话持久化
 *
 * 存储架构（简化后）：
 *
 *  磁盘文件（主进程，权威存储）
 *    - 每个 `session` 一个 `manifest-v4.json`，消息由主进程拆成 `timeline` 分块
 *    - 写入时机：`streaming` 结束时（异步）+ `beforeunload` 时（同步）
 *    - 读取时机：应用启动后异步批量加载
 *
 *  不再使用 `localStorage` / `sessionStorage` / `warmup` 缓存。
 */

import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type {
  ChatMessage,
  ChatProviderId,
  ChatSessionStateSaveSnapshot,
  ChatSessionStateTimelineSnapshot,
  UserActionCard,
  WorkspaceAutoApprovalNotice,
  WorkspaceCheckpointSnapshot,
} from '@velaros/core/types'
import { resolveStoredChatSessionFields } from '@velaros/core/utils/resolveStoredChatSession'

import type {
  ChatMessagePaging,
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatWorkerThread,
  ChatWorkspaceContext,
  ChatWorkspaceCrewAgentRunRecord,
  ChatWorkspaceCrewEnvelopeStatus,
  ChatWorkspaceCrewRunStatus,
  ConversationBranch,
  ConversationBranchState,
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
  StickyDockItem,
  StoredChatSession,
} from '../../runtime/models/chatTypes'

import {
  createFreshSession,
  createRuntimeState,
  createWorkspaceContext,
} from './chatSessionFactories'
import {
  deriveSessionTitle,
  rewindSessionBeforeMessage,
  type RewindSessionBeforeMessageResult,
} from './chatSessionMessageState'
import { sanitizeSessionModelPayloads } from './chatSessionWorkspacePayloads'
import {
  createCheckpointTimeline,
  reconcileCheckpointTimelineWithHead,
} from './conversationCheckpoints.pure'
import { createMainBranch } from './sessionBranches.pure'

// ─── 分页常量 ─────────────────────────────────────────────────────────────────

function getMessageFullLoadThreshold(): number {
  return 80
}

function getMessageInitialWindow(): number {
  return 60
}

function getMessageLoadChunk(): number {
  return 40
}

/** 消息数 <= 此阈值时全量加载，超出则分页 */
export const MESSAGE_FULL_LOAD_THRESHOLD = getMessageFullLoadThreshold()
/** 大会话初始装载的末尾消息数 */
export const MESSAGE_INITIAL_WINDOW = getMessageInitialWindow()
/** 每次向上翻页加载的消息数（实际对齐到轮次边界） */
export const MESSAGE_LOAD_CHUNK = getMessageLoadChunk()

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

/** 启动时同步返回空初始状态；真正的数据由 loadAllSessionsFromDisk 异步填充。 */
export function createInitialState(
  _defaultRunStrategy = DefaultSystemConfig.thinkingDepth
): ChatState {
  const initialSession = createFreshSession()
  return { sessions: [initialSession], activeSessionId: initialSession.id }
}

function normalizeStoredChatProvider(value: unknown): Nullable<ChatProviderId> {
  return isString(value) && !value.isBlank ? (value as ChatProviderId) : null
}

type LegacyRuntimeSource = {
  workspaceAutoApprovalNotice?: LooseOptional<WorkspaceAutoApprovalNotice>
  stickyDockItems?: unknown
}

function sanitizeStickyDockItems(raw: unknown): StickyDockItem[] {
  if (!isArray(raw)) return []

  const next: StickyDockItem[] = []
  for (const item of raw) {
    if (!item || !isObject(item)) {
      continue
    }
    const rec = item as Record<string, unknown>
    if (rec.kind === 'workspace-auto-approval' && isString(rec.id) && rec.notice) {
      const notice = rec.notice as WorkspaceAutoApprovalNotice
      if (isString(notice.id) && isString(notice.path)) {
        next.push({
          kind: 'workspace-auto-approval',
          id: rec.id,
          createdAt: isNumber(rec.createdAt) ? rec.createdAt : notice.approvedAt,
          notice,
        })
      }
      continue
    }
    if (rec.kind === 'plan-update' && isString(rec.id) && isString(rec.summary)) {
      next.push({
        kind: 'plan-update',
        id: rec.id,
        createdAt: isNumber(rec.createdAt) ? rec.createdAt : Date.now(),
        summary: rec.summary,
      })
      continue
    }
    if (rec.kind === 'user-action-card' && isString(rec.id) && rec.card) {
      const card = rec.card as UserActionCard
      if (isString(card.id) && isString(card.title)) {
        next.push({
          kind: 'user-action-card',
          id: rec.id,
          createdAt: isNumber(rec.createdAt) ? rec.createdAt : (card.createdAt ?? Date.now()),
          card,
        })
      }
    }
  }
  return next
}

function mergeStickyDockFromLegacySource(raw: LegacyRuntimeSource): StickyDockItem[] {
  let items = sanitizeStickyDockItems(raw.stickyDockItems)
  const legacy = raw.workspaceAutoApprovalNotice
  if (
    legacy &&
    isString(legacy.id) &&
    !items.some((entry) => entry.kind === 'workspace-auto-approval')
  ) {
    items = [
      ...items,
      {
        kind: 'workspace-auto-approval',
        id: `workspace-auto-approval:${legacy.id}`,
        createdAt: legacy.approvedAt,
        notice: legacy,
      },
    ]
  }
  return items
}

type RestoredRuntimeContextUsageEstimate = NonNullable<
  ChatSession['runtime']['lastContextUsageEstimate']
>
type RestoredRuntimeContextUsageEstimateSource = RestoredRuntimeContextUsageEstimate['source']
type RestoredRuntimeContextUsagePressureKind = RestoredRuntimeContextUsageEstimate['pressureKind']
type RestoredRuntimeContextAttentionTraceEntry = NonNullable<
  RestoredRuntimeContextUsageEstimate['attentionTrace']
>[number]

const RuntimeContextUsageEstimateSources = new Set<RestoredRuntimeContextUsageEstimateSource>([
  'provider-request-compiler',
  'context-view-compaction',
])
const RuntimeContextUsagePressureKinds = new Set<RestoredRuntimeContextUsagePressureKind>([
  'none',
  'tokens',
  'payload',
  'tool-schema',
  'mixed',
])
const RuntimeContextAttentionTraceActions = new Set<
  RestoredRuntimeContextAttentionTraceEntry['action']
>(['inline', 'summarize', 'handle', 'drop', 'skip', 'estimate', 'retain'])

function isRuntimeContextUsageEstimateSource(
  value: unknown
): value is RestoredRuntimeContextUsageEstimateSource {
  return (
    isString(value) &&
    RuntimeContextUsageEstimateSources.has(value as RestoredRuntimeContextUsageEstimateSource)
  )
}

function isRuntimeContextUsagePressureKind(
  value: unknown
): value is RestoredRuntimeContextUsagePressureKind {
  return (
    isString(value) &&
    RuntimeContextUsagePressureKinds.has(value as RestoredRuntimeContextUsagePressureKind)
  )
}

function normalizeRuntimeContextUsageLedgerEntry(
  value: unknown
): Nullable<RestoredRuntimeContextUsageEstimate['ledger'][number]> {
  if (!value || !isObject(value)) return null

  const record = value as Record<string, unknown>
  if (
    !isString(record.id) ||
    !isString(record.zone) ||
    !isFiniteNumber(record.chars) ||
    !isFiniteNumber(record.estimatedTokens) ||
    !isString(record.action) ||
    !isString(record.reason)
  ) return null

  return {
    id: record.id,
    zone: record.zone,
    chars: record.chars,
    estimatedTokens: record.estimatedTokens,
    action: record.action,
    reason: record.reason,
    toolCallId: optionalWhen(isString, record.toolCallId),
    toolName: optionalWhen(isString, record.toolName),
    hash: optionalWhen(isString, record.hash),
    ref: optionalWhen(isString, record.ref),
    zoneReservedTokens: optionalWhen(isFiniteNumber, record.zoneReservedTokens),
    zoneLimitTokens: optionalWhen(isFiniteNumber, record.zoneLimitTokens),
    zoneEffectiveLimitTokens: optionalWhen(isFiniteNumber, record.zoneEffectiveLimitTokens),
    zoneUsedTokens: optionalWhen(isFiniteNumber, record.zoneUsedTokens),
    zoneOverBudgetTokens: optionalWhen(isFiniteNumber, record.zoneOverBudgetTokens),
  }
}

function normalizeRuntimeContextAttentionTraceEntry(
  value: unknown
): Nullable<RestoredRuntimeContextAttentionTraceEntry> {
  if (!value || !isObject(value)) return null

  const record = value as Record<string, unknown>
  if (
    !isString(record.stage) ||
    !isString(record.action) ||
    !RuntimeContextAttentionTraceActions.has(
      record.action as RestoredRuntimeContextAttentionTraceEntry['action']
    ) ||
    !isString(record.target) ||
    !isString(record.reason)
  ) return null

  return {
    stage: record.stage,
    action: record.action as RestoredRuntimeContextAttentionTraceEntry['action'],
    target: record.target,
    reason: record.reason,
    score: optionalWhen(isFiniteNumber, record.score),
    metadata: isObject(record.metadata)
      ? (record.metadata as Record<string, unknown>)
      : undefined,
  }
}

function normalizeRuntimeContextUsageEstimate(
  value: unknown
): ChatSession['runtime']['lastContextUsageEstimate'] {
  if (!value || !isObject(value)) return null

  const record = value as Record<string, unknown>
  if (
    (!isNull(record.turn) && !isFiniteNumber(record.turn)) ||
    !isString(record.model) ||
    !isFiniteNumber(record.estimatedTokens) ||
    !isFiniteNumber(record.estimatedChars) ||
    !isFiniteNumber(record.contextWindow) ||
    !isFiniteNumber(record.usableContextWindow) ||
    !isFiniteNumber(record.reservedOutputTokens) ||
    !isFiniteNumber(record.tokenPercent) ||
    !isFiniteNumber(record.payloadPercent) ||
    !isFiniteNumber(record.percent) ||
    !isRuntimeContextUsageEstimateSource(record.source) ||
    !isRuntimeContextUsagePressureKind(record.pressureKind) ||
    !isArray(record.ledger) ||
    !isFiniteNumber(record.timestamp)
  ) return null

  const {
    turn,
    model,
    estimatedTokens,
    estimatedChars,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    tokenPercent,
    payloadPercent,
    percent,
    source,
    pressureKind,
    ledger,
    attentionTrace,
    timestamp,
  } = record as {
    turn: Nullable<number>
    model: string
    estimatedTokens: number
    estimatedChars: number
    contextWindow: number
    usableContextWindow: number
    reservedOutputTokens: number
    tokenPercent: number
    payloadPercent: number
    percent: number
    source: RestoredRuntimeContextUsageEstimateSource
    pressureKind: RestoredRuntimeContextUsagePressureKind
    ledger: unknown[]
    attentionTrace?: unknown[]
    timestamp: number
  }

  return {
    turn,
    model,
    estimatedTokens,
    estimatedChars,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    tokenPercent,
    payloadPercent,
    percent,
    source,
    pressureKind,
    ledger: ledger.map(normalizeRuntimeContextUsageLedgerEntry).filter(isPresent),
    attentionTrace: isArray(attentionTrace)
      ? attentionTrace.map(normalizeRuntimeContextAttentionTraceEntry).filter(isPresent)
      : undefined,
    timestamp,
  }
}

type RestoredPendingInteractionFields = Pick<
  ChatSession['runtime'],
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
  | 'awaitingConfirmationUserActionCards'
  | 'awaitingInputExecutionId'
  | 'awaitingInputQuestion'
>

function resolveRestoredPendingInteraction(
  rawRuntime: Partial<ChatSession['runtime']>
): RestoredPendingInteractionFields & {
  restoreStatus: Nullable<
    Extract<ChatSession['runtime']['status'], 'awaiting-confirmation' | 'awaiting-input'>
  >
} {
  const cleared: RestoredPendingInteractionFields = {
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingConfirmationUserActionCards: [],
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
  }

  if (
    rawRuntime.status === 'awaiting-confirmation' &&
    isNonBlankString(rawRuntime.awaitingConfirmationExecutionId)
  ) return {
      restoreStatus: 'awaiting-confirmation',
      awaitingConfirmationExecutionId: rawRuntime.awaitingConfirmationExecutionId,
      awaitingConfirmationMessage: toNullable(rawRuntime.awaitingConfirmationMessage),
      awaitingConfirmationUserActionCards: isArray(rawRuntime.awaitingConfirmationUserActionCards)
        ? rawRuntime.awaitingConfirmationUserActionCards
        : [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    }

  if (
    rawRuntime.status === 'awaiting-input' &&
    isNonBlankString(rawRuntime.awaitingInputExecutionId) &&
    isNonBlankString(rawRuntime.awaitingInputQuestion)
  ) return {
      restoreStatus: 'awaiting-input',
      ...cleared,
      awaitingInputExecutionId: rawRuntime.awaitingInputExecutionId,
      awaitingInputQuestion: rawRuntime.awaitingInputQuestion,
    }

  return {
    restoreStatus: null,
    ...cleared,
  }
}

function normalizeRestoredRuntime(
  session: Pick<StoredChatSession, 'isStreaming' | 'runtime'>
): ChatSession['runtime'] {
  const rawRuntime = (session.runtime ?? createRuntimeState()) as LegacyRuntimeSource &
    Partial<ChatSession['runtime']>
  const defaultRuntime = createRuntimeState()
  const { workspaceAutoApprovalNotice: _legacy, ...runtimeSpread } =
    rawRuntime as LegacyRuntimeSource & Record<string, unknown>
  const stickyDockItems = mergeStickyDockFromLegacySource(rawRuntime)
  const restoredPendingInteraction = resolveRestoredPendingInteraction(rawRuntime)
  const isRunningEphemeral = rawRuntime.status === 'running' || session.isStreaming

  return {
    ...defaultRuntime,
    ...(runtimeSpread as Partial<ChatSession['runtime']>),
    stickyDockItems,
    contextCompaction: {
      ...defaultRuntime.contextCompaction,
      ...rawRuntime.contextCompaction,
      status:
        rawRuntime.contextCompaction?.status === 'pending-after-run' ||
        rawRuntime.contextCompaction?.status === 'compacting' ||
        rawRuntime.contextCompaction?.status === 'auto-armed'
          ? 'idle'
          : (rawRuntime.contextCompaction?.status ?? defaultRuntime.contextCompaction.status),
    },
    usageTelemetry: isArray(rawRuntime.usageTelemetry) ? rawRuntime.usageTelemetry : [],
    evidenceLedger: isArray(rawRuntime.evidenceLedger) ? rawRuntime.evidenceLedger : [],
    lastContextUsageEstimate: normalizeRuntimeContextUsageEstimate(
      rawRuntime.lastContextUsageEstimate
    ),
    status: restoredPendingInteraction.restoreStatus
      ? restoredPendingInteraction.restoreStatus
      : isRunningEphemeral
        ? 'idle'
        : (rawRuntime.status ?? defaultRuntime.status),
    teamPhase: restoredPendingInteraction.restoreStatus
      ? 'waiting-confirmation'
      : isRunningEphemeral
        ? null
        : (rawRuntime.teamPhase ?? defaultRuntime.teamPhase),
    activeTurn: null,
    isContextCompacting: false,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
    awaitingConfirmationExecutionId: restoredPendingInteraction.awaitingConfirmationExecutionId,
    awaitingConfirmationMessage: restoredPendingInteraction.awaitingConfirmationMessage,
    awaitingConfirmationUserActionCards:
      restoredPendingInteraction.awaitingConfirmationUserActionCards,
    awaitingInputExecutionId: restoredPendingInteraction.awaitingInputExecutionId,
    awaitingInputQuestion: restoredPendingInteraction.awaitingInputQuestion,
  }
}

function normalizeRestoredContextView(
  contextView: StoredChatSession['contextView']
): ChatSession['contextView'] {
  if (!contextView) return null

  const pipeline = contextView.pipeline ?? {
    profile: contextView.trigger === 'manual' ? 'manual-aggressive' : 'auto-conservative',
    stages: [],
    budgetLanes: [],
    notes: ['Restored legacy compacted view without pipeline metadata.'],
  }
  const sourceGraph = contextView.sourceGraph ?? {
    sessionId: contextView.sessionId,
    capturedAt: contextView.createdAt,
    sources: [
      {
        kind: 'visible-transcript' as const,
        count: contextView.sourceMessageCount,
        label: 'Visible chat transcript',
      },
    ],
  }
  const usageSource = contextView.usageSource ?? 'local-estimate'
  return {
    ...contextView,
    parentViewId: toNullable(contextView.parentViewId),
    sourceGraph,
    evidenceLedger: contextView.evidenceLedger ?? [],
    retrievalHandles: contextView.retrievalHandles ?? [],
    debugTrace: contextView.debugTrace ?? [],
    generatedTitle:
      isString(contextView.generatedTitle) && !contextView.generatedTitle.isBlank
        ? contextView.generatedTitle
        : null,
    pipeline,
    protectedEvidenceIds: contextView.protectedEvidenceIds ?? [],
    droppedRanges: contextView.droppedRanges ?? [],
    tokenStats: contextView.tokenStats ?? {
      before: contextView.estimatedBefore,
      after: contextView.estimatedAfter,
      source: usageSource,
      confidence: usageSource === 'local-estimate' ? 'low' : 'high',
    },
    rollbackMeta: contextView.rollbackMeta ?? {
      parentViewId: toNullable(contextView.parentViewId),
      sourceMessageCount: contextView.sourceMessageCount,
      sourceLastMessageId: contextView.sourceLastMessageId,
      sourceLastMessageTimestamp: contextView.sourceLastMessageTimestamp,
      canRollback: !!contextView.parentViewId,
      invalidationReasons: [],
    },
  }
}

function createEmptyContextViewStore(): ChatSession['contextViewStore'] {
  return {
    activeViewId: null,
    views: [],
    maxViews: 8,
  }
}

function normalizeRestoredContextViewStore(
  stored: StoredChatSession,
  activeView: ChatSession['contextView']
): ChatSession['contextViewStore'] {
  const store = stored.contextViewStore ?? createEmptyContextViewStore()
  const normalizedViews = (isArray(store.views) ? store.views : [])
    .map((view) => normalizeRestoredContextView(view))
    .filter((view): view is NonNullable<ChatSession['contextView']> => !!view)
  const views =
    activeView && !normalizedViews.some((view) => view.id === activeView.id)
      ? [...normalizedViews, activeView]
      : normalizedViews
  const maxViews = Number.isInteger(store.maxViews) && store.maxViews > 0 ? store.maxViews : 8

  return {
    activeViewId: activeView?.id || store.activeViewId || null,
    views: views.slice(-maxViews),
    maxViews,
  }
}

const StoredWorkerThreadOutputMaxChars = 8000

function normalizeStoredWorkerThreadOutput(value: unknown): Nullable<string> {
  if (!isString(value)) return null

  return value.length > StoredWorkerThreadOutputMaxChars
    ? `${value.slice(0, StoredWorkerThreadOutputMaxChars - 4).trimEnd()}\n...`
    : value
}

function normalizeStringArray(value: unknown): string[] {
  return isArray(value) ? value.filter((item): item is string => isString(item)) : []
}

function normalizeProjectRef(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function normalizeStoredWorkerThreadDag(value: unknown): ChatWorkerThread['dag'] {
  if (!value || !isObject(value)) return null

  const candidate = value as Partial<NonNullable<ChatWorkerThread['dag']>>
  if (!isString(candidate.nodeId)) return null

  const dependencySummaries = isArray(candidate.dependencySummaries)
    ? candidate.dependencySummaries
        .map((entry) => {
          if (!entry || !isObject(entry)) return null
          const item = entry as Record<string, unknown>
          return isString(item.nodeId) && isString(item.summary)
            ? { nodeId: item.nodeId, summary: item.summary }
            : null
        })
        .filter((entry): entry is { nodeId: string; summary: string } => !!entry)
    : []

  return {
    nodeId: candidate.nodeId,
    inputs: normalizeStringArray(candidate.inputs),
    expectedOutputs: normalizeStringArray(candidate.expectedOutputs),
    dependencies: normalizeStringArray(candidate.dependencies),
    artifactSchema: isString(candidate.artifactSchema)
      ? candidate.artifactSchema
      : 'structured-task-result@v1',
    summaryPrompt: isString(candidate.summaryPrompt) ? candidate.summaryPrompt : '',
    dependencySummaries,
    latestSummary: isString(candidate.latestSummary) ? candidate.latestSummary : null,
  }
}

function normalizeStoredWorkerThreadMessages(value: unknown): ChatMessage[] {
  if (!isArray(value)) return []

  return value.filter((message): message is ChatMessage => {
    if (!message || !isObject(message)) return false
    const candidate = message as Partial<ChatMessage>
    return (
      isString(candidate.id) &&
      (candidate.role === 'user' || candidate.role === 'assistant') &&
      isArray(candidate.blocks) &&
      isNumber(candidate.timestamp)
    )
  })
}

function normalizeStoredWorkerThreads(value: unknown): ChatWorkerThread[] {
  if (!isArray(value)) return []

  return value
    .filter((thread): thread is Partial<ChatWorkerThread> & { threadId: string; title: string } => {
      if (!thread || !isObject(thread)) return false
      const candidate = thread as Partial<ChatWorkerThread>
      return isString(candidate.threadId) && isString(candidate.title)
    })
    .map((thread) => ({
      threadId: thread.threadId,
      activationId: isNonBlankString(thread.activationId)
        ? thread.activationId
        : thread.threadId,
      taskId: isString(thread.taskId) ? thread.taskId : null,
      nodeId: isString(thread.nodeId) ? thread.nodeId : null,
      title: thread.title,
      agentName: isString(thread.agentName) ? thread.agentName : null,
      roleId: toNullable(thread.roleId),
      phase: thread.phase || null,
      status: thread.status || null,
      workspaceTarget: thread.workspaceTarget || null,
      dag: normalizeStoredWorkerThreadDag(thread.dag),
      subagentType: isString(thread.subagentType) ? thread.subagentType : null,
      mode: thread.mode === 'sync' || thread.mode === 'async' ? thread.mode : null,
      model: isString(thread.model) ? thread.model : null,
      startedAt: isNumber(thread.startedAt) ? thread.startedAt : 0,
      updatedAt: isNumber(thread.updatedAt) ? thread.updatedAt : 0,
      input: isString(thread.input) ? thread.input : null,
      output: normalizeStoredWorkerThreadOutput(thread.output),
      summary: isString(thread.summary) ? thread.summary : null,
      error: isString(thread.error) ? thread.error : null,
      messages: normalizeStoredWorkerThreadMessages(thread.messages),
    }))
}

function normalizeWorkspaceContextSpace(value: unknown, fallback: WorkspaceSpaceKind): WorkspaceSpaceKind {
  if (
    value === WorkspaceSpaceKind.Project ||
    value === WorkspaceSpaceKind.Browser ||
    value === WorkspaceSpaceKind.System
  ) return value
  return fallback
}

function createWorkspaceContextFromSessionProjection(
  session: ChatSession,
  contextId: string
): ChatWorkspaceContext {
  return {
    ...createWorkspaceContext({
      id: contextId,
      title: session.title || undefined,
      space: session.space,
      rootPath: session.projectRef,
      goalMode: session.goalMode,
      selectedProvider: session.selectedProvider,
      selectedModel: session.selectedModel,
      workspaceVersion: session.workspaceVersion,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }),
    ...pickWorkspaceContextProjection(session),
    title: session.title || 'Workspace',
    space: session.space,
    rootPath: session.projectRef,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
}

function normalizeStoredWorkspaceContexts(
  session: ChatSession,
  stored: StoredChatSession
): {
  activeWorkspaceContextId: string
  workspaceContexts: ChatWorkspaceContext[]
} {
  const activeWorkspaceContextId = (stored as { activeWorkspaceContextId: string }).activeWorkspaceContextId

  const rawContexts = isArray((stored as { workspaceContexts?: unknown }).workspaceContexts)
    ? ((stored as { workspaceContexts: unknown[] }).workspaceContexts)
    : []
  const storedGoalMode = isTrue(stored.goalMode)
  const storedWorkspaceVersion = isFiniteNumber(stored.workspaceVersion)
    ? stored.workspaceVersion
    : 0
  const contextIdsWithDistinctWorkspaceVersion = new Set(
    rawContexts
      .filter(
        (context): context is Record<string, unknown> =>
          !!context &&
          isObject(context) &&
          isNonBlankString((context as Record<string, unknown>).id) &&
          Object.hasOwn(context as Record<string, unknown>, 'workspaceVersion') &&
          (isFiniteNumber((context as Record<string, unknown>).workspaceVersion)
            ? ((context as Record<string, unknown>).workspaceVersion as number)
            : 0) !== storedWorkspaceVersion
      )
      .map((context) => context.id as string)
  )
  const contextIdsWithDistinctGoalMode = new Set(
    rawContexts
      .filter(
        (context): context is Record<string, unknown> =>
          !!context &&
          isObject(context) &&
          isNonBlankString((context as Record<string, unknown>).id) &&
          Object.hasOwn(context as Record<string, unknown>, 'goalMode') &&
          isTrue((context as Record<string, unknown>).goalMode) !== storedGoalMode
      )
      .map((context) => context.id as string)
  )
  const storedSelectedProvider = normalizeStoredChatProvider(stored.selectedProvider)
  const storedSelectedModel = trimmedStringOrEmpty(stored.selectedModel)
  const contextIdsWithDistinctModelSelection = new Set(
    rawContexts
      .filter(
        (context): context is Record<string, unknown> =>
          !!context &&
          isObject(context) &&
          isNonBlankString((context as Record<string, unknown>).id) &&
          (Object.hasOwn(context as Record<string, unknown>, 'selectedProvider') ||
            Object.hasOwn(context as Record<string, unknown>, 'selectedModel')) &&
          (normalizeStoredChatProvider((context as Record<string, unknown>).selectedProvider) !==
            storedSelectedProvider ||
            trimmedStringOrEmpty((context as Record<string, unknown>).selectedModel) !==
              storedSelectedModel)
      )
      .map((context) => context.id as string)
  )
  const workspaceContexts = rawContexts
    .map((context) => normalizeStoredWorkspaceContext(context, session))
    .filter((context): context is ChatWorkspaceContext => !!context)

  const contexts = workspaceContexts.map((context) =>
    context.id === activeWorkspaceContextId &&
    !workspaceContextHasProjectionState(context) &&
    !contextIdsWithDistinctWorkspaceVersion.has(context.id) &&
    !contextIdsWithDistinctGoalMode.has(context.id) &&
    !contextIdsWithDistinctModelSelection.has(context.id)
      ? createWorkspaceContextFromSessionProjection(session, activeWorkspaceContextId)
      : context
  )

  return {
    activeWorkspaceContextId,
    workspaceContexts: contexts,
  }
}

function hasIsolatedStoredWorkspaceContextMetadata(stored: StoredChatSession): boolean {
  const activeWorkspaceContextId = (stored as { activeWorkspaceContextId?: unknown }).activeWorkspaceContextId
  if (!isNonBlankString(activeWorkspaceContextId)) return false

  const workspaceContexts = (stored as { workspaceContexts?: unknown }).workspaceContexts
  if (!isArray(workspaceContexts)) return false

  return workspaceContexts.some((context) => {
    if (!context || !isObject(context)) return false

    const contextId = (context as Record<string, unknown>).id
    return isNonBlankString(contextId) && contextId.trim() === activeWorkspaceContextId.trim()
  })
}

function workspaceContextHasProjectionState(context: ChatWorkspaceContext): boolean {
  return (
    !context.messages.isEmpty ||
    isPresent(context.selectedProvider) ||
    !context.selectedModel.trim().isBlank ||
    isPresent(context.messagePaging) ||
    !context.messageRunMarkers.isEmpty ||
    context.isStreaming ||
    context.runtime.status !== 'idle' ||
    context.runtime.completedTurns > 0 ||
    isPresent(context.runtime.lastRunStartedAt) ||
    isPresent(context.runtime.lastRunFinishedAt) ||
    isPresent(context.runtime.lastError) ||
    isPresent(context.contextView) ||
    !context.trace.isEmpty ||
    !context.turnContexts.isEmpty ||
    !context.debugNetworkTrace.isEmpty ||
    !context.debugIpcTrace.isEmpty ||
    isPresent(context.executionGraph) ||
    !context.workerThreads.isEmpty ||
    !context.crewAgentRuns.isEmpty ||
    !context.checkpoints.checkpoints.isEmpty ||
    isPresent(context.headSnapshot)
  )
}

function normalizeStoredWorkspaceContext(
  value: unknown,
  session: ChatSession
): Nullable<ChatWorkspaceContext> {
  if (!value || !isObject(value)) return null
  const record = value as Record<string, unknown>
  if (!isNonBlankString(record.id)) return null

  const contextView = normalizeRestoredContextView(record.contextView as StoredChatSession['contextView'])
  const headSnapshot = normalizeStoredHeadSnapshot(record.headSnapshot)
  const checkpoints = reconcileCheckpointTimelineWithHead(
    normalizeStoredCheckpoints(record.checkpoints),
    headSnapshot
  )
  const defaultContext = createWorkspaceContext({
    id: record.id,
    title: isString(record.title) ? record.title : session.title,
    space: normalizeWorkspaceContextSpace(record.space, session.space),
    rootPath: normalizeProjectRef(record.rootPath) ?? session.projectRef,
    goalMode: Object.hasOwn(record, 'goalMode') ? isTrue(record.goalMode) : session.goalMode,
    workspaceVersion:
      Object.hasOwn(record, 'workspaceVersion') && isFiniteNumber(record.workspaceVersion)
        ? record.workspaceVersion
        : session.workspaceVersion,
    selectedProvider: Object.hasOwn(record, 'selectedProvider')
      ? normalizeStoredChatProvider(record.selectedProvider)
      : session.selectedProvider,
    selectedModel: Object.hasOwn(record, 'selectedModel') && isString(record.selectedModel)
      ? record.selectedModel.trim()
      : session.selectedModel,
    createdAt: isNumber(record.createdAt) ? record.createdAt : session.createdAt,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : session.updatedAt,
  })

  return {
    ...defaultContext,
    messages: isArray(record.messages) ? (record.messages as ChatMessage[]) : [],
    messageRunMarkers: isArray(record.messageRunMarkers)
      ? (record.messageRunMarkers as ChatSession['messageRunMarkers'])
      : [],
    isStreaming: false,
    runtime: normalizeRestoredRuntime({
      isStreaming: isTrue(record.isStreaming),
      runtime: isObject(record.runtime) ? (record.runtime as ChatSession['runtime']) : undefined,
    } as StoredChatSession),
    contextView,
    contextViewStore: normalizeRestoredContextViewStore(
      record as StoredChatSession,
      contextView
    ),
    trace: isArray(record.trace) ? (record.trace as ChatSession['trace']) : [],
    turnContexts: isArray(record.turnContexts)
      ? (record.turnContexts as ChatSession['turnContexts'])
      : [],
    debugNetworkTrace: isArray(record.debugNetworkTrace)
      ? (record.debugNetworkTrace as ChatSession['debugNetworkTrace'])
      : [],
    debugIpcTrace: isArray(record.debugIpcTrace)
      ? (record.debugIpcTrace as ChatSession['debugIpcTrace'])
      : [],
    executionGraph: null,
    workerThreads: normalizeStoredWorkerThreads(record.workerThreads),
    crewAgentRuns: normalizeStoredCrewAgentRuns(record.crewAgentRuns),
    checkpoints,
    headSnapshot,
    ...normalizeStoredBranches(
      record.branches,
      isString(record.activeBranchId) ? record.activeBranchId : defaultContext.activeBranchId,
      isNumber(record.createdAt) ? record.createdAt : session.createdAt
    ),
    workspaceSourceRoot: isNonBlankString(record.workspaceSourceRoot)
      ? record.workspaceSourceRoot
      : null,
    messagePaging: normalizeStoredMessagePaging(record.messagePaging),
  }
}

function applyWorkspaceContextProjection(
  session: ChatSession,
  context: ChatWorkspaceContext
): ChatSession {
  return {
    ...session,
    goalMode: context.space === WorkspaceSpaceKind.System ? false : context.goalMode,
    space: context.space,
    pureChatMode: context.space === WorkspaceSpaceKind.System,
    selectedProvider: context.selectedProvider,
    selectedModel: context.selectedModel,
    workspaceVersion: context.workspaceVersion,
    projectRef: context.rootPath,
    messages: context.messages,
    messageRunMarkers: context.messageRunMarkers,
    isStreaming: context.isStreaming,
    runtime: context.runtime,
    contextView: context.contextView,
    contextViewStore: context.contextViewStore,
    trace: context.trace,
    turnContexts: context.turnContexts,
    debugNetworkTrace: context.debugNetworkTrace,
    debugIpcTrace: context.debugIpcTrace,
    executionGraph: context.executionGraph,
    workerThreads: context.workerThreads,
    crewAgentRuns: context.crewAgentRuns,
    checkpoints: context.checkpoints,
    headSnapshot: context.headSnapshot,
    branches: context.branches,
    activeBranchId: context.activeBranchId,
    workspaceSourceRoot: context.workspaceSourceRoot,
    messagePaging: context.messagePaging,
  }
}

const WorkspaceCrewRunStatuses = new Set<ChatWorkspaceCrewRunStatus>([
  'idle',
  'running',
  'blocked',
  'awaiting-input',
  'suspended',
  'interrupted',
  'completed',
  'failed',
])

const WorkspaceCrewActiveRunStatuses = new Set<ChatWorkspaceCrewRunStatus>([
  'running',
  'blocked',
  'awaiting-input',
])

const WorkspaceCrewEnvelopeStatuses = new Set<ChatWorkspaceCrewEnvelopeStatus>([
  'accepted',
  'running',
  'completed',
  'failed',
  'timeout',
  'rejected',
  'cancelled',
])

const WorkspaceCrewActiveEnvelopeStatuses = new Set<ChatWorkspaceCrewEnvelopeStatus>([
  'accepted',
  'running',
])

function normalizeWorkspaceCrewRunStatus(value: unknown): Nullable<ChatWorkspaceCrewRunStatus> {
  if (!isString(value)) return null
  const status = value as ChatWorkspaceCrewRunStatus
  if (!WorkspaceCrewRunStatuses.has(status)) return null
  return WorkspaceCrewActiveRunStatuses.has(status) ? 'interrupted' : status
}

function normalizeWorkspaceCrewEnvelopeStatus(
  value: unknown
): Nullable<ChatWorkspaceCrewEnvelopeStatus> {
  if (!isPresent(value)) return null
  if (!isString(value)) return null
  const status = value as ChatWorkspaceCrewEnvelopeStatus
  if (!WorkspaceCrewEnvelopeStatuses.has(status)) return null
  return WorkspaceCrewActiveEnvelopeStatuses.has(status) ? 'cancelled' : status
}

function normalizeWorkspaceCrewSpaceKind(value: unknown): Nullable<WorkspaceSpaceKind> {
  if (
    value === WorkspaceSpaceKind.Project ||
    value === WorkspaceSpaceKind.Browser ||
    value === WorkspaceSpaceKind.System
  ) return value
  return null
}

function normalizeWorkspaceCrewArtifactRefs(value: unknown): ChatWorkspaceCrewAgentRunRecord['artifactRefs'] {
  if (!isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || !isObject(entry)) return []
    const record = entry as Record<string, unknown>
    if (
      !isString(record.artifactId) ||
      !isString(record.kind) ||
      !isString(record.label) ||
      !isString(record.ref)
    ) return []
    return [{
      artifactId: record.artifactId,
      kind: record.kind,
      label: record.label,
      ref: record.ref,
    }]
  })
}

type StoredCrewRunInput = Record<string, unknown>
type StoredCrewRunIdentity = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  | 'runId'
  | 'parentCrewSessionId'
  | 'instanceId'
  | 'laneSourceSessionId'
  | 'runKind'
  | 'spaceKind'
  | 'workspaceRoot'
  | 'title'
>
type StoredCrewRunLifecycle = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  'runStatus' | 'lastEnvelopeStatus' | 'createdAt' | 'updatedAt'
>
type StoredCrewRunRefs = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  'transcriptRef' | 'debugRef' | 'artifactRefs'
>

function normalizeStoredCrewRunIdentity(record: StoredCrewRunInput): Nullable<StoredCrewRunIdentity> {
  const spaceKind = normalizeWorkspaceCrewSpaceKind(record.spaceKind)
  if (
    !isString(record.runId) ||
    !isString(record.parentCrewSessionId) ||
    !isString(record.instanceId) ||
    !isString(record.laneSourceSessionId) ||
    (record.runKind !== 'principal' && record.runKind !== 'background') ||
    !spaceKind ||
    !isString(record.title)
  ) return null

  return {
    runId: record.runId,
    parentCrewSessionId: record.parentCrewSessionId,
    instanceId: record.instanceId,
    laneSourceSessionId: record.laneSourceSessionId,
    runKind: record.runKind,
    spaceKind,
    workspaceRoot: isNonBlankString(record.workspaceRoot) ? record.workspaceRoot : null,
    title: record.title,
  }
}

function normalizeStoredCrewRunLifecycle(record: StoredCrewRunInput): Nullable<StoredCrewRunLifecycle> {
  const runStatus = normalizeWorkspaceCrewRunStatus(record.runStatus)
  if (
    !runStatus ||
    !isNumber(record.createdAt) ||
    !isNumber(record.updatedAt)
  ) return null

  return {
    runStatus,
    lastEnvelopeStatus: normalizeWorkspaceCrewEnvelopeStatus(record.lastEnvelopeStatus),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function normalizeStoredCrewRunRefs(record: StoredCrewRunInput): Nullable<StoredCrewRunRefs> {
  if (
    !isString(record.transcriptRef) ||
    !isString(record.debugRef)
  ) return null

  return {
    transcriptRef: record.transcriptRef,
    debugRef: record.debugRef,
    artifactRefs: normalizeWorkspaceCrewArtifactRefs(record.artifactRefs),
  }
}

function normalizeStoredCrewAgentRuns(value: unknown): ChatWorkspaceCrewAgentRunRecord[] {
  if (!isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || !isObject(entry)) return []
    const record = entry as Record<string, unknown>
    const identity = normalizeStoredCrewRunIdentity(record)
    const lifecycle = normalizeStoredCrewRunLifecycle(record)
    const refs = normalizeStoredCrewRunRefs(record)
    if (!identity || !lifecycle || !refs) return []

    return [{
      ...identity,
      ...lifecycle,
      ...refs,
    }]
  })
}

/**
 * 归一化多根工作区快照。旧版单根 `workspaceRef`（`{kind:'git'|'unsupported'}`）无 root 路径，
 * 无法可靠还原，统一兜底为空快照（仅对话）。新版 `workspaceSnapshot.roots[{root,commitId}]` 校验后保留。
 */
function normalizeStoredWorkspaceSnapshot(value: unknown): WorkspaceCheckpointSnapshot {
  if (!isObject(value)) return { roots: [] }
  const rawRoots = (value as { roots?: unknown }).roots
  if (!isArray(rawRoots)) return { roots: [] }
  const roots = rawRoots
    .map((entry): Nullable<WorkspaceCheckpointSnapshot['roots'][number]> => {
      if (!isObject(entry)) return null
      const root = (entry as { root?: unknown }).root
      const commitId = (entry as { commitId?: unknown }).commitId
      if (isNonBlankString(root) && isNonBlankString(commitId)) return { root, commitId }
      return null
    })
    .filter((entry): entry is WorkspaceCheckpointSnapshot['roots'][number] => isPresent(entry))
  return { roots }
}

function normalizeStoredCheckpoint(value: unknown): Nullable<ConversationCheckpoint> {
  if (!isObject(value)) return null
  const candidate = value as Partial<ConversationCheckpoint>
  if (!isString(candidate.id) || candidate.id.isBlank) return null
  const snapshot = normalizeStoredWorkspaceSnapshot(candidate.workspaceSnapshot)
  return {
    id: candidate.id,
    label: isString(candidate.label) ? candidate.label : '',
    createdAt: isNumber(candidate.createdAt) ? candidate.createdAt : 0,
    messageCount: isNumber(candidate.messageCount) ? Math.max(0, candidate.messageCount) : 0,
    cutoffTimestamp: isNumber(candidate.cutoffTimestamp) ? candidate.cutoffTimestamp : 0,
    workspaceSnapshot: snapshot,
    workspaceSupported: !snapshot.roots.isEmpty,
  }
}

function normalizeStoredHeadSnapshot(value: unknown): ChatSession['headSnapshot'] {
  if (!isObject(value)) return null
  const candidate = value as Partial<NonNullable<ChatSession['headSnapshot']>>
  if (!isArray(candidate.messages)) return null
  return {
    messages: candidate.messages,
    messagePaging: normalizeStoredMessagePaging(candidate.messagePaging),
    messageRunMarkers: isArray(candidate.messageRunMarkers) ? candidate.messageRunMarkers : [],
    trace: isArray(candidate.trace) ? candidate.trace : [],
    turnContexts: isArray(candidate.turnContexts) ? candidate.turnContexts : [],
    workspaceSnapshot: normalizeStoredWorkspaceSnapshot(candidate.workspaceSnapshot),
    workspaceCheckpointId: isString(candidate.workspaceCheckpointId)
      ? candidate.workspaceCheckpointId
      : null,
  }
}

function normalizeStoredMessageArray(value: unknown): ChatMessage[] {
  return isArray(value) ? (value as ChatMessage[]) : []
}

function normalizeStoredMessagePaging(value: unknown): Nullable<ChatMessagePaging> {
  if (!isObject(value)) return null
  const candidate = value as Partial<ChatMessagePaging>
  if (!isNumber(candidate.loadedFromIndex) || !isNumber(candidate.totalCount)) return null

  const loadedFromIndex = Math.max(0, Math.floor(candidate.loadedFromIndex))
  const totalCount = Math.max(0, Math.floor(candidate.totalCount))
  return loadedFromIndex > 0 && totalCount >= loadedFromIndex
    ? { loadedFromIndex, totalCount }
    : null
}

function normalizeStoredBranchState(value: unknown): Nullable<ConversationBranchState> {
  if (!isObject(value)) return null
  const candidate = value as Partial<ConversationBranchState>
  return {
    messages: normalizeStoredMessageArray(candidate.messages),
    messagePaging: normalizeStoredMessagePaging(candidate.messagePaging),
    messageRunMarkers: isArray(candidate.messageRunMarkers)
      ? (candidate.messageRunMarkers as ConversationBranchState['messageRunMarkers'])
      : [],
    trace: isArray(candidate.trace) ? (candidate.trace as ConversationBranchState['trace']) : [],
    turnContexts: isArray(candidate.turnContexts)
      ? (candidate.turnContexts as ConversationBranchState['turnContexts'])
      : [],
    checkpoints: normalizeStoredCheckpoints(candidate.checkpoints),
    headSnapshot: normalizeStoredHeadSnapshot(candidate.headSnapshot),
    workspaceSnapshot: normalizeStoredWorkspaceSnapshot(candidate.workspaceSnapshot),
    workspaceCheckpointId: isString(candidate.workspaceCheckpointId)
      ? candidate.workspaceCheckpointId
      : null,
  }
}

function normalizeStoredBranch(value: unknown): Nullable<ConversationBranch> {
  if (!isObject(value)) return null
  const candidate = value as Partial<ConversationBranch>
  if (!isString(candidate.id) || candidate.id.isBlank) return null
  return {
    id: candidate.id,
    name: isString(candidate.name) ? candidate.name : '',
    parentBranchId: isString(candidate.parentBranchId) ? candidate.parentBranchId : null,
    forkedFromCheckpointId: isString(candidate.forkedFromCheckpointId)
      ? candidate.forkedFromCheckpointId
      : null,
    createdAt: isNumber(candidate.createdAt) ? candidate.createdAt : 0,
    updatedAt: isNumber(candidate.updatedAt) ? candidate.updatedAt : 0,
    // @deprecated 原地多根方案不再使用 worktree；旧数据里的路径一律丢弃。
    worktreePath: null,
    state: normalizeStoredBranchState(candidate.state),
  }
}

function normalizeStoredBranches(
  branchesValue: unknown,
  activeValue: unknown,
  createdAt: number
): { branches: ConversationBranch[]; activeBranchId: string } {
  const branches = (isArray(branchesValue) ? branchesValue : [])
    .map((branch) => normalizeStoredBranch(branch))
    .filter((branch): branch is ConversationBranch => isPresent(branch))

  if (branches.isEmpty) {
    const main = createMainBranch(createdAt)
    return { branches: [main], activeBranchId: main.id }
  }

  const activeBranchId =
    isString(activeValue) && branches.some((branch) => branch.id === activeValue)
      ? activeValue
      : branches[0].id

  // 强约束：活动分支状态必为 null（其状态即 session 活动字段），其余分支必须携带状态。
  const reconciled = branches
    .map((branch) => (branch.id === activeBranchId ? { ...branch, state: null } : branch))
    .filter((branch) => branch.id === activeBranchId || isPresent(branch.state))

  return { branches: reconciled, activeBranchId }
}

function normalizeStoredCheckpoints(value: unknown): ConversationCheckpointTimeline {
  if (!isObject(value)) return createCheckpointTimeline()
  const stored = value as Partial<ConversationCheckpointTimeline>
  const checkpoints = (isArray(stored.checkpoints) ? stored.checkpoints : [])
    .map((checkpoint) => normalizeStoredCheckpoint(checkpoint))
    .filter((checkpoint): checkpoint is ConversationCheckpoint => isPresent(checkpoint))
  // 游标只在仍存在的检查点上有效，否则停回头部。
  const activeCheckpointId =
    isString(stored.activeCheckpointId) &&
    checkpoints.some((checkpoint) => checkpoint.id === stored.activeCheckpointId)
      ? stored.activeCheckpointId
      : null
  return { checkpoints, activeCheckpointId }
}

// ─── 工作区自动批准：从旧版消息块提升到 runtime，避免重复渲染与进入模型上下文 ───

function extractFirstWorkspaceAutoApprovalNotice(
  messages: ChatSession['messages']
): Nullable<WorkspaceAutoApprovalNotice> {
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'workspace-auto-approval') return block.notice
    }
  }
  return null
}

/**
 * 历史会话可能把 auto-approval 存在 assistant blocks 中；统一到 runtime 顶栏队列，并剥离消息。
 */
function liftWorkspaceAutoApprovalNoticeFromMessages(session: ChatSession): ChatSession {
  const lifted = extractFirstWorkspaceAutoApprovalNotice(session.messages)
  const nextMessages = session.messages.map((message) => ({
    ...message,
    blocks: message.blocks.filter((block) => block.type !== 'workspace-auto-approval'),
  }))

  const hasWorkspaceDock = session.runtime.stickyDockItems.some(
    (item) => item.kind === 'workspace-auto-approval'
  )

  if (hasWorkspaceDock) return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

  if (!lifted) return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

  const notice = lifted

  return {
    ...session,
    messages: nextMessages,
    runtime: {
      ...session.runtime,
      stickyDockItems: [
        ...session.runtime.stickyDockItems,
        {
          kind: 'workspace-auto-approval',
          id: `workspace-auto-approval:${notice.id}`,
          createdAt: notice.approvedAt,
          notice,
        },
      ],
    },
  }
}

// ─── 磁盘恢复 ─────────────────────────────────────────────────────────────────

export function restoreSessionFromDisk(stored: StoredChatSession): ChatSession {
  if (!hasIsolatedStoredWorkspaceContextMetadata(stored)) {
    throw new AppError('VALIDATION', 'Cannot restore chat session without isolated workspace context metadata')
  }

  const allMessages = stored.messages ?? []
  const totalCount = allMessages.length
  const storedMessagePaging = normalizeStoredMessagePaging(stored.messagePaging)
  const needsPaging = totalCount > getMessageFullLoadThreshold()

  let messages = allMessages
  let messagePaging: ChatSession['messagePaging'] = storedMessagePaging

  if (!storedMessagePaging && needsPaging) {
    const naiveStart = Math.max(0, totalCount - getMessageInitialWindow())
    let alignedStart = naiveStart
    for (let i = naiveStart; i < totalCount; i++) {
      if (allMessages[i].role === 'user') {
        alignedStart = i
        break
      }
    }
    messages = allMessages.slice(alignedStart)
    messagePaging = { loadedFromIndex: alignedStart, totalCount }
  }
  const contextView = normalizeRestoredContextView(stored.contextView)
  const headSnapshot = normalizeStoredHeadSnapshot(stored.headSnapshot)
  const checkpoints = reconcileCheckpointTimelineWithHead(
    normalizeStoredCheckpoints(stored.checkpoints),
    headSnapshot
  )
  const storedTitle = (stored.title ?? '').trim()
  const derivedTitle = deriveSessionTitle(messages)
  const hasStoredManualTitleFlag = Object.prototype.hasOwnProperty.call(
    stored,
    'titleManuallyEdited'
  )
  const titleManuallyEdited =
    isTrue(stored.titleManuallyEdited) ||
    (!hasStoredManualTitleFlag &&
      !storedTitle.isBlank &&
      !derivedTitle.isBlank &&
      storedTitle !== derivedTitle)
  const storedWithLegacyFields = stored as StoredChatSession & {
    thinkingDepth?: unknown
    toolSurfaceProfile?: unknown
    permissionApprovalMode?: unknown
    webSearchEnabled?: unknown
    autoMemoryEnabled?: unknown
    workspaceSandboxEnabled?: unknown
    runProfile?: unknown
  }
  const {
    thinkingDepth: _legacyThinkingDepth,
    toolSurfaceProfile: _legacyToolSurfaceProfile,
    permissionApprovalMode: _legacyPermissionApprovalMode,
    webSearchEnabled: _legacyWebSearchEnabled,
    autoMemoryEnabled: _legacyAutoMemoryEnabled,
    workspaceSandboxEnabled: _legacyWorkspaceSandboxEnabled,
    runProfile: _legacyRunProfile,
    ...storedSessionFields
  } = storedWithLegacyFields

  const restored = liftWorkspaceAutoApprovalNoticeFromMessages(
    sanitizeSessionModelPayloads({
      ...storedSessionFields,
      ...resolveStoredChatSessionFields({
        kind: stored.kind,
        goalMode: stored.goalMode,
        space: stored.space,
        pureChatMode: stored.pureChatMode,
      }),
      title: storedTitle || derivedTitle,
      titleManuallyEdited,
      selectedProvider: normalizeStoredChatProvider(stored.selectedProvider),
      selectedModel: (stored.selectedModel ?? '').trim(),
      turnContexts: stored.turnContexts ?? [],
      debugNetworkTrace: isArray(stored.debugNetworkTrace) ? stored.debugNetworkTrace : [],
      debugIpcTrace: isArray(stored.debugIpcTrace) ? stored.debugIpcTrace : [],
      executionGraph: null,
      workerThreads: normalizeStoredWorkerThreads(stored.workerThreads),
      crewAgentRuns: normalizeStoredCrewAgentRuns(stored.crewAgentRuns),
      projectRef: normalizeProjectRef(stored.projectRef) ?? normalizeProjectRef(stored.workspaceSourceRoot),
      checkpoints,
      headSnapshot,
      ...normalizeStoredBranches(
        stored.branches,
        stored.activeBranchId,
        isNumber(stored.createdAt) ? stored.createdAt : Date.now()
      ),
      workspaceSourceRoot: isNonBlankString(stored.workspaceSourceRoot)
        ? stored.workspaceSourceRoot
        : null,
      isStreaming: false,
      runtime: normalizeRestoredRuntime(stored),
      contextView,
      contextViewStore: normalizeRestoredContextViewStore(stored, contextView),
      messages,
      messagePaging,
      messageRunMarkers: stored.messageRunMarkers ?? [],
      trace: stored.trace ?? [],
      workspaceVersion: stored.workspaceVersion ?? 0,
    }) as ChatSession
  )
  const workspaceContextState = normalizeStoredWorkspaceContexts(restored, stored)
  const sessionWithWorkspaceContexts = {
    ...restored,
    activeWorkspaceContextId: workspaceContextState.activeWorkspaceContextId,
    workspaceContexts: workspaceContextState.workspaceContexts,
  }
  const activeWorkspaceContext =
    workspaceContextState.workspaceContexts.find(
      (context) => context.id === workspaceContextState.activeWorkspaceContextId
    ) ?? workspaceContextState.workspaceContexts[0]

  return activeWorkspaceContext
    ? applyWorkspaceContextProjection(sessionWithWorkspaceContexts, activeWorkspaceContext)
    : sessionWithWorkspaceContexts
}

// ─── 磁盘序列化 ───────────────────────────────────────────────────────────────

export function serializeSessionForDisk(session: ChatSession): string {
  const {
    executionGraph: _executionGraph,
    thinkingDepth: _thinkingDepth,
    toolSurfaceProfile: _toolSurfaceProfile,
    permissionApprovalMode: _legacyPermissionApprovalMode,
    webSearchEnabled: _legacyWebSearchEnabled,
    autoMemoryEnabled: _legacyAutoMemoryEnabled,
    workspaceSandboxEnabled: _legacyWorkspaceSandboxEnabled,
    runProfile: _legacyRunProfile,
    ...stored
  } = session as ChatSession & {
    thinkingDepth?: unknown
    toolSurfaceProfile?: unknown
    permissionApprovalMode?: unknown
    webSearchEnabled?: unknown
    autoMemoryEnabled?: unknown
    workspaceSandboxEnabled?: unknown
    runProfile?: unknown
  }
  return JSON.stringify(stored)
}

function branchTimelineKey(branchId: string): string {
  return `branch:${branchId}`
}

function headTimelineKey(parentTimelineKey: string): string {
  return `${parentTimelineKey}:head`
}

function workspaceContextTimelineKey(contextId: string, timelineKey: string): string {
  return `workspace:${contextId}:${timelineKey}`
}

function pushTimeline(
  timelines: ChatSessionStateTimelineSnapshot[],
  key: string,
  messages: ChatMessage[],
  messagePaging: LooseOptional<ChatMessagePaging>
): void {
  timelines.push({
    key,
    messages,
    messagePaging: toNullable(messagePaging),
  })
}

type WorkspaceContextProjectionFields = Pick<
  ChatWorkspaceContext,
  | 'messages'
  | 'messageRunMarkers'
  | 'goalMode'
  | 'selectedProvider'
  | 'selectedModel'
  | 'workspaceVersion'
  | 'isStreaming'
  | 'runtime'
  | 'contextView'
  | 'contextViewStore'
  | 'trace'
  | 'turnContexts'
  | 'debugNetworkTrace'
  | 'debugIpcTrace'
  | 'executionGraph'
  | 'workerThreads'
  | 'crewAgentRuns'
  | 'checkpoints'
  | 'headSnapshot'
  | 'branches'
  | 'activeBranchId'
  | 'workspaceSourceRoot'
  | 'messagePaging'
>

function pickWorkspaceContextProjection(session: ChatSession): WorkspaceContextProjectionFields {
  return {
    goalMode: session.goalMode,
    selectedProvider: session.selectedProvider,
    selectedModel: session.selectedModel,
    workspaceVersion: session.workspaceVersion,
    messages: session.messages,
    messageRunMarkers: session.messageRunMarkers,
    isStreaming: session.isStreaming,
    runtime: session.runtime,
    contextView: session.contextView,
    contextViewStore: session.contextViewStore,
    trace: session.trace,
    turnContexts: session.turnContexts,
    debugNetworkTrace: session.debugNetworkTrace,
    debugIpcTrace: session.debugIpcTrace,
    executionGraph: session.executionGraph,
    workerThreads: session.workerThreads,
    crewAgentRuns: session.crewAgentRuns,
    checkpoints: session.checkpoints,
    headSnapshot: session.headSnapshot,
    branches: session.branches,
    activeBranchId: session.activeBranchId,
    workspaceSourceRoot: session.workspaceSourceRoot,
    messagePaging: session.messagePaging,
  }
}

function normalizeWorkspaceContextsForSnapshot(session: ChatSession): ChatWorkspaceContext[] {
  const existing = isArray(session.workspaceContexts) ? session.workspaceContexts : []
  const activeWorkspaceContextId = isNonBlankString(session.activeWorkspaceContextId)
    ? session.activeWorkspaceContextId
    : null
  const activeProjection = pickWorkspaceContextProjection(session)

  return existing.map((context) =>
    context.id === activeWorkspaceContextId
      ? {
          ...context,
          title: context.title || session.title || 'Workspace',
          space: session.space,
          rootPath: session.projectRef ?? context.rootPath,
          updatedAt: session.updatedAt,
          ...activeProjection,
        }
      : context
  )
}

function normalizeSessionForWorkspaceContextSnapshot(session: ChatSession): ChatSession {
  const workspaceContexts = normalizeWorkspaceContextsForSnapshot(session)
  const activeWorkspaceContextId =
    workspaceContexts.find((context) => context.id === session.activeWorkspaceContextId)?.id ??
    session.activeWorkspaceContextId
  return {
    ...session,
    activeWorkspaceContextId,
    workspaceContexts,
  }
}

export function selectSessionWorkspaceContext(
  session: ChatSession,
  contextId: string
): ChatSession {
  const normalizedContextId = contextId.trim()
  if (!normalizedContextId) return session

  const synced = normalizeSessionForWorkspaceContextSnapshot(session)
  const target = synced.workspaceContexts.find((context) => context.id === normalizedContextId)
  if (!target) return synced

  return applyWorkspaceContextProjection(
    {
      ...synced,
      activeWorkspaceContextId: target.id,
    },
    target
  )
}

export function canSelectSessionWorkspaceContext(session: ChatSession): boolean {
  return !!session
}

export function updateSessionWorkspaceContextProjection(
  session: ChatSession,
  contextId: string,
  updater: (session: ChatSession) => ChatSession
): ChatSession {
  const normalizedContextId = contextId.trim()
  if (!normalizedContextId) return session

  const synced = normalizeSessionForWorkspaceContextSnapshot(session)
  const targetContext = synced.workspaceContexts.find(
    (context) => context.id === normalizedContextId
  )
  if (!targetContext) return synced

  const targetProjection = applyWorkspaceContextProjection(
    {
      ...synced,
      activeWorkspaceContextId: targetContext.id,
    },
    targetContext
  )
  const updatedProjection = updater(targetProjection)
  const updatedContext: ChatWorkspaceContext = {
    ...targetContext,
    title: targetContext.title || updatedProjection.title || 'Workspace',
    space: updatedProjection.space,
    rootPath: updatedProjection.projectRef,
    updatedAt: updatedProjection.updatedAt,
    ...pickWorkspaceContextProjection(updatedProjection),
  }
  const workspaceContexts = synced.workspaceContexts.map((context) =>
    context.id === targetContext.id ? updatedContext : context
  )
  const withUpdatedContext: ChatSession = {
    ...synced,
    updatedAt: Math.max(synced.updatedAt, updatedProjection.updatedAt),
    workspaceContexts,
  }

  if (synced.activeWorkspaceContextId !== targetContext.id) return withUpdatedContext

  return applyWorkspaceContextProjection(withUpdatedContext, updatedContext)
}

export function rewindSessionWorkspaceContextBeforeMessage(
  session: ChatSession,
  contextId: string,
  messageId: string,
  now: number = Date.now()
): Nullable<RewindSessionBeforeMessageResult> {
  const rewindResult: { current: Nullable<RewindSessionBeforeMessageResult> } = { current: null }
  const nextSession = updateSessionWorkspaceContextProjection(session, contextId, (contextSession) => {
    rewindResult.current = rewindSessionBeforeMessage(contextSession, messageId, now)
    return rewindResult.current?.session ?? contextSession
  })
  const result = rewindResult.current

  if (!result) return null

  return {
    session: nextSession,
    cutoffTimestamp: result.cutoffTimestamp,
    removedMessageCount: result.removedMessageCount,
    removedMessages: result.removedMessages,
    workspaceCheckpoint: result.workspaceCheckpoint,
    evictedCheckpoints: result.evictedCheckpoints,
  }
}

export function selectOrCreateSessionProjectWorkspaceContext(
  session: ChatSession,
  projectRef: string
): ChatSession {
  const normalizedProjectRef = projectRef.trim()
  if (!normalizedProjectRef) return session

  const synced = normalizeSessionForWorkspaceContextSnapshot(session)
  const existing = synced.workspaceContexts.find(
    (context) =>
      context.space === WorkspaceSpaceKind.Project &&
      context.rootPath?.trim() === normalizedProjectRef
  )
  const target =
    existing ??
    createWorkspaceContext({
      space: WorkspaceSpaceKind.Project,
      rootPath: normalizedProjectRef,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  const sessionWithContext = existing
    ? synced
    : {
        ...synced,
        workspaceContexts: [...synced.workspaceContexts, target],
      }

  return selectSessionWorkspaceContext(sessionWithContext, target.id)
}

export { normalizeSessionForWorkspaceContextSnapshot as syncSessionActiveWorkspaceContext }

function stripHeadSnapshotMessages(value: unknown): unknown {
  if (!isObject(value)) return value
  return {
    ...(value as Record<string, unknown>),
    messages: [],
    messagePaging: null,
  }
}

function stripBranchMessages(value: unknown): unknown {
  if (!isObject(value)) return value

  const branch = value as Record<string, unknown>
  if (!isObject(branch.state)) return branch

  const state = branch.state as Record<string, unknown>
  return {
    ...branch,
    state: {
      ...state,
      messages: [],
      messagePaging: null,
      headSnapshot: stripHeadSnapshotMessages(state.headSnapshot),
    },
  }
}

function stripWorkspaceContextMessages(value: unknown): unknown {
  if (!isObject(value)) return value
  const context = value as Record<string, unknown>
  return {
    ...context,
    messages: [],
    messagePaging: null,
    headSnapshot: stripHeadSnapshotMessages(context.headSnapshot),
    branches: isArray(context.branches)
      ? context.branches.map((branch) => stripBranchMessages(branch))
      : context.branches,
    workerThreads: [],
    executionGraph: null,
  }
}

function stripSessionSnapshotMessages(stored: Record<string, unknown>): Record<string, unknown> {
  const { workerThreads: _workerThreads, ...sessionMetadata } = stored

  return {
    ...sessionMetadata,
    messages: [],
    messagePaging: null,
    headSnapshot: stripHeadSnapshotMessages(stored.headSnapshot),
    branches: isArray(stored.branches)
      ? stored.branches.map((branch) => stripBranchMessages(branch))
      : stored.branches,
    workspaceContexts: isArray(stored.workspaceContexts)
      ? stored.workspaceContexts.map((context) => stripWorkspaceContextMessages(context))
      : stored.workspaceContexts,
    executionGraph: null,
  }
}

function collectWorkspaceContextWorkerThreads(session: ChatSession): Array<Record<string, unknown>> {
  return session.workspaceContexts.flatMap((context) =>
    context.workerThreads.map((thread) => ({
      ...thread,
      workspaceContextId: context.id,
    }))
  )
}

export function serializeSessionForDiskSnapshot(
  session: ChatSession
): ChatSessionStateSaveSnapshot {
  const normalizedSession = normalizeSessionForWorkspaceContextSnapshot(session)
  const stored = JSON.parse(serializeSessionForDisk(normalizedSession)) as Record<string, unknown>
  const timelines: ChatSessionStateTimelineSnapshot[] = []
  const activeBranchId = normalizedSession.activeBranchId || 'active'
  const activeTimelineKey = branchTimelineKey(activeBranchId)

  pushTimeline(timelines, activeTimelineKey, normalizedSession.messages, normalizedSession.messagePaging)
  if (normalizedSession.headSnapshot) {
    pushTimeline(
      timelines,
      headTimelineKey(activeTimelineKey),
      normalizedSession.headSnapshot.messages,
      normalizedSession.headSnapshot.messagePaging
    )
  }

  for (const branch of normalizedSession.branches) {
    if (!branch.state) {
      continue
    }
    const timelineKey = branchTimelineKey(branch.id)
    pushTimeline(timelines, timelineKey, branch.state.messages, branch.state.messagePaging)
    if (branch.state.headSnapshot) {
      pushTimeline(
        timelines,
        headTimelineKey(timelineKey),
        branch.state.headSnapshot.messages,
        branch.state.headSnapshot.messagePaging
      )
    }
  }

  for (const context of normalizedSession.workspaceContexts) {
    const contextActiveBranchId = context.activeBranchId || 'active'
    const contextActiveTimelineKey = workspaceContextTimelineKey(
      context.id,
      branchTimelineKey(contextActiveBranchId)
    )
    pushTimeline(timelines, contextActiveTimelineKey, context.messages, context.messagePaging)
    if (context.headSnapshot) {
      pushTimeline(
        timelines,
        headTimelineKey(contextActiveTimelineKey),
        context.headSnapshot.messages,
        context.headSnapshot.messagePaging
      )
    }

    for (const branch of context.branches) {
      if (!branch.state) continue
      const contextBranchTimelineKey = workspaceContextTimelineKey(
        context.id,
        branchTimelineKey(branch.id)
      )
      pushTimeline(
        timelines,
        contextBranchTimelineKey,
        branch.state.messages,
        branch.state.messagePaging
      )
      if (branch.state.headSnapshot) {
        pushTimeline(
          timelines,
          headTimelineKey(contextBranchTimelineKey),
          branch.state.headSnapshot.messages,
          branch.state.headSnapshot.messagePaging
        )
      }
    }
  }

  return {
    version: 4,
    session: stripSessionSnapshotMessages(stored),
    timelines,
    workerThreads: collectWorkspaceContextWorkerThreads(normalizedSession),
  }
}

export function getActiveSession(state: ChatState): ChatSession {
  return state.sessions.find((s) => s.id === state.activeSessionId) ?? state.sessions[0]
}

export function getMostRecentSessionByKind(state: ChatState, kind: ChatSessionKind) {
  return state.sessions.find((s) => s.kind === kind) || null
}

export function updateActiveSession(
  state: ChatState,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  const active = getActiveSession(state)
  const next = updater(active)
  return {
    sessions: sortSessions(state.sessions.map((s) => (s.id === active.id ? next : s))),
    activeSessionId: next.id,
  }
}

export {
  chooseRestoredChatSessionsForStartup,
  getPersistableChatSessionsForDisk,
  sessionHasPersistableConversation,
  shouldPersistChatSessionToDisk,
} from './chatSessionPersistencePolicy.pure'
export {
  applyWorkspacePayloadSnapshotToSession,
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
  sessionNeedsWorkspacePayloadHydration,
} from './chatSessionWorkspacePayloads'
