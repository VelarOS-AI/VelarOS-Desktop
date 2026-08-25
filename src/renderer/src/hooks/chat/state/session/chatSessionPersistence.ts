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

import { normalizeBrowserDisplayUrl } from '@mods/browser/renderer/utils/browser/browserAddress.utils'
import { normalizeExecutionModes, resolveStoredChatSessionFields } from '@velaros-ai/agent/chat'
import {
  type ChatFolderRegistrySnapshot,
  type ExecutionModeId,
  isConversationTurnInputMessage,
  type UserActionCard,
} from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBlank,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isNumber,
  isObject,
  isPresent,
  isString,
  isTrue,
  numberOrNull,
  optionalWhen,
  toNullable,
} from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type {
  ChatSessionStateSaveSnapshot,
  ChatSessionStateTimelineSnapshot,
  ProjectCheckpointSnapshot,
} from '@velaros/ipc'

import {
  resolveWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import { filterDesktopPromptFeaturesForScope } from '@shared/capabilities/DesktopPromptFeatures'
import { DefaultSystemConfig } from '@shared/constants/config'
import { createDesktopChatTimelineSnapshot } from '@shared/conversation/DesktopChatPersistenceAdapter'
import type {
  ProductConversationMessage as ChatMessage,
  ProductConversationProjectAutoApprovalNotice as ProjectAutoApprovalNotice,
} from '@shared/conversation/ProductConversation'
import {
  isRootBoundSpace,
  isSiteBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'

import type {
  ChatFolder,
  ChatMessagePaging,
  ChatSession,
  ChatState,
  ChatWorkerThread,
  ConversationCardItem,
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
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
  return { folders: [], sessions: [], activeFolderId: '' }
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
      title: session.title,
      titleManuallyEdited: false,
      isPinned: session.isPinned,
      sidebarOrder: session.sidebarOrder,
      archivedAt: null,
      archivedMembers: [],
      executionBinding: null,
      memberExecutionBindings: [],
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    })
  }
  return [...byId.values()]
}

interface CreateEmptyFolderInChatStateResult {
  state: ChatState
  folder: ChatFolder
}

