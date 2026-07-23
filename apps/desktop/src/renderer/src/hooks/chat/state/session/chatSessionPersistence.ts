/**
 * `chatSessionPersistence.ts` — 聊天会话持久化
 *
 * 存储架构（简化后）：
 *
 *  磁盘文件（主进程，权威存储）
 *    - 每个 `session` 一个 `manifest.json`，消息由主进程拆成 `timeline` 分块
 *    - 写入时机：`streaming` 结束时（异步）+ `beforeunload` 时（同步）
 *    - 读取时机：应用启动后异步批量加载
 *
 *  不再使用 `localStorage` / `sessionStorage` / `warmup` 缓存。
 */

import { isArray, isBlank, isEmpty, isFiniteNumber, isNonBlankString, isNull, isNumber, isObject, isPresent, isString, isTrue,optionalWhen, toNullable } from '@velaros/core'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ChatFolderRegistrySnapshot,
  ChatMessage,
  ChatProviderId,
  ChatSessionStateSaveSnapshot,
  ChatSessionStateTimelineSnapshot,
  UserActionCard,
  WorkspaceAutoApprovalNotice,
  WorkspaceCheckpointSnapshot,
} from '@velaros/core/types'
import { resolveStoredChatSessionFields } from '@velaros/core/utils/resolveStoredChatSession'

import { normalizeBrowserDisplayUrl } from '@utils/browser/browserAddress.utils'

import type {
  ChatFolder,
  ChatFolderSurfaceScope,
  ChatMessagePaging,
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatWorkerThread,
  ChatWorkspaceCrewAgentRunRecord,
  ChatWorkspaceCrewEnvelopeStatus,
  ChatWorkspaceCrewRunStatus,
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
  StickyDockItem,
  StoredChatSession,
} from '../../runtime/models/chatTypes'

import {
  findArchivedFolderMember,
  getVisibleFolderMemberSessionIds,
  isFolderMemberArchived,
  normalizeArchivedFolderMembers,
} from './chatFolderArchiveState.pure'
import { createFolder, createRuntimeState, createSession } from './chatSessionFactories'
import {
  deriveSessionTitle,
  rewindSessionBeforeMessage,
  type RewindSessionBeforeMessageResult,
} from './chatSessionMessageState'
import { normalizeStoredNextStepSuggestionCache } from './chatSessionSuggestionCache.pure'
import { sanitizeSessionModelPayloads } from './chatSessionWorkspacePayloads'
import { createCheckpointTimeline } from './conversationCheckpoints.pure'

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
  // 空起步：无会话时右侧由占位页承载（带「新建会话」按钮），不再自动补建一段对话。
  return { folders: [], sessions: [], activeFolderId: '', surfaceActiveFolderIds: {} }
}

/** 从成员会话（按 folderId 分组）派生/补全 folder 列表；磁盘恢复时把扁平成员重新归组。 */
export function deriveFoldersFromSessions(
  existingFolders: readonly ChatFolder[],
  sessions: readonly ChatSession[]
): ChatFolder[] {
  const byId = new Map<string, ChatFolder>(existingFolders.map((folder) => [folder.id, folder]))
  const mergeSidebarOrder = (
    existingOrder: Nullable<number>,
    sessionOrder: Nullable<number>
  ): Nullable<number> => {
    if (!isPresent(existingOrder)) return sessionOrder
    if (!isPresent(sessionOrder)) return existingOrder
    return Math.min(existingOrder, sessionOrder)
  }

  for (const session of sessions) {
    const folderId = session.folderId?.trim()
    if (!folderId) continue
    const existing = byId.get(folderId)
    if (existing) {
      byId.set(folderId, {
        ...existing,
        memberSessionIds: existing.memberSessionIds.includes(session.id)
          ? existing.memberSessionIds
          : [...existing.memberSessionIds, session.id],
        isPinned: existing.isPinned || session.isPinned,
        sidebarOrder: mergeSidebarOrder(existing.sidebarOrder, session.sidebarOrder),
        updatedAt: Math.max(existing.updatedAt, session.updatedAt),
      })
      continue
    }
    byId.set(folderId, {
      id: folderId,
      kind: session.kind,
      title: session.title,
      titleManuallyEdited: false,
      isPinned: session.isPinned,
      sidebarOrder: session.sidebarOrder,
      archivedAt: null,
      archivedMembers: [],
      surfaceScope: null,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    })
  }
  return [...byId.values()]
}

export interface CreateEmptyFolderInChatStateResult {
  state: ChatState
  folder: ChatFolder
}

export function createEmptyFolderInChatState(
  state: ChatState,
  kind: ChatSessionKind
): CreateEmptyFolderInChatStateResult {
  const folder = createFolder({ kind })
  return {
    folder,
    state: {
      ...state,
      folders: [folder, ...state.folders],
      activeFolderId: folder.id,
    },
  }
}

/**
 * 用磁盘 folder 注册表恢复 folder 列表：注册表是元数据唯一真值；
 * 注册表缺失/损坏或有成员不在表内时，回退到 deriveFoldersFromSessions 分组兜底。
 * 成员引用按实际存在的会话收敛；空 folder 仍保留，侧边栏可作为待添加工作区的容器。
 */
