/** 主进程磁盘协议与渲染会话模型之间的恢复、序列化边界。 */
import {
  branchTimelineKey,
  type ChatSessionStateSaveSnapshot,
  type ChatSessionStateTimelineSnapshot,
  ChatSessionStorageVersion,
  DEFAULT_ACTIVE_BRANCH_ID,
} from '@velaros/ipc'
import {
  type ChatFolderRegistrySnapshot,
  type ExecutionModeId,
  isConversationTurnInputMessage,
  normalizeExecutionModes,
} from '@velaros/ipc/protocol'

import {
  isArray,
  isBlank,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isNumber,
  isObject,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
  toNullable,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { assertWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  createDesktopChatTimelineSnapshot,
  restoreDesktopConversationMessages,
} from '@shared/conversation/DesktopChatPersistenceAdapter'
import type { ProductConversationMessage as ChatMessage } from '@shared/conversation/ProductConversation'
import { assignWorkerThreadNames } from '@/utils/chat/workerThreadIdentity.utils'

import { isAwaitingInteractionRunStatus } from '../../runtime/models/chatRuntimeLifecycle'
import type {
  ChatFolder,
  ChatMessagePaging,
  ChatSession,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
  StoredChatSession,
} from '../../runtime/models/chatTypes'
import { withSettledWorkerThreads } from '../stream/chatStreamConversationAgentState'
import {
  withoutConversationPreviews,
  withSettledScripts,
} from '../stream/chatStreamConversationMessages'

import { normalizeArchivedFolderMembers } from './chatFolderArchiveState.pure'
import { createRuntimeState } from './chatSessionFactories'
import { deriveSessionTitle } from './chatSessionMessageState'
import { normalizeStoredNextStepSuggestionCache } from './chatSessionSuggestionCache.pure'
import { createUsageLedger, usageLedgerPage } from './chatUsageLedger'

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
/** 每次向上翻页加载的消息数（实际对齐到轮次边界） */
export const MESSAGE_LOAD_CHUNK = getMessageLoadChunk()

/** 从成员会话（按 folderId 分组）派生/补全 folder 列表；磁盘恢复时把扁平成员重新归组。 */
function deriveFoldersFromSessions(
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
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    })
  }
  return [...byId.values()]
}

/**
 * 用磁盘 folder 注册表恢复 folder 列表：注册表是元数据唯一真值；
 * 注册表缺失/损坏或有成员不在表内时，回退到 deriveFoldersFromSessions 分组兜底。
 * 成员引用按实际存在的会话收敛；空 folder 只是创建工作区期间的内存草稿，不属于可恢复数据。
 *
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

function restoreConversationBackend(stored: StoredChatSession): {
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
} {
  return {
    selectedProvider: normalizeStoredChatProvider(stored.selectedProvider),
    selectedModel: (stored.selectedModel ?? '').trim(),
  }
}

/**
 * 落盘的上下文占用读回，只取当前这几项：旧版本本地估算的记录多带的账本、压力分类、治理状态不读。
 * 其中标了「附件计量未知」的那种不是可用的占用数，整条不要——下一次模型请求会带来供应方的计量。
 */
function normalizeRuntimeContextUsageEstimate(
  record: unknown
): ChatSession['runtime']['lastContextUsageEstimate'] {
  if (!isPlainObject(record) || record.mediaTokenCoverage === 'unknown') return null

  const {
    turn,
    model,
    estimatedTokens,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    percent,
    timestamp,
  } = record
  if (
    (!isNull(turn) && !isFiniteNumber(turn)) ||
    !isString(model) ||
    !isFiniteNumber(estimatedTokens) ||
    !isFiniteNumber(contextWindow) ||
    !isFiniteNumber(usableContextWindow) ||
    !isFiniteNumber(reservedOutputTokens) ||
    !isFiniteNumber(percent) ||
    !isFiniteNumber(timestamp)
  )
    return null

  const usage: NonNullable<ChatSession['runtime']['lastContextUsageEstimate']> = {
    turn,
    model,
    estimatedTokens,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    percent,
    timestamp,
  }
  if (isTrue(record.contextWindowEstimated)) usage.contextWindowEstimated = true
  return usage
}