export function createEmptyFolderInChatState(
  state: ChatState,
  options: { readonly title?: string } = {}
): CreateEmptyFolderInChatStateResult {
  const folder = createFolder({ title: options.title })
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
 * 成员引用按实际存在的会话收敛；空 folder 只是创建工作区期间的内存草稿，不属于可恢复数据。
 *
 * 注：存量 folders.json 里的 `kind` 死轴（历史上区分 chat/dev，dev 已随开发工作台整体移除）
 * 在这里被**读时丢弃**（不迁移文件）：归一化只写回本对象列出的字段。
 */
export function restoreFoldersFromRegistry(
  registry: Nullable<ChatFolderRegistrySnapshot>,
  sessions: readonly ChatSession[]
): ChatFolder[] {
  const registryFolders: ChatFolder[] = (registry?.folders ?? []).map((entry) => ({
    id: entry.id,
    title: entry.title,
    titleManuallyEdited: entry.titleManuallyEdited,
    isPinned: entry.isPinned,
    sidebarOrder: entry.sidebarOrder,
    archivedAt: toNullable(entry.archivedAt),
    archivedMembers: normalizeArchivedFolderMembers(
      entry.archivedMembers ?? [],
      entry.memberSessionIds
    ),
    executionBinding: toNullable(entry.executionBinding),
    // 成员级绑定按成员关系收敛：注册表里指向已不存在成员的记录读时丢掉（与 archivedMembers 同款）。
    memberExecutionBindings: (entry.memberExecutionBindings ?? []).filter((binding) =>
      entry.memberSessionIds.includes(binding.memberSessionId)
    ),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    memberSessionIds: [...entry.memberSessionIds],
    activeMemberSessionId: entry.activeMemberSessionId,
  }))
  const sessionById = new Map(sessions.map((session) => [session.id, session]))

  return deriveFoldersFromSessions(registryFolders, sessions)
    .map((folder) => {
      const memberSessionIds = folder.memberSessionIds.filter(
        (memberId) => sessionById.get(memberId)?.folderId === folder.id
      )
      const archivedMembers = normalizeArchivedFolderMembers(
        folder.archivedMembers,
        memberSessionIds
      )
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
    .filter((folder) => !isEmpty(folder.memberSessionIds))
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
  workspaceAutoApprovalNotice?: LooseOptional<ProjectAutoApprovalNotice>
  conversationCards?: unknown
  stickyDockItems?: unknown
  /**
   * 2026-08-06 evidence 流协议链下线前的运行态账本。存量存档里可能有这个键（值恒为 `[]`
   * ——采集面从未产出过任何一条），读时整个丢弃，不进运行态也不再写回。
   */
  evidenceLedger?: unknown
}

function sanitizeConversationCards(raw: unknown): ConversationCardItem[] {
  if (!isArray(raw)) return []

  const next: ConversationCardItem[] = []
  for (const item of raw) {
    if (!item || !isObject(item)) {
      continue
    }
    const rec = item as Record<string, unknown>
    if (rec.kind === 'project-auto-approval' && isString(rec.id) && rec.notice) {
      const notice = rec.notice as ProjectAutoApprovalNotice
      if (isString(notice.id) && isString(notice.path)) {
        next.push({
          kind: 'project-auto-approval',
          id: rec.id,
          createdAt: isNumber(rec.createdAt) ? rec.createdAt : notice.approvedAt,
          notice,
        })
      }
      continue
    }
    if (rec.kind === 'handoff-suggestion' && isString(rec.id) && rec.card) {
      const card = rec.card as UserActionCard
      if (isString(card.id) && isString(card.title)) {
        next.push({
          kind: rec.kind,
          id: rec.id,
          createdAt: isNumber(rec.createdAt) ? rec.createdAt : (card.createdAt ?? Date.now()),
          card,
        })
      }
    }
  }
  return next
}

function restoreConversationCards(raw: LegacyRuntimeSource): ConversationCardItem[] {
  let items = sanitizeConversationCards(raw.conversationCards)
  for (const legacyItem of sanitizeConversationCards(raw.stickyDockItems)) {
    if (!items.some((item) => item.id === legacyItem.id)) items.push(legacyItem)
  }
  const legacy = raw.workspaceAutoApprovalNotice
  if (
    legacy &&
    isString(legacy.id) &&
    !items.some((entry) => entry.kind === 'project-auto-approval')
  ) {
    items = [
      ...items,
      {
        kind: 'project-auto-approval',
        id: `project-auto-approval:${legacy.id}`,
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
const RuntimeContextUsageEstimateSources = new Set<RestoredRuntimeContextUsageEstimateSource>([
  'provider-request-compiler',
])
const RuntimeContextUsagePressureKinds = new Set<RestoredRuntimeContextUsagePressureKind>([
  'none',
  'tokens',
  'payload',
  'tool-schema',
  'mixed',
])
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
    // 治理状态刻意**不还原**:它是"本轮编译时的治理判决",跨重启复活一份陈旧的 handoffArmed
    // 只会让转交卡凭一条上辈子的信号布防。下一轮流事件到达时自然带上新的。
    timestamp,
  }
}

type RestoredPendingInteractionFields = Pick<
  ChatSession['runtime'],
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
  | 'awaitingConfirmationDetail'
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
    awaitingConfirmationDetail: null,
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
      awaitingConfirmationDetail: toNullable(rawRuntime.awaitingConfirmationDetail),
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
    governanceEpoch: isNumber(source.governanceEpoch)
      ? Math.max(0, Math.floor(source.governanceEpoch))
      : 0,
    snoozedAtEpoch: numberOrNull(source.snoozedAtEpoch),
    snoozedAtMessageCount: numberOrNull(source.snoozedAtMessageCount),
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
  const {
    workspaceAutoApprovalNotice: _legacy,
    stickyDockItems: _legacyStickyDockItems,
    evidenceLedger: _legacyEvidenceLedger,
    ...runtimeSpread
  } = rawRuntime as LegacyRuntimeSource & Record<string, unknown>
  const conversationCards = restoreConversationCards(rawRuntime)
  const restoredPendingInteraction = resolveRestoredPendingInteraction(rawRuntime)
  const isRunningEphemeral = rawRuntime.status === 'running' || session.isStreaming

  return {
    ...defaultRuntime,
    ...(runtimeSpread as Partial<ChatSession['runtime']>),
    conversationCards,
    usageTelemetry: isArray(rawRuntime.usageTelemetry) ? rawRuntime.usageTelemetry : [],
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
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
    awaitingConfirmationExecutionId: restoredPendingInteraction.awaitingConfirmationExecutionId,
    awaitingConfirmationMessage: restoredPendingInteraction.awaitingConfirmationMessage,
    awaitingConfirmationDetail: restoredPendingInteraction.awaitingConfirmationDetail,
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

/**
 * 归一化多根工作区快照。旧版单根 `workspaceRef`（`{kind:'git'|'unsupported'}`）无 root 路径，
 * 无法可靠还原，统一兜底为空快照（仅对话）。新版 `workspaceSnapshot.roots[{root,commitId}]` 校验后保留。
 */
function normalizeStoredWorkspaceSnapshot(value: unknown): ProjectCheckpointSnapshot {
  if (!isObject(value)) return { roots: [] }
  const rawRoots = (value as { roots?: unknown }).roots
  if (!isArray(rawRoots)) return { roots: [] }
  const roots = rawRoots
    .map((entry): Nullable<ProjectCheckpointSnapshot['roots'][number]> => {
      if (!isObject(entry)) return null
      const root = (entry as { root?: unknown }).root
      const commitId = (entry as { commitId?: unknown }).commitId
      if (isNonBlankString(root) && isNonBlankString(commitId)) return { root, commitId }
      return null
    })
    .filter((entry): entry is ProjectCheckpointSnapshot['roots'][number] => isPresent(entry))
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
    // 缺席即缺席，**不要**回落到 messageCount：它会被 run 结束推进，回退选点拿它当捕获边界会
    // 多退一轮。旧数据没有这个字段是事实，回退侧据此降级（见 selectRestorableCheckpoint）。
    captureMessageCount: isNumber(candidate.captureMessageCount)
      ? Math.max(0, candidate.captureMessageCount)
      : undefined,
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

function extractFirstProjectAutoApprovalNotice(
  messages: ChatSession['messages']
): Nullable<ProjectAutoApprovalNotice> {
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'project-auto-approval') return block.notice
    }
  }
  return null
}

/**
 * 历史会话可能把 auto-approval 存在 assistant blocks 中；统一到正文卡片队列，并剥离消息。
 */
function liftProjectAutoApprovalNoticeFromMessages(session: ChatSession): ChatSession {
  const lifted = extractFirstProjectAutoApprovalNotice(session.messages)
  const nextMessages = session.messages.map((message) => ({
    ...message,
    blocks: message.blocks.filter((block) => block.type !== 'project-auto-approval'),
  }))

  const hasWorkspaceCard = session.runtime.conversationCards.some(
    (item) => item.kind === 'project-auto-approval'
  )

  if (hasWorkspaceCard)
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

  if (!lifted)
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }

  const notice = lifted

  return {
    ...session,
    messages: nextMessages,
    runtime: {
      ...session.runtime,
      conversationCards: [
        ...session.runtime.conversationCards,
        {
          kind: 'project-auto-approval',
          id: `project-auto-approval:${notice.id}`,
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
      if (isConversationTurnInputMessage(allMessages[i])) {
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
    kind?: unknown
    thinkingDepth?: unknown
    toolSurfaceProfile?: unknown
    permissionApprovalMode?: unknown
    webSearchEnabled?: unknown
    autoMemoryEnabled?: unknown
    workspaceSandboxEnabled?: unknown
    runProfile?: unknown
  }
  // 注：存量磁盘会话里的 `kind` 死轴（历史上区分 chat/dev，dev 已随开发工作台整体移除）
  // 在这里被**读时丢弃**（不迁移文件）：显式拆出丢弃，不能只靠停用断言器——
  // 剩余字段是 `...storedSessionFields` 原样透传，断言器不再产出 kind 不代表磁盘上的
  // 原始值不会经这条 rest-spread 直接漏回运行态。
  const {
    kind: _legacyKind,
    thinkingDepth: _legacyThinkingDepth,
    toolSurfaceProfile: _legacyToolSurfaceProfile,
    permissionApprovalMode: _legacyPermissionApprovalMode,
    webSearchEnabled: _legacyWebSearchEnabled,
    autoMemoryEnabled: _legacyAutoMemoryEnabled,
    workspaceSandboxEnabled: _legacyProjectSandboxEnabled,
    runProfile: _legacyRunProfile,
    ...storedSessionFields
  } = storedWithLegacyFields

  const { scope: resolvedLegacyScope, ...resolvedStoredSessionFieldsRaw } =
    resolveStoredChatSessionFields({
      goalMode: stored.goalMode,
      executionModes: stored.executionModes,
      scope: stored.space,
      pureChatMode: stored.pureChatMode,
      promptFeatures: stored.promptFeatures,
    })
  // 内核那层的归一是**不透明**的（只去重去空白，不认识具体 feature）。已退役的 feature id
  // （2026-08-05 处决的 `proposal`）会原样从磁盘活回会话粘性，被 hook send 的「省略字段回落
  // session 默认」一路送回内核。读入口按 Desktop 目录再剥一次，存量会话自愈。
  // 模式轴读入：内核已把 `executionModes` / 旧 `promptFeatures:['plan']` / 旧 `goalMode`
  // 折算成规范数组，这里投影回 renderer 的两个布尔（存量会话迁移在此闭环，不写回磁盘）。
  const { executionModes: restoredExecutionModes, ...resolvedStoredSessionFieldsWithoutModes } =
    resolvedStoredSessionFieldsRaw
  const resolvedStoredSessionFields = {
    ...resolvedStoredSessionFieldsWithoutModes,
    goalMode: restoredExecutionModes.includes('goal'),
    planMode: restoredExecutionModes.includes('plan'),
    promptFeatures: filterDesktopPromptFeaturesForScope(
      resolvedStoredSessionFieldsWithoutModes.promptFeatures,
      resolveWorkspaceSpaceKind(resolvedLegacyScope)
    ),
  }
  const restoredConversationBackend = restoreConversationBackend(stored)
  const restored = liftProjectAutoApprovalNoticeFromMessages(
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
    // 执行模式轴按**规范形态**落盘（`executionModes: ExecutionModeId[]`），不落 renderer 的
    // 两个布尔：磁盘是跨版本契约面，那里只该有一种形状。`goalMode` 仍随 `stored` 一起写出，
    // 刻意保留——降级回旧版本时它是唯一读得懂的模式信息，且读入侧对两者取并集（幂等）。
    planMode: _planMode,
    thinkingDepth: _thinkingDepth,
    toolSurfaceProfile: _toolSurfaceProfile,
    permissionApprovalMode: _legacyPermissionApprovalMode,
    webSearchEnabled: _legacyWebSearchEnabled,
    autoMemoryEnabled: _legacyAutoMemoryEnabled,
    workspaceSandboxEnabled: _legacyProjectSandboxEnabled,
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
  return JSON.stringify({
    ...stored,
    executionModes: toStoredExecutionModes(session),
  })
}

/** renderer 的两个模式布尔 → 内核规范形态（归一后顺序稳定，落盘字节不抖）。 */
function toStoredExecutionModes(session: ChatSession): ExecutionModeId[] {
  return normalizeExecutionModes([
    ...(session.goalMode ? ['goal'] : []),
    ...(session.planMode ? ['plan'] : []),
  ])
}

function branchTimelineKey(branchId: string): string {
  return `branch:${branchId}`
}

function pushTimeline(
  timelines: ChatSessionStateTimelineSnapshot[],
  key: string,
  messages: ChatMessage[],
  messagePaging: LooseOptional<ChatMessagePaging>,
  truncateToTotalCount?: LooseOptional<number>
): void {
  timelines.push(
    createDesktopChatTimelineSnapshot(
      key,
      messages,
      toNullable(messagePaging),
      truncateToTotalCount
    )
  )
}

export function canSelectSessionWorkspaceContext(folderId: LooseOptional<string>): boolean {
  return !!toNullable(folderId?.trim())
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
  // 绑定属于工作区，folder 只是容器：跨 folder 拖动**允许**，绑定跟着这个成员走
  // （2026-08-07 下沉判决）。唯一仍然拦的是**存量 folder 级绑定**——那时的语义是「全员共用」，
  // 把一个成员拖进/拖出这种 folder 会静默改变它的执行体，所以两边的 folder 级绑定必须一致。
  if (
    JSON.stringify(sourceFolder.executionBinding) !== JSON.stringify(targetFolder.executionBinding)
  )
    return state
  const movingBinding = sourceFolder.memberExecutionBindings.find(
    (binding) => binding.memberSessionId === memberSessionId
  )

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
        // 绑定随成员离开源 folder；留在这里就成了指向别人成员的孤儿记录。
        memberExecutionBindings: folder.memberExecutionBindings.filter(
          (binding) => binding.memberSessionId !== memberSessionId
        ),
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
        memberExecutionBindings: movingBinding
          ? [
              ...folder.memberExecutionBindings.filter(
                (binding) => binding.memberSessionId !== memberSessionId
              ),
              movingBinding,
            ]
          : folder.memberExecutionBindings,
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
  }
}

/**
 * # 归档的两条轴（`folder.archivedAt` / `folder.archivedMembers`）**正交**
 *
 * 「整条对话归档」与「对话内某个工作区归档」是两件独立的事，各自只读写自己那一格，
 * 任何一侧都**不许改写另一侧**。
 *
 * 上一版不是这样：恢复单个成员时若 folder 处于归档态，会清空 `archivedAt` 并把**其余每个成员**
 * 补写成一条独立成员归档——归档一条含 3 个工作区的对话、只恢复其中 1 个，另外 2 个就散成独立
 * 归档条目，此后再没有任何操作能把它们当作一个整体恢复（folder 级恢复按钮只在整条已归档时渲染）。
 * 那是一次**不可逆的语义降解**，且界面上没有任何提示说这次点击改写了整条对话的归档态。
 *
 * 正交之后两轴可以共存：一条已归档的对话里仍可以有单独归档的成员，folder 恢复后它们照旧
 * 保持归档。存量盘上的两种形状（含上一版降解出来的那种）都是合法取值，读回来按语义解释即可，
 * 不做文件迁移。
 *
 * **唯一的例外**是 `restoreSingleMemberFromArchivedFolderInChatState`——用户在归档页明确表达
 * 「整条已归档的对话里我只要这一个工作区回来」时，两格必须一起写才自洽。它被单独拎成一个具名
 * 函数、且要求调用方先向用户说明代价，正是为了这次改写有名有姓，而不是藏在恢复单个成员的路径里。
 */

/** 归档只改变 folder 可见性；成员会话、消息、工作区快照与成员归档轴全部保留。 */
export function archiveFolderInChatState(
  state: ChatState,
  folderId: string,
  archivedAt = Date.now()
): ChatState {
  const target = state.folders.find((folder) => folder.id === folderId)
  if (!target || isPresent(target.archivedAt)) return state

  // `isPinned` 不清：置顶是用户对这条对话的排序意图，归档只是把它移出列表。清掉等于让
  // 「归档→恢复」变成有损往返（恢复回来置顶没了），而置顶在归档区本就不参与任何排序。
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, archivedAt, updatedAt: archivedAt } : folder
    ),
    activeFolderId: state.activeFolderId === folderId ? '' : state.activeFolderId,
  }
}

/** 取消归档后恢复到原列表，但不抢占用户当前正在查看的会话。成员归档轴原样保留。 */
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

/**
 * 单独归档一个工作区成员；folder 的归档态与其他成员保持不变。
 *
 * 不看 `folder.archivedAt`：两轴正交，归档 folder 里再单独归档一个成员是合法组合
 * （folder 恢复后该成员仍归档）。此处曾在 folder 已归档时直接 return，与恢复方向不对称。
 */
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
 * 恢复单个工作区成员——**只**把它从 `archivedMembers` 里摘掉。
 *
 * folder 的归档态一格都不碰：整条对话要回来就点 folder 级恢复，那是另一条轴上的另一次点击。
 * 没有对应成员归档记录时原样返回（不再借 `folder.archivedAt` 编一条出来）。
 * 除非当前没有可见成员，否则不改变活跃工作区。
 */
export function unarchiveFolderMemberInChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder || !folder.memberSessionIds.includes(memberSessionId)) return state
  if (!findArchivedFolderMember(folder, memberSessionId)) return state

  const restoredAt = Date.now()
  const archivedMembers = folder.archivedMembers.filter(
    (entry) => entry.memberSessionId !== memberSessionId
  )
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
            archivedMembers,
            activeMemberSessionId,
            updatedAt: restoredAt,
          }
        : entry
    ),
  }
}