export function restoreFoldersFromRegistry(
  registry: Nullable<ChatFolderRegistrySnapshot>,
  sessions: readonly ChatSession[]
): ChatFolder[] {
  const registryFolders: ChatFolder[] = (registry?.folders ?? []).map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    titleManuallyEdited: entry.titleManuallyEdited,
    isPinned: entry.isPinned,
    sidebarOrder: entry.sidebarOrder,
    archivedAt: toNullable(entry.archivedAt),
    archivedMembers: normalizeArchivedFolderMembers(
      entry.archivedMembers ?? [],
      entry.memberSessionIds
    ),
    surfaceScope: entry.surfaceScope,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    memberSessionIds: [...entry.memberSessionIds],
    activeMemberSessionId: entry.activeMemberSessionId,
  }))
  const sessionById = new Map(sessions.map((session) => [session.id, session]))

  return deriveFoldersFromSessions(registryFolders, sessions).map((folder) => {
    const memberSessionIds = folder.memberSessionIds.filter(
      (memberId) => sessionById.get(memberId)?.folderId === folder.id
    )
    const archivedMembers = normalizeArchivedFolderMembers(folder.archivedMembers, memberSessionIds)
    const archivedMemberIds = new Set(archivedMembers.map((entry) => entry.memberSessionId))
    const visibleMemberSessionIds = memberSessionIds.filter(
      (memberSessionId) => !archivedMemberIds.has(memberSessionId)
    )
    return {
      ...folder,
      memberSessionIds,
      archivedMembers,
      activeMemberSessionId: visibleMemberSessionIds.includes(folder.activeMemberSessionId)
        ? folder.activeMemberSessionId
        : (visibleMemberSessionIds[0] ?? ''),
    }
  })
}

function normalizeStoredChatProvider(value: unknown): Nullable<ChatProviderId> {
  return isString(value) && !isBlank(value) ? (value as ChatProviderId) : null
}

function stripLegacyWebConversationTitle(value: string): string {
  return value.replace(/^ChatGPT\s*·\s*/u, '').trim()
}