type RestoredPendingInteractionFields = Pick<
  ChatSession['runtime'],
  | 'awaitingConfirmationId'
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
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
    awaitingConfirmationId: null,
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
  }

  if (
    rawRuntime.status === 'awaiting-confirmation' &&
    isNonBlankString(rawRuntime.awaitingConfirmationExecutionId)
  )
    return {
      restoreStatus: 'awaiting-confirmation',
      awaitingConfirmationId: toNullable(rawRuntime.awaitingConfirmationId),
      awaitingConfirmationExecutionId: rawRuntime.awaitingConfirmationExecutionId,
      awaitingConfirmationMessage: toNullable(rawRuntime.awaitingConfirmationMessage),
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

function normalizeRestoredRuntime(
  session: Pick<StoredChatSession, 'isStreaming' | 'runtime' | 'messageRunMarkers'>
): ChatSession['runtime'] {
  const rawRuntime: Partial<ChatSession['runtime']> = {
    ...(session.runtime ?? createRuntimeState()),
  }
  const settled = session.messageRunMarkers?.findLast(
    (marker) =>
      marker.startedAt === rawRuntime.lastRunStartedAt &&
      marker.timestamp === rawRuntime.lastRunFinishedAt &&
      ['completed', 'failed', 'aborted'].includes(marker.status)
  )
  // 恢复旧版本乱序回放留下的矛盾状态；只认同一次运行已持久化的终态回执。
  if (settled && (rawRuntime.status === 'running' || rawRuntime.status === 'stopping')) {
    rawRuntime.status = settled.status
    rawRuntime.teamPhase = settled.status === 'completed' ? 'completed' : null
    rawRuntime.lastError = settled.detail
  }
  const defaultRuntime = createRuntimeState()
  const restoredPendingInteraction = resolveRestoredPendingInteraction(
    rawRuntime.status === 'stopping' ? {} : rawRuntime
  )
  const isRunningEphemeral =
    rawRuntime.status === 'running' ||
    rawRuntime.status === 'stopping' ||
    (session.isStreaming && !settled)

  return {
    ...defaultRuntime,
    ...rawRuntime,
    unmatchedAppliedInputIds: [],
    pendingSubmissionId: undefined,
    pendingSubmissionStopRequested: undefined,
    lastError: isRunningEphemeral
      ? 'The previous execution disconnected before its final state was confirmed.'
      : toNullable(rawRuntime.lastError),
    usageTelemetry: createUsageLedger(
      isArray(rawRuntime.usageTelemetry) ? rawRuntime.usageTelemetry : []
    ),
    lastContextUsageEstimate: normalizeRuntimeContextUsageEstimate(
      rawRuntime.lastContextUsageEstimate
    ),
    status: restoredPendingInteraction.restoreStatus
      ? restoredPendingInteraction.restoreStatus
      : isRunningEphemeral
        ? 'failed'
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
    awaitingConfirmationId: restoredPendingInteraction.awaitingConfirmationId,
    awaitingConfirmationExecutionId: restoredPendingInteraction.awaitingConfirmationExecutionId,
    awaitingConfirmationMessage: restoredPendingInteraction.awaitingConfirmationMessage,
    awaitingInputExecutionId: restoredPendingInteraction.awaitingInputExecutionId,
    awaitingInputQuestion: restoredPendingInteraction.awaitingInputQuestion,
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
          if (!isPlainObject(entry)) return null
          return isString(entry.nodeId) && isString(entry.summary)
            ? { nodeId: entry.nodeId, summary: entry.summary }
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

  return value
    .filter((message): message is ChatMessage => {
      if (!message || !isObject(message)) return false
      const candidate = message as Partial<ChatMessage>
      return (
        isString(candidate.id) &&
        (candidate.role === 'user' || candidate.role === 'assistant') &&
        isArray(candidate.blocks) &&
        isNumber(candidate.timestamp)
      )
    })
    .map((message) => restoreDesktopConversationMessages([message])[0]!)
}

/** 读回当前封存请求摘要。 */
function normalizeStoredTurnContexts(value: unknown): ChatTurnContextSnapshot[] {
  if (!isArray(value)) return []
  return value.flatMap((entry) => {
    if (!isPlainObject(entry) || !isString(entry.id) || !isNumber(entry.timestamp)) return []
    const stored = entry as Partial<ChatTurnContextSnapshot>
    if (!stored.requestSnapshot) return []
    const context: ChatTurnContextSnapshot = {
      id: entry.id,
      timestamp: entry.timestamp,
      turn: isNumber(stored.turn) ? stored.turn : 0,
    }
    if (stored.requestSnapshot) context.requestSnapshot = stored.requestSnapshot
    return [context]
  })
}

/** 磁盘摘要与详情文件共用当前线程合同，稳定身份不能从执行卡编号推测。 */
export function restoreStoredWorkerThread(value: unknown): ChatWorkerThread {
  if (!isPlainObject(value) || !isString(value.threadId) || !isString(value.title))
    throw new AppError('VALIDATION', 'Invalid worker thread')
  if (!isNonBlankString(value.agentId))
    throw new AppError('VALIDATION', 'Invalid worker agent identity')
  const thread = value as Partial<ChatWorkerThread> & {
    threadId: string
    title: string
    agentId: string
  }
  const normalized: ChatWorkerThread = {
    threadId: thread.threadId,
    activationId: isNonBlankString(thread.activationId) ? thread.activationId : thread.threadId,
    taskId: isString(thread.taskId) ? thread.taskId : null,
    nodeId: isString(thread.nodeId) ? thread.nodeId : null,
    title: thread.title,
    agentName: isString(thread.agentName) ? thread.agentName : null,
    agentId: thread.agentId,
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
  }
  if (isNonBlankString(thread.anchorId)) normalized.anchorId = thread.anchorId
  return normalized
}

function normalizeStoredWorkerThreads(value: unknown): ChatWorkerThread[] {
  return isArray(value) ? assignWorkerThreadNames(value.map(restoreStoredWorkerThread)) : []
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

// ─── 磁盘恢复 ─────────────────────────────────────────────────────────────────

export function restoreSessionFromDisk(stored: StoredChatSession): ChatSession {
  const resolvedSpace = assertWorkspaceSpaceKind(stored.space)
  // 成员即会话：每条磁盘记录就是一个工作区固定的成员会话，无需容器内 context 隔离元数据校验。
  const interrupted =
    stored.isStreaming ||
    stored.runtime?.status === 'running' ||
    stored.runtime?.status === 'stopping'
  // 旧版本可能已结束整轮，却漏掉单张卡的终态；重开后这些卡也不能继续计时。
  const settleScripts =
    interrupted || !isAwaitingInteractionRunStatus(stored.runtime?.status ?? 'idle')
  const allMessages = withoutConversationPreviews(
    restoreDesktopConversationMessages(stored.messages ?? [])
  ).map((message) => {
    if (!settleScripts) return message
    const settled = withSettledScripts(message)
    return interrupted && settled.guidanceStatus === 'accepted'
      ? { ...settled, guidanceStatus: 'paused' as const }
      : settled
  })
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
  const storedTitle = (stored.title ?? '').trim()
  const derivedTitle = deriveSessionTitle(messages)
  const { executionModes: _executionModes, ...storedSessionFields } = stored
  const restoredExecutionModes = normalizeExecutionModes(stored.executionModes)
  const resolvedStoredSessionFields = {
    space: resolvedSpace,
    goalMode: restoredExecutionModes.includes('goal'),
    planMode: restoredExecutionModes.includes('plan'),
  }
  const restoredConversationBackend = restoreConversationBackend(stored)
  const restored = {
    ...storedSessionFields,
    ...resolvedStoredSessionFields,
    isPinned: false,
    isMemberPinned: isTrue(stored.isMemberPinned),
    sidebarOrder: null,
    title: storedTitle || derivedTitle,
    selectedProvider: restoredConversationBackend.selectedProvider,
    selectedModel: restoredConversationBackend.selectedModel,
    turnContexts: normalizeStoredTurnContexts(stored.turnContexts),
    debugIpcTrace: isArray(stored.debugIpcTrace) ? stored.debugIpcTrace : [],
    nextStepSuggestionCache: normalizeStoredNextStepSuggestionCache(stored.nextStepSuggestionCache),
    workerThreads: settleScripts
      ? withSettledWorkerThreads(normalizeStoredWorkerThreads(stored.workerThreads))
      : normalizeStoredWorkerThreads(stored.workerThreads),
    rootPath: normalizeProjectRef(stored.rootPath),
    activeBranchId: stored.activeBranchId || `main-${stored.createdAt}`,
    workspaceSourceRoot: isNonBlankString(stored.workspaceSourceRoot)
      ? stored.workspaceSourceRoot
      : null,
    isStreaming: false,
    runtime: normalizeRestoredRuntime(stored),
    messages,
    messagePaging,
    messageRunMarkers: stored.messageRunMarkers ?? [],
    trace: stored.trace ?? [],
    workspaceVersion: stored.workspaceVersion ?? 0,
  } as ChatSession
  // 成员即会话：恢复出的 restored 本身就是一个工作区固定的成员会话，无需再水化容器内 contexts。
  return restored
}

// ─── 磁盘序列化 ───────────────────────────────────────────────────────────────

export function serializeSessionForDisk(session: ChatSession): string {
  const {
    // 执行模式轴只按 `executionModes: ExecutionModeId[]` 落盘。
    goalMode: _goalMode,
    planMode: _planMode,
    // folder 级元数据唯一落盘真值是 folders.json 注册表，成员会话不再反范式落盘。
    isPinned: _folderLevelIsPinned,
    sidebarOrder: _folderLevelSidebarOrder,
    ...stored
  } = session
  return JSON.stringify({
    ...stored,
    runtime: { ...stored.runtime, usageTelemetry: usageLedgerPage(stored.runtime.usageTelemetry) },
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

function pushTimeline(
  timelines: ChatSessionStateTimelineSnapshot[],
  key: string,
  messages: ChatMessage[],
  messagePaging: LooseOptional<ChatMessagePaging>
): void {
  timelines.push(createDesktopChatTimelineSnapshot(key, messages, toNullable(messagePaging)))
}

/** 扁平会话快照：剥离内联 messages 等大字段。 */
function stripSessionSnapshotMessages(stored: Record<string, unknown>): Record<string, unknown> {
  const { workerThreads: _workerThreads, ...sessionMetadata } = stored

  return {
    ...sessionMetadata,
    messages: [],
    messagePaging: null,
  }
}

/** worker threads 直接取自该成员会话并单独存储。 */
function collectSessionWorkerThreads(session: ChatSession): Array<Record<string, unknown>> {
  return session.workerThreads.map((thread) => ({ ...thread }))
}

/** 分页保存只增不减：一份陈旧的尾窗快照不能删掉磁盘历史。 */
export function serializeSessionForDiskSnapshot(
  session: ChatSession
): ChatSessionStateSaveSnapshot {
  const normalizedSession = session
  const stored = JSON.parse(serializeSessionForDisk(normalizedSession)) as Record<string, unknown>
  const timelines: ChatSessionStateTimelineSnapshot[] = []
  const activeBranchId = normalizedSession.activeBranchId || DEFAULT_ACTIVE_BRANCH_ID
  const activeTimelineKey = branchTimelineKey(activeBranchId)

  pushTimeline(
    timelines,
    activeTimelineKey,
    normalizedSession.messages,
    normalizedSession.messagePaging
  )

  return {
    version: ChatSessionStorageVersion,
    session: stripSessionSnapshotMessages(stored),
    timelines,
    workerThreads: collectSessionWorkerThreads(normalizedSession),
  }
}