/**
 * 从一条**整体已归档**的对话里只恢复一个工作区。
 *
 * 两轴正交不等于 folder 轴里的成员只能只读：整条归档时每个工作区仍是一个可单独处置的实体，
 * 用户在归档页点某个工作区的「取消归档」，意思只能是「只要这一个回来」。落到两轴上唯一自洽的
 * 写法就是：folder 轴解除归档 + 其余成员各补一条成员归档记录，时间戳沿用 folder 原本的
 * `archivedAt`（不盖成 now——那是伪造归档时间）。
 *
 * 所以这是**唯一**允许同时写两格的函数，代价必须在界面上讲明白：调用方在 folder 有多个成员时
 * 必须先向用户说明其余工作区会转成单独归档。它们之后照旧能在「对话内已归档的工作区」里逐个
 * 恢复——不是不可逆，只是不再作为一个整体恢复。要整体恢复就点 folder 级的那颗按钮。
 */
export function restoreSingleMemberFromArchivedFolderInChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder || !folder.memberSessionIds.includes(memberSessionId)) return state
  const folderArchivedAt = folder.archivedAt
  if (!isPresent(folderArchivedAt)) return state

  const restoredAt = Date.now()
  const alreadyArchivedIds = new Set(folder.archivedMembers.map((entry) => entry.memberSessionId))
  const archivedMembers = [
    ...folder.archivedMembers.filter((entry) => entry.memberSessionId !== memberSessionId),
    ...folder.memberSessionIds
      .filter((id) => id !== memberSessionId && !alreadyArchivedIds.has(id))
      .map((id) => ({ memberSessionId: id, archivedAt: folderArchivedAt })),
  ]

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedAt: null,
            archivedMembers,
            activeMemberSessionId: memberSessionId,
            updatedAt: restoredAt,
          }
        : entry
    ),
  }
}