function restoreConversationBackend(stored: StoredChatSession): {
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
} {
  if (stored.selectedProvider !== 'web-remote')
    return {
      selectedProvider: normalizeStoredChatProvider(stored.selectedProvider),
      selectedModel: (stored.selectedModel ?? '').trim(),
    }

  return {
    // 单向清理早期试验数据：网页模型不再是 Desktop 会话 Provider。
    selectedProvider: null,
    selectedModel: '',
  }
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
  )
    return null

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
  )
    return null

  return {
    stage: record.stage,
    action: record.action as RestoredRuntimeContextAttentionTraceEntry['action'],
    target: record.target,
    reason: record.reason,
    score: optionalWhen(isFiniteNumber, record.score),
    metadata: isObject(record.metadata) ? (record.metadata as Record<string, unknown>) : undefined,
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
  )
    return null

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
    modelContextWindow: optionalWhen(isFiniteNumber, record.modelContextWindow),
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
  )
    return {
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
  )
    return {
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

function normalizeRestoredHandoffSuggestion(
  raw: unknown,
  fallback: ChatSession['runtime']['handoffSuggestion']
): ChatSession['runtime']['handoffSuggestion'] {
  if (!raw || !isObject(raw)) return fallback

  const source = raw as Partial<ChatSession['runtime']['handoffSuggestion']>
  // 'armed' 是瞬态卡片状态，重载后不保留：看门会在仍降级时重新布防；其余状态与计数保留。
  const status =
    source.status === 'snoozed' || source.status === 'handed-off' ? source.status : 'idle'

  return {
    status,
    compactionGenerations: isNumber(source.compactionGenerations)
      ? Math.max(0, Math.floor(source.compactionGenerations))
      : 0,
    lastCompactionSourceCount: isNumber(source.lastCompactionSourceCount)
      ? source.lastCompactionSourceCount
      : null,
    lastCompactionAfterPercent: isNumber(source.lastCompactionAfterPercent)
      ? source.lastCompactionAfterPercent
      : null,
    runwaySamples: isArray(source.runwaySamples)
      ? source.runwaySamples.filter((value): value is number => isNumber(value)).slice(-8)
      : [],
    snoozedAtGenerations: isNumber(source.snoozedAtGenerations)
      ? source.snoozedAtGenerations
      : null,
    snoozedAtMessageCount: isNumber(source.snoozedAtMessageCount)
      ? source.snoozedAtMessageCount
      : null,
    armedCardId: null,
    handedOffToFolderId: isNonBlankString(source.handedOffToFolderId)
      ? source.handedOffToFolderId
      : null,
    updatedAt: isNumber(source.updatedAt) ? source.updatedAt : 0,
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
      // 手动压缩已移除:旧落盘可能带 trigger:'manual',一律归一为 'auto'。
      trigger: rawRuntime.contextCompaction?.trigger ? 'auto' : null,
      status:
        rawRuntime.contextCompaction?.status === 'pending-after-run' ||
        rawRuntime.contextCompaction?.status === 'compacting' ||
        rawRuntime.contextCompaction?.status === 'auto-armed'
          ? 'idle'
          : (rawRuntime.contextCompaction?.status ?? defaultRuntime.contextCompaction.status),
    },
    usageTelemetry: isArray(rawRuntime.usageTelemetry) ? rawRuntime.usageTelemetry : [],
    evidenceLedger: isArray(rawRuntime.evidenceLedger) ? rawRuntime.evidenceLedger : [],
    handoffSuggestion: normalizeRestoredHandoffSuggestion(
      rawRuntime.handoffSuggestion,
      defaultRuntime.handoffSuggestion
    ),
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

  // 手动压缩已移除:旧落盘视图可能带 trigger:'manual' / profile:'manual-aggressive',
  // 恢复时一律归一为 auto 口径(两个枚举值已从类型里删除)。
  const storedPipeline = contextView.pipeline
  const storedProfile = storedPipeline ? (storedPipeline.profile as string) : null
  const pipeline =
    storedPipeline && storedProfile !== 'manual-aggressive'
      ? storedPipeline
      : {
          ...(storedPipeline ?? {
            stages: [],
            budgetLanes: [],
            notes: ['Restored legacy compacted view without pipeline metadata.'],
          }),
          profile: 'auto-conservative' as const,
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
    trigger: 'auto',
    parentViewId: toNullable(contextView.parentViewId),
    sourceGraph,
    evidenceLedger: contextView.evidenceLedger ?? [],
    retrievalHandles: contextView.retrievalHandles ?? [],
    debugTrace: contextView.debugTrace ?? [],
    generatedTitle:
      isString(contextView.generatedTitle) && !isBlank(contextView.generatedTitle)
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
      activationId: isNonBlankString(thread.activationId) ? thread.activationId : thread.threadId,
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
      customAgentName: isString(thread.customAgentName) ? thread.customAgentName : null,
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

function normalizeBrowserWorkspaceContextUrl(value: unknown): Nullable<string> {
  if (!isString(value)) return null
  return toNullable(normalizeBrowserDisplayUrl(value))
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
  )
    return value
  return null
}

function normalizeWorkspaceCrewArtifactRefs(
  value: unknown
): ChatWorkspaceCrewAgentRunRecord['artifactRefs'] {
  if (!isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || !isObject(entry)) return []
    const record = entry as Record<string, unknown>
    if (
      !isString(record.artifactId) ||
      !isString(record.kind) ||
      !isString(record.label) ||
      !isString(record.ref)
    )
      return []
    return [
      {
        artifactId: record.artifactId,
        kind: record.kind,
        label: record.label,
        ref: record.ref,
      },
    ]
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

function normalizeStoredCrewRunIdentity(
  record: StoredCrewRunInput
): Nullable<StoredCrewRunIdentity> {
  const spaceKind = normalizeWorkspaceCrewSpaceKind(record.spaceKind)
  if (
    !isString(record.runId) ||
    !isString(record.parentCrewSessionId) ||
    !isString(record.instanceId) ||
    !isString(record.laneSourceSessionId) ||
    (record.runKind !== 'principal' && record.runKind !== 'background') ||
    !spaceKind ||
    !isString(record.title)
  )
    return null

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

function normalizeStoredCrewRunLifecycle(
  record: StoredCrewRunInput
): Nullable<StoredCrewRunLifecycle> {
  const runStatus = normalizeWorkspaceCrewRunStatus(record.runStatus)
  if (!runStatus || !isNumber(record.createdAt) || !isNumber(record.updatedAt)) return null

  return {
    runStatus,
    lastEnvelopeStatus: normalizeWorkspaceCrewEnvelopeStatus(record.lastEnvelopeStatus),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function normalizeStoredCrewRunRefs(record: StoredCrewRunInput): Nullable<StoredCrewRunRefs> {
  if (!isString(record.transcriptRef) || !isString(record.debugRef)) return null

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

    return [
      {
        ...identity,
        ...lifecycle,
        ...refs,
      },
    ]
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
  if (!isString(candidate.id) || isBlank(candidate.id)) return null
  const snapshot = normalizeStoredWorkspaceSnapshot(candidate.workspaceSnapshot)
  return {
    id: candidate.id,
    label: isString(candidate.label) ? candidate.label : '',
    createdAt: isNumber(candidate.createdAt) ? candidate.createdAt : 0,
    messageCount: isNumber(candidate.messageCount) ? Math.max(0, candidate.messageCount) : 0,
    cutoffTimestamp: isNumber(candidate.cutoffTimestamp) ? candidate.cutoffTimestamp : 0,
    workspaceSnapshot: snapshot,
    workspaceSupported: !isEmpty(snapshot.roots),
  }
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

function normalizeStoredBranches(
  _branchesValue: unknown,
  _activeValue: unknown,
  createdAt: number
): { branches: ChatSession['branches']; activeBranchId: string } {
  return { branches: [], activeBranchId: `main-${createdAt}` }
}

function normalizeStoredCheckpoints(value: unknown): ConversationCheckpointTimeline {
  if (!isObject(value)) return createCheckpointTimeline()
  const stored = value as Partial<ConversationCheckpointTimeline>
  const checkpoints = (isArray(stored.checkpoints) ? stored.checkpoints : [])
    .map((checkpoint) => normalizeStoredCheckpoint(checkpoint))
    .filter((checkpoint): checkpoint is ConversationCheckpoint => isPresent(checkpoint))
  return { checkpoints, activeCheckpointId: null }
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

  if (hasWorkspaceDock)
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

  if (!lifted)
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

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

// 中止/崩溃可能把 html-artifact 块以 isStreaming:true 落盘;恢复时一律封口——流已不存在,
// 不封会让块永久卡「生成中」占位并在每次进入会话时自动拉起全屏预览层。
function sealStreamingHtmlArtifactBlocks(
  messages: ChatSession['messages']
): ChatSession['messages'] {
  return messages.map((message) => {
    if (!message.blocks.some((block) => block.type === 'html-artifact' && block.isStreaming))
      return message

    return {
      ...message,
      blocks: message.blocks.map((block) =>
        block.type === 'html-artifact' && block.isStreaming
          ? { ...block, isStreaming: false }
          : block
      ),
    }
  })
}

export function restoreSessionFromDisk(stored: StoredChatSession): ChatSession {
  // 成员即会话：每条磁盘记录就是一个工作区固定的成员会话，无需容器内 context 隔离元数据校验。
  const allMessages = sealStreamingHtmlArtifactBlocks(stored.messages ?? [])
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
  const checkpoints = normalizeStoredCheckpoints(stored.checkpoints)
  const storedTitle = (stored.title ?? '').trim()
  const derivedTitle = deriveSessionTitle(messages)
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

  const resolvedStoredSessionFields = resolveStoredChatSessionFields({
    kind: stored.kind,
    goalMode: stored.goalMode,
    space: stored.space,
    pureChatMode: stored.pureChatMode,
    promptFeatures: stored.promptFeatures,
  })
  const restoredConversationBackend = restoreConversationBackend(stored)
  const restored = liftWorkspaceAutoApprovalNoticeFromMessages(
    sanitizeSessionModelPayloads({
      ...storedSessionFields,
      ...resolvedStoredSessionFields,
      isPinned: isTrue(stored.isPinned),
      isMemberPinned: isTrue(stored.isMemberPinned),
      sidebarOrder: isFiniteNumber(stored.sidebarOrder) ? stored.sidebarOrder : null,
      title: stripLegacyWebConversationTitle(storedTitle) || derivedTitle,
      selectedProvider: restoredConversationBackend.selectedProvider,
      selectedModel: restoredConversationBackend.selectedModel,
      turnContexts: stored.turnContexts ?? [],
      debugNetworkTrace: isArray(stored.debugNetworkTrace) ? stored.debugNetworkTrace : [],
      debugIpcTrace: isArray(stored.debugIpcTrace) ? stored.debugIpcTrace : [],
      executionGraph: null,
      nextStepSuggestionCache: normalizeStoredNextStepSuggestionCache(
        stored.nextStepSuggestionCache
      ),
      workerThreads: normalizeStoredWorkerThreads(stored.workerThreads),
      crewAgentRuns: normalizeStoredCrewAgentRuns(stored.crewAgentRuns),
      rootPath:
        normalizeProjectRef((stored as { rootPath?: unknown }).rootPath) ??
        normalizeProjectRef(stored.workspaceSourceRoot),
      checkpoints,
      headSnapshot: null,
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
  // 成员即会话：恢复出的 restored 本身就是一个工作区固定的成员会话，无需再水化容器内 contexts。
  return restored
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
    // folder 级元数据唯一落盘真值是 folders.json 注册表，成员会话不再反范式落盘。
    isPinned: _folderLevelIsPinned,
    sidebarOrder: _folderLevelSidebarOrder,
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

export function canSelectSessionWorkspaceContext(folderId: LooseOptional<string>): boolean {
  return !!toNullable(folderId?.trim())
}

/** 迁移期 shim：在成员会话上原地应用更新（成员即工作区，不再有容器内 context 维度）。 */
export function updateSessionWorkspaceContext(
  session: ChatSession,
  updater: (session: ChatSession) => ChatSession
): ChatSession {
  return updater(session)
}

/** 更新指定成员会话（成员即视图，不再有容器投影）。 */
export function updateSession(
  state: ChatState,
  sessionId: string,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === sessionId ? updater(session) : session
    ),
  }
}

export function reorderSidebarFolders(
  state: ChatState,
  orderedFolderIds: readonly string[]
): ChatState {
  const orderByFolderId = new Map(orderedFolderIds.map((folderId, index) => [folderId, index]))

  return {
    ...state,
    folders: state.folders.map((folder) => {
      const sidebarOrder = orderByFolderId.get(folder.id)
      return isPresent(sidebarOrder) ? { ...folder, sidebarOrder } : folder
    }),
    sessions: state.sessions.map((session) => {
      const sidebarOrder = orderByFolderId.get(session.folderId)
      return isPresent(sidebarOrder) ? { ...session, sidebarOrder } : session
    }),
  }
}

export function setSidebarFolderPinned(
  state: ChatState,
  folderId: string,
  isPinned: boolean
): ChatState {
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, isPinned } : folder
    ),
    sessions: state.sessions.map((session) =>
      session.folderId === folderId ? { ...session, isPinned } : session
    ),
  }
}

export function setSidebarFolderMemberPinned(
  state: ChatState,
  memberSessionId: string,
  isMemberPinned: boolean
): ChatState {
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === memberSessionId ? { ...session, isMemberPinned } : session
    ),
  }
}

export type SidebarFolderMemberMovePlacement = 'before' | 'after' | 'inside'

export interface SidebarFolderMemberMoveRequest {
  memberSessionId: string
  targetFolderId: string
  targetMemberSessionId?: LooseOptional<string>
  placement?: SidebarFolderMemberMovePlacement
}

function resolveInsertedMemberIds(
  memberIds: readonly string[],
  memberSessionId: string,
  targetMemberSessionId?: LooseOptional<string>,
  placement: SidebarFolderMemberMovePlacement = 'inside'
): string[] {
  const next = memberIds.filter((id) => id !== memberSessionId)
  const targetMemberId = targetMemberSessionId?.trim()
  const targetIndex = targetMemberId ? next.indexOf(targetMemberId) : -1
  const insertIndex = targetIndex >= 0 ? targetIndex + (placement === 'after' ? 1 : 0) : next.length
  next.splice(insertIndex, 0, memberSessionId)
  return next
}

function resolveMovedFolderActiveMemberId(
  activeMemberSessionId: string,
  memberSessionIds: readonly string[],
  fallbackMemberSessionId: string
): string {
  if (memberSessionIds.includes(activeMemberSessionId)) return activeMemberSessionId
  return memberSessionIds[0] ?? fallbackMemberSessionId
}

export function moveSidebarFolderMember(
  state: ChatState,
  request: SidebarFolderMemberMoveRequest
): ChatState {
  const memberSessionId = request.memberSessionId.trim()
  const targetFolderId = request.targetFolderId.trim()
  if (!memberSessionId || !targetFolderId) return state

  const movingSession = state.sessions.find((session) => session.id === memberSessionId)
  const sourceFolder = movingSession
    ? state.folders.find((folder) => folder.id === movingSession.folderId)
    : null
  const targetFolder = state.folders.find((folder) => folder.id === targetFolderId)
  if (!movingSession || !sourceFolder || !targetFolder) return state
  if (sourceFolder.kind !== targetFolder.kind || movingSession.kind !== targetFolder.kind)
    return state

  const sourceMemberIds = sourceFolder.memberSessionIds.filter((id) => id !== memberSessionId)
  const sameFolder = sourceFolder.id === targetFolder.id
  const targetBaseMemberIds = sameFolder
    ? sourceMemberIds
    : targetFolder.memberSessionIds.filter((id) => id !== memberSessionId)
  const targetMemberIds = resolveInsertedMemberIds(
    targetBaseMemberIds,
    memberSessionId,
    request.targetMemberSessionId,
    request.placement
  )
  if (
    sameFolder &&
    sourceFolder.memberSessionIds.length === targetMemberIds.length &&
    sourceFolder.memberSessionIds.every((id, index) => id === targetMemberIds[index])
  )
    return state

  const folders = state.folders.map((folder) => {
    if (folder.id === sourceFolder.id && sameFolder)
      return {
        ...folder,
        memberSessionIds: targetMemberIds,
        activeMemberSessionId: resolveMovedFolderActiveMemberId(
          folder.activeMemberSessionId,
          targetMemberIds,
          memberSessionId
        ),
      }

    if (folder.id === sourceFolder.id)
      return {
        ...folder,
        memberSessionIds: sourceMemberIds,
        activeMemberSessionId: resolveMovedFolderActiveMemberId(
          folder.activeMemberSessionId,
          sourceMemberIds,
          ''
        ),
      }

    if (folder.id === targetFolder.id)
      return {
        ...folder,
        memberSessionIds: targetMemberIds,
        activeMemberSessionId: memberSessionId,
      }

    return folder
  })

  const activeFolderId =
    state.activeFolderId === sourceFolder.id &&
    sourceFolder.activeMemberSessionId === memberSessionId
      ? targetFolder.id
      : state.activeFolderId

  return {
    ...state,
    folders,
    sessions: state.sessions.map((session) =>
      session.id === memberSessionId ? { ...session, folderId: targetFolder.id } : session
    ),
    activeFolderId,
  }
}

export function deleteFolderFromChatState(state: ChatState, folderId: string): ChatState {
  const remainingFolders = state.folders.filter((folder) => folder.id !== folderId)
  const remainingSessions = state.sessions.filter((session) => session.folderId !== folderId)
  const activeFolderId =
    state.activeFolderId === folderId ||
    !remainingFolders.some((folder) => folder.id === state.activeFolderId)
      ? ''
      : state.activeFolderId

  return {
    ...state,
    folders: remainingFolders,
    sessions: remainingSessions,
    activeFolderId,
    surfaceActiveFolderIds: removeFolderFromSurfaceActiveFolderIds(state, folderId),
  }
}

/** 归档只改变 folder 可见性；成员会话、消息和工作区快照全部保留。 */
export function archiveFolderInChatState(
  state: ChatState,
  folderId: string,
  archivedAt = Date.now()
): ChatState {
  const target = state.folders.find((folder) => folder.id === folderId)
  if (!target || isPresent(target.archivedAt)) return state

  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId
        ? { ...folder, archivedAt, isPinned: false, updatedAt: archivedAt }
        : folder
    ),
    activeFolderId: state.activeFolderId === folderId ? '' : state.activeFolderId,
    surfaceActiveFolderIds: removeFolderFromSurfaceActiveFolderIds(state, folderId),
  }
}

/** 取消归档后恢复到原列表，但不抢占用户当前正在查看的会话。 */
export function unarchiveFolderInChatState(state: ChatState, folderId: string): ChatState {
  const target = state.folders.find((folder) => folder.id === folderId)
  if (!target || !isPresent(target.archivedAt)) return state

  const restoredAt = Date.now()
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, archivedAt: null, updatedAt: restoredAt } : folder
    ),
  }
}

/** 单独归档一个工作区成员；folder 与其他可见成员保持不变。 */
export function archiveFolderMemberInChatState(
  state: ChatState,
  memberSessionId: string,
  archivedAt = Date.now()
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (
    !session ||
    !folder ||
    !folder.memberSessionIds.includes(memberSessionId) ||
    isPresent(folder.archivedAt) ||
    isFolderMemberArchived(folder, memberSessionId)
  )
    return state

  const archivedMembers = [...folder.archivedMembers, { memberSessionId, archivedAt }]
  const visibleMemberSessionIds = folder.memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId =
    folder.activeMemberSessionId === memberSessionId ||
    !visibleMemberSessionIds.includes(folder.activeMemberSessionId)
      ? (visibleMemberSessionIds[0] ?? '')
      : folder.activeMemberSessionId

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedMembers,
            activeMemberSessionId,
            updatedAt: archivedAt,
          }
        : entry
    ),
  }
}

/**
 * 恢复单个工作区。若整个 folder 已归档，则只恢复目标成员，其他成员转为单独归档；
 * 普通成员归档恢复时，除非当前没有可见成员，否则不改变活跃工作区。
 */
export function unarchiveFolderMemberInChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder || !folder.memberSessionIds.includes(memberSessionId)) return state

  const archivedMember = findArchivedFolderMember(folder, memberSessionId)
  const folderArchivedAt = folder.archivedAt
  if (!archivedMember && !isPresent(folderArchivedAt)) return state

  const restoredAt = Date.now()
  const archivedMemberById = new Map(
    folder.archivedMembers.map((entry) => [entry.memberSessionId, entry] as const)
  )
  const archivedMembers = isPresent(folderArchivedAt)
    ? folder.memberSessionIds.flatMap((id) => {
        if (id === memberSessionId) return []
        return [
          archivedMemberById.get(id) ?? {
            memberSessionId: id,
            archivedAt: folderArchivedAt,
          },
        ]
      })
    : folder.archivedMembers.filter((entry) => entry.memberSessionId !== memberSessionId)
  const visibleMemberSessionIds = folder.memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId = visibleMemberSessionIds.includes(folder.activeMemberSessionId)
    ? folder.activeMemberSessionId
    : memberSessionId

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedAt: null,
            archivedMembers,
            activeMemberSessionId,
            updatedAt: restoredAt,
          }
        : entry
    ),
  }
}