/** 永久删除单个工作区成员；最后一个成员删除后 folder 同步退役。 */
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

  if (isEmpty(memberSessionIds))
    return deleteFolderFromChatState(
      {
        ...state,
        sessions: state.sessions.filter((entry) => entry.id !== memberSessionId),
      },
      folder.id
    )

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
    activeFolderId: folder.id,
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

/** 找到 folder 内应恢复的活跃成员会话。 */
export function resolveFolderMemberSessionIdForKind(state: ChatState, folderId: string): string {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder || isPresent(folder.archivedAt)) return ''

  const preferredMemberId = folder.activeMemberSessionId
  const preferredSession = state.sessions.find(
    (session) =>
      session.id === preferredMemberId &&
      session.folderId === folder.id &&
      !isFolderMemberArchived(folder, session.id)
  )
  if (preferredSession) return preferredSession.id

  return (
    folder.memberSessionIds.find((memberId) => {
      const session = state.sessions.find((entry) => entry.id === memberId)
      return session?.folderId === folder.id && !isFolderMemberArchived(folder, memberId)
    }) ?? ''
  )
}

interface GlobalSessionKindSelection {
  folderId: string
  memberSessionId: string
}

/**
 * 找到切换到聊天会话时应激活的 folder + 成员：优先当前活跃 folder，否则取第一个
 * 未归档、能解出活跃成员的 folder。
 */