/** 永久删除单个工作区成员；空 folder 仍保留，等待用户后续添加新工作区。 */
export function deleteFolderMemberFromChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder) return state

  const memberSessionIds = folder.memberSessionIds.filter((id) => id !== memberSessionId)
  const archivedMembers = folder.archivedMembers.filter(
    (entry) => entry.memberSessionId !== memberSessionId
  )
  const visibleMemberSessionIds = memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId = visibleMemberSessionIds.includes(folder.activeMemberSessionId)
    ? folder.activeMemberSessionId
    : (visibleMemberSessionIds[0] ?? '')
  const updatedAt = Date.now()

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            memberSessionIds,
            archivedMembers,
            activeMemberSessionId,
            updatedAt,
          }
        : entry
    ),
    sessions: state.sessions.filter((entry) => entry.id !== memberSessionId),
  }
}

/** 把某成员会话设为活跃（并把其所属 folder 设为活跃 folder）。 */
export function selectFolderMemberSession(state: ChatState, sessionId: string): ChatState {
  const session = state.sessions.find((entry) => entry.id === sessionId)
  if (!session) return state
  const folder = state.folders.find((entry) => entry.id === session.folderId)
  if (!folder || isPresent(folder.archivedAt) || isFolderMemberArchived(folder, sessionId))
    return state
  return {
    ...state,
    ...getActiveFolderPatchForFolder(state, folder),
    folders: state.folders.map((folder) =>
      folder.id === session.folderId
        ? {
            ...folder,
            activeMemberSessionId: sessionId,
            updatedAt: Date.now(),
          }
        : folder
    ),
  }
}

/** 找到 folder 内应恢复的聊天成员。 */
export function resolveFolderMemberSessionIdForKind(
  state: ChatState,
  folderId: string,
  kind: ChatSessionKind
): string {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder || isPresent(folder.archivedAt)) return ''

  const preferredMemberId = folder.activeMemberSessionId
  const preferredSession = state.sessions.find(
    (session) =>
      session.id === preferredMemberId &&
      session.folderId === folder.id &&
      session.kind === kind &&
      !isFolderMemberArchived(folder, session.id)
  )
  if (preferredSession) return preferredSession.id

  return (
    folder.memberSessionIds.find((memberId) => {
      const session = state.sessions.find((entry) => entry.id === memberId)
      return (
        session?.folderId === folder.id &&
        session.kind === kind &&
        !isFolderMemberArchived(folder, memberId)
      )
    }) ?? ''
  )
}

export interface GlobalSessionKindSelection {
  folderId: string
  memberSessionId: string
}

/**
 * 找到切换到全局 session kind 时应激活的 folder + 成员。
 *
 * folder 的 kind 只描述它所属的侧栏分组；chat folder 的活跃成员仍可能是内嵌的
 * memory 成员。因此不能只恢复 folder.activeMemberSessionId，必须再次解析目标 kind。
 */
export function resolveGlobalSessionKindSelection(
  state: ChatState,
  kind: ChatSessionKind
): Nullable<GlobalSessionKindSelection> {
  const activeFolder = toNullable(getActiveFolder(state))
  const candidateFolders = activeFolder
    ? [activeFolder, ...state.folders.filter((folder) => folder.id !== activeFolder.id)]
    : state.folders

  for (const folder of candidateFolders) {
    if (!isGlobalSessionKindFolder(folder, kind)) continue

    const memberSessionId = resolveFolderMemberSessionIdForKind(state, folder.id, kind)
    if (memberSessionId) return { folderId: folder.id, memberSessionId }
  }

  return null
}

export interface CreateFolderMemberSessionOptions {
  space: WorkspaceSpaceKind
  projectRef?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
  /** 工作区基础名（本地化，由调用层提供）；与 folder 内同名成员冲突时自动追加「 2」「 3」。 */
  title?: LooseOptional<string>
}

/** folder 内成员命名去重：基础名已存在则追加最小可用编号。 */
function dedupeFolderMemberTitle(
  state: ChatState,
  folderId: string,
  baseTitle: string,
  excludeSessionId?: string
): string {
  const base = baseTitle.trim()
  if (!base) return base
  const existing = new Set(
    state.sessions
      .filter((session) => session.folderId === folderId && session.id !== excludeSessionId)
      .map((session) => session.title.trim())
  )
  if (!existing.has(base)) return base
  let suffix = 2
  while (existing.has(`${base} ${suffix}`)) suffix += 1
  return `${base} ${suffix}`
}

function bindUnboundProjectFolderMember(
  state: ChatState,
  folderId: string,
  sessionId: string,
  projectRef: string,
  requestedTitle: Nullable<string>
): ChatState {
  const stateWithBoundProject: ChatState = {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === sessionId
        ? {
            ...session,
            rootPath: projectRef,
            title: requestedTitle
              ? dedupeFolderMemberTitle(state, folderId, requestedTitle, sessionId)
              : session.title,
            updatedAt: Date.now(),
          }
        : session
    ),
  }
  return selectFolderMemberSession(stateWithBoundProject, sessionId)
}