export function resolveGlobalSessionKindSelection(
  state: ChatState
): Nullable<GlobalSessionKindSelection> {
  const activeFolder = toNullable(getActiveFolder(state))
  const candidateFolders = activeFolder
    ? [activeFolder, ...state.folders.filter((folder) => folder.id !== activeFolder.id)]
    : state.folders

  for (const folder of candidateFolders) {
    if (isPresent(folder.archivedAt)) continue

    const memberSessionId = resolveFolderMemberSessionIdForKind(state, folder.id)
    if (memberSessionId) return { folderId: folder.id, memberSessionId }
  }

  return null
}

interface CreateFolderMemberSessionOptions {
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
    space: options.space,
    projectRef: options.projectRef,
    browserSiteUrl: options.browserSiteUrl,
    title: baseTitle ? dedupeFolderMemberTitle(state, folderId, baseTitle) : undefined,
  })
  return {
    ...state,
    sessions: [...state.sessions, session],
    activeFolderId: folder.id,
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
            isRootBoundSpace(session.space) &&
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
      // 成员复用按绑定语义：root 绑定空间按目录去重；其余空间（含浏览器——一个会话一个
      // 浏览器工作区，不按 URL 区分成员）folder 内已有成员即复用。
      if (isRootBoundSpace(options.space))
        return toNullable(session.rootPath?.trim()) === projectRef
      return true
    })
    if (existing) {
      // 浏览器工作区导航到新网址时，原地更新该成员的 browserSiteUrl（= 当前所在网址），而非新建成员。
      if (
        isSiteBoundSpace(options.space) &&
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
    if (isRootBoundSpace(options.space) && projectRef) {
      const unboundProjectSession = state.sessions.find(
        (session) =>
          session.folderId === folderId &&
          isRootBoundSpace(session.space) &&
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
  now: number = Date.now(),
  options: { notice?: Nullable<ChatMessage> } = {}
): Nullable<RewindSessionBeforeMessageResult> {
  // 成员即会话：直接对该成员会话回退（不再有容器内 context 维度）。
  return rewindSessionBeforeMessage(session, messageId, now, options)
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

/**
 * @param options.truncateTimelines 让本次保存**缩短**磁盘上的时间线（丢弃超出内存末尾的消息）。
 *   只有会话回退会传 true：平时的分页保存只增不减，否则一份陈旧的尾窗快照就能删掉磁盘历史。
 */
export function serializeSessionForDiskSnapshot(
  session: ChatSession,
  options: { truncateTimelines?: boolean } = {}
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
    normalizedSession.messagePaging,
    options.truncateTimelines
      ? (normalizedSession.messagePaging?.loadedFromIndex ?? 0) + normalizedSession.messages.length
      : null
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

/**
 * 严格版活跃 folder：只认 `activeFolderId` 指向的那一个，**不做**「随便挑一个没归档的」兜底。
 * `getActiveFolder` 的兜底是为了让主聊天页永远有东西渲染；判断「到底有没有选中对话」必须用这个，
 * 否则空选中态会被兜底伪装成有选中。
 */
export function getActiveFolderOrNull(state: ChatState): Nullable<ChatFolder> {
  if (!state.activeFolderId) return null

  return toNullable(state.folders.find((entry) => entry.id === state.activeFolderId))
}

/** 严格版活跃成员会话；没有选中 folder 或其成员全部归档时为 null（调用方回落占位会话）。 */
export function getActiveSessionOrNull(state: ChatState): Nullable<ChatSession> {
  const folder = getActiveFolderOrNull(state)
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