/** 在某 folder 内新建一个工作区固定的成员会话并置活跃（允许同类型多个）。 */
export function createFolderMemberSession(
  state: ChatState,
  folderId: string,
  options: CreateFolderMemberSessionOptions
): ChatState {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder) return state
  const baseTitle = toNullable(options.title?.trim())
  const session = createSession({
    folderId,
    kind: folder.kind,
    space: options.space,
    projectRef: options.projectRef,
    browserSiteUrl: options.browserSiteUrl,
    title: baseTitle ? dedupeFolderMemberTitle(state, folderId, baseTitle) : undefined,
  })
  return {
    ...state,
    sessions: [...state.sessions, session],
    ...getActiveFolderPatchForFolder(state, folder),
    folders: state.folders.map((entry) =>
      entry.id === folderId
        ? {
            ...entry,
            memberSessionIds: [...entry.memberSessionIds, session.id],
            activeMemberSessionId: session.id,
            updatedAt: Date.now(),
          }
        : entry
    ),
  }
}

/** 在某 folder 找同 space+target 的成员；有则选中，无则新建（forceNew 强制新建）。 */
export function selectOrCreateFolderMemberSession(
  state: ChatState,
  folderId: string,
  options: CreateFolderMemberSessionOptions & { forceNew?: boolean }
): ChatState {
  if (!options.forceNew) {
    const projectRef = toNullable(options.projectRef?.trim())
    const browserSiteUrl = normalizeBrowserWorkspaceContextUrl(options.browserSiteUrl)
    const requestedTitle = toNullable(options.title?.trim())
    const activeMemberSessionId = state.folders.find(
      (folder) => folder.id === folderId
    )?.activeMemberSessionId
    const activeUnboundProjectSession = projectRef
      ? state.sessions.find(
          (session) =>
            session.id === activeMemberSessionId &&
            session.folderId === folderId &&
            session.space === WorkspaceSpaceKind.Project &&
            !session.rootPath?.trim()
        )
      : null
    if (activeUnboundProjectSession && projectRef)
      return bindUnboundProjectFolderMember(
        state,
        folderId,
        activeUnboundProjectSession.id,
        projectRef,
        requestedTitle
      )
    const existing = state.sessions.find((session) => {
      if (session.folderId !== folderId || session.space !== options.space) return false
      if (options.space === WorkspaceSpaceKind.Project)
        return toNullable(session.rootPath?.trim()) === projectRef
      // 一个会话一个浏览器工作区：folder 内已有任意浏览器成员就复用它，不再按 URL 区分成员。
      if (options.space === WorkspaceSpaceKind.Browser) return true
      return true
    })
    if (existing) {
      // 浏览器工作区导航到新网址时，原地更新该成员的 browserSiteUrl（= 当前所在网址），而非新建成员。
      if (
        options.space === WorkspaceSpaceKind.Browser &&
        browserSiteUrl &&
        existing.browserSiteUrl !== browserSiteUrl
      ) {
        const stateWithUrl: ChatState = {
          ...state,
          sessions: state.sessions.map((session) =>
            session.id === existing.id
              ? { ...session, browserSiteUrl, updatedAt: Date.now() }
              : session
          ),
        }
        return selectFolderMemberSession(stateWithUrl, existing.id)
      }
      return selectFolderMemberSession(state, existing.id)
    }

    // 项目工作区允许先创建一个未绑定目录的成员。首次选择目录时原地完成绑定，
    // 保留 sidebar member 身份，不额外创建第二个项目工作区。
    if (options.space === WorkspaceSpaceKind.Project && projectRef) {
      const unboundProjectSession = state.sessions.find(
        (session) =>
          session.folderId === folderId &&
          session.space === WorkspaceSpaceKind.Project &&
          !session.rootPath?.trim()
      )
      if (unboundProjectSession)
        return bindUnboundProjectFolderMember(
          state,
          folderId,
          unboundProjectSession.id,
          projectRef,
          requestedTitle
        )
    }
  }
  return createFolderMemberSession(state, folderId, options)
}

export function rewindSessionWorkspaceContextBeforeMessage(
  session: ChatSession,
  _contextId: string,
  messageId: string,
  now: number = Date.now()
): Nullable<RewindSessionBeforeMessageResult> {
  // 成员即会话：直接对该成员会话回退（不再有容器内 context 维度）。
  return rewindSessionBeforeMessage(session, messageId, now)
}

/** @deprecated 容器内 context 选择已坍缩为 folder 成员 create/select；保留 options 形状给 browser 调用方。 */
export interface SelectOrCreateSessionBrowserWorkspaceContextOptions {
  url?: LooseOptional<string>
  forceNew?: boolean
}

/** 扁平会话快照：剥离内联 messages 等大字段。 */
function stripSessionSnapshotMessages(stored: Record<string, unknown>): Record<string, unknown> {
  const { workerThreads: _workerThreads, ...sessionMetadata } = stored

  return {
    ...sessionMetadata,
    messages: [],
    messagePaging: null,
    headSnapshot: null,
    branches: [],
    executionGraph: null,
  }
}

/** worker threads 直接取自该成员会话并单独存储。 */
function collectSessionWorkerThreads(session: ChatSession): Array<Record<string, unknown>> {
  return session.workerThreads.map((thread) => ({ ...thread }))
}

export function serializeSessionForDiskSnapshot(
  session: ChatSession
): ChatSessionStateSaveSnapshot {
  const normalizedSession = session
  const stored = JSON.parse(serializeSessionForDisk(normalizedSession)) as Record<string, unknown>
  const timelines: ChatSessionStateTimelineSnapshot[] = []
  const activeBranchId = normalizedSession.activeBranchId || 'main'
  const activeTimelineKey = branchTimelineKey(activeBranchId)

  pushTimeline(
    timelines,
    activeTimelineKey,
    normalizedSession.messages,
    normalizedSession.messagePaging
  )

  return {
    version: 1,
    session: stripSessionSnapshotMessages(stored),
    timelines,
    workerThreads: collectSessionWorkerThreads(normalizedSession),
  }
}

export function getActiveFolder(state: ChatState): ChatFolder {
  return (state.folders.find(
    (folder) => folder.id === state.activeFolderId && !isPresent(folder.archivedAt)
  ) ?? state.folders.find((folder) => !isPresent(folder.archivedAt)))!
}

export function getChatFolderSurfaceActiveKey(surfaceScope: ChatFolderSurfaceScope): string {
  return [surfaceScope.surface, surfaceScope.projectRoot.trim()].join(':')
}

function getFolderSurfaceActiveKey(folder: Pick<ChatFolder, 'surfaceScope'>): Nullable<string> {
  return folder.surfaceScope ? getChatFolderSurfaceActiveKey(folder.surfaceScope) : null
}

function removeFolderFromSurfaceActiveFolderIds(
  state: ChatState,
  folderId: string
): Record<string, string> {
  const current = state.surfaceActiveFolderIds ?? {}
  let changed = false
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(current)) {
    if (value === folderId) {
      changed = true
      continue
    }
    next[key] = value
  }
  return changed ? next : current
}

function getActiveFolderPatchForFolder(
  state: ChatState,
  folder: Pick<ChatFolder, 'id' | 'surfaceScope'>
): Pick<ChatState, 'activeFolderId' | 'surfaceActiveFolderIds'> {
  const surfaceKey = getFolderSurfaceActiveKey(folder)
  if (!surfaceKey)
    return {
      activeFolderId: folder.id,
      surfaceActiveFolderIds: state.surfaceActiveFolderIds ?? {},
    }

  return {
    activeFolderId: state.activeFolderId,
    surfaceActiveFolderIds: {
      ...(state.surfaceActiveFolderIds ?? {}),
      [surfaceKey]: folder.id,
    },
  }
}

export function getActiveFolderIdForSurface(
  state: ChatState,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): string {
  const scope = toNullable(surfaceScope)
  if (!scope) return state.activeFolderId

  const folderId = state.surfaceActiveFolderIds?.[getChatFolderSurfaceActiveKey(scope)] ?? ''
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (
    folder?.surfaceScope?.surface === scope.surface &&
    folder.surfaceScope.projectRoot === scope.projectRoot &&
    !isPresent(folder.archivedAt)
  )
    return folder.id

  return ''
}

export function getActiveFolderForSurface(
  state: ChatState,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): Nullable<ChatFolder> {
  const activeFolderId = getActiveFolderIdForSurface(state, surfaceScope)
  if (!activeFolderId) return null

  return toNullable(state.folders.find((folder) => folder.id === activeFolderId))
}

export function getActiveSessionForSurface(
  state: ChatState,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): Nullable<ChatSession> {
  const folder = getActiveFolderForSurface(state, surfaceScope)
  if (!folder) return null
  const visibleMemberIds = new Set(getVisibleFolderMemberSessionIds(folder))
  return toNullable(
    state.sessions.find(
      (session) => session.id === folder.activeMemberSessionId && visibleMemberIds.has(session.id)
    ) ??
      state.sessions.find(
        (session) => session.folderId === folder.id && visibleMemberIds.has(session.id)
      )
  )
}

/** 当前活跃成员会话 = 活跃 folder 的 activeMemberSessionId 指向的会话。 */
export function getActiveSession(state: ChatState): ChatSession {
  const folder = toNullable(getActiveFolder(state))
  const visibleMemberIds = new Set(folder ? getVisibleFolderMemberSessionIds(folder) : [])
  return (state.sessions.find(
    (session) => session.id === folder?.activeMemberSessionId && visibleMemberIds.has(session.id)
  ) ??
    state.sessions.find(
      (session) => session.folderId === folder?.id && visibleMemberIds.has(session.id)
    ) ??
    state.sessions.find((session) => {
      const owner = state.folders.find((entry) => entry.id === session.folderId)
      return !!owner && !isPresent(owner.archivedAt) && !isFolderMemberArchived(owner, session.id)
    }))!
}

export function isGlobalSessionKindFolder(
  folder: Pick<ChatFolder, 'archivedAt' | 'kind' | 'surfaceScope'>,
  kind: ChatSessionKind
): boolean {
  return folder.kind === kind && !folder.surfaceScope && !isPresent(folder.archivedAt)
}

/** 返回某 kind 的最近全局 folder 的活跃成员会话（kind 现在是 folder 级属性）。 */
export function getMostRecentSessionByKind(state: ChatState, kind: ChatSessionKind) {
  const folder = state.folders.find((entry) => isGlobalSessionKindFolder(entry, kind))
  if (!folder) return null
  const visibleMemberIds = new Set(getVisibleFolderMemberSessionIds(folder))
  return toNullable(
    state.sessions.find(
      (session) => session.id === folder.activeMemberSessionId && visibleMemberIds.has(session.id)
    ) ??
      state.sessions.find(
        (session) => session.folderId === folder.id && visibleMemberIds.has(session.id)
      )
  )
}

export function updateActiveSession(
  state: ChatState,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  const active = toNullable(getActiveSession(state))
  if (!active) return state
  const next = updater(active)
  return {
    ...state,
    sessions: sortSessions(
      state.sessions.map((session) => (session.id === active.id ? next : session))
    ),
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
