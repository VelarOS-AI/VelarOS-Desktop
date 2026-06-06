import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { Paragraph, ScrollArea, Stack } from '@velaros/ui-foundation'

import type {
  ChatMessage,
  ChatProviderId,
  ToolCallBlock as ToolCallBlockType,
  UserActionCard as UserActionCardType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@shared/types'
import {
  SessionStickyDock,
  type SessionStickyDockItem,
  WorkspaceAutoApprovalNoticeCard,
} from '@components/business/session'
import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import { MemoryRecallGroup } from '@components/chat/conversation/cards/MemoryRecallGroup'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import {
  findLatestAssistantConversationMessage,
  findLatestConversationRecalledMemories,
} from '@components/chat/conversation/layout/ChatConversationPane.pure'
import { shouldObserveOlderMessageSentinel } from '@components/chat/conversation/layout/chatConversationScroll.pure'
import { ChatScrollNavigator } from '@components/chat/conversation/layout/ChatScrollNavigator'
import { ChatTranscript } from '@components/chat/conversation/layout/ChatTranscript'
import type { GoalCompletionActivitySummary } from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'
import { UserActionCard } from '@components/chat/conversation/tools/UserActionCard'
import { PlanToolRender } from '@components/debug/toolRenders/plan/PlanToolRender'
import type {
  ChatMessageRunMarker,
  ChatRuntimeState,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'
import { useLatest, useTimerScope, useUnmount } from '@hooks/generic'
import { getChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'
import { estimateSessionCost } from '@utils/chat/messageCostEstimate.utils'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { getPlanToolBlockSignature, isPlanToolBlockComplete } from '@utils/tool/planToolBlock.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

const LiveStatusMinVisibleMs = 900
const EmptyQueuedMessages: ChatMessage[] = []
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []
const EmptyWorkerThreads: ChatWorkerThread[] = []
const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []
const EmptyUserActionCards: UserActionCardType[] = []
const EmptyUserActionCardIds: string[] = []
const RuntimeInlineNoticeMessage = {
  id: 'runtime-inline-notice',
  role: 'assistant',
  blocks: [],
  timestamp: 0,
} satisfies ChatMessage
type RuntimeUsageTelemetryEntry = ChatRuntimeState['usageTelemetry'][number]

function getEmptyRuntimeCostContexts(): ChatTurnContextSnapshot[] {
  return EmptyRuntimeCostContexts
}

function isRuntimeTimestamp(value: LooseOptional<number>): value is number {
  return isFiniteNumber(value) && value >= 0
}

function filterUsageTelemetryByRunWindow(
  entries: ChatRuntimeState['usageTelemetry'],
  startedAt: Nullable<number>,
  finishedAt: Nullable<number>
): ChatRuntimeState['usageTelemetry'] {
  if (!isRuntimeTimestamp(startedAt)) return entries

  return entries.filter((entry) => {
    if (!isRuntimeTimestamp(entry.timestamp)) return true
    if (entry.timestamp < startedAt) return false
    if (isRuntimeTimestamp(finishedAt) && entry.timestamp > finishedAt) return false

    return true
  })
}

function readUsageEntryTotalTokens(entry: RuntimeUsageTelemetryEntry): Nullable<number> {
  if (isFiniteNumber(entry.totalTokens)) return Math.max(0, entry.totalTokens)

  const inputTokens = isFiniteNumber(entry.inputTokens) ? entry.inputTokens : null
  const outputTokens = isFiniteNumber(entry.outputTokens) ? entry.outputTokens : null
  if (!isPresent(inputTokens) && !isPresent(outputTokens)) return null

  return Math.max(0, inputTokens ?? 0) + Math.max(0, outputTokens ?? 0)
}

function sumUsageTelemetryTotalTokens(
  entries: ChatRuntimeState['usageTelemetry']
): Nullable<number> {
  let total = 0
  let hasTokenUsage = false

  entries.forEach((entry) => {
    const entryTokens = readUsageEntryTotalTokens(entry)
    if (!isPresent(entryTokens)) return

    total += entryTokens
    hasTokenUsage = true
  })

  return hasTokenUsage ? total : null
}

function sumUsageTelemetryReportedCostUsd(
  entries: ChatRuntimeState['usageTelemetry']
): Nullable<number> {
  let total = 0
  let hasReportedCost = false

  entries.forEach((entry) => {
    if (!isFiniteNumber(entry.costUsd)) return

    total += Math.max(0, entry.costUsd)
    hasReportedCost = true
  })

  return hasReportedCost ? total : null
}

function getRuntimeCostContextsForTurn(
  turnContexts: ChatTurnContextSnapshot[],
  maxTurn: Nullable<number>
): ChatTurnContextSnapshot[] {
  if (!isPresent(maxTurn)) return turnContexts

  for (let index = 0; index < turnContexts.length; index += 1) {
    const context = turnContexts[index]
    if (context && context.turn > maxTurn)
      return turnContexts.filter((item) => item.turn <= maxTurn)
  }

  return turnContexts
}

export interface ChatConversationState {
  sessionId: string
  messages: ChatMessage[]
  queuedMessages?: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  turnContexts?: ChatTurnContextSnapshot[]
  workerThreads?: ChatWorkerThread[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  streamingAssistantMessageId?: string
  hasStreamingThinkingBlock: boolean
  liveTraceSummary?: string
  runningLabel: string
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceSourceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  /** 是否还有更早的消息可以加载（分页） */
  hasOlderMessages?: boolean
  /** 正在加载更早消息 */
  isLoadingOlderMessages?: boolean
  /** 触发向上翻页加载 */
  onLoadOlderMessages?: () => void
}

export interface ChatConversationDvdAction {
  label: string
  disabled?: boolean
  onPlay: (messageId: string) => void | Promise<void>
}

export interface ChatConversationPaneProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  conversation: ChatConversationState
  /** 对话代际刷新键：仅用于 remount 消息区，避免连带卸载输入区（如分支面板）。 */
  conversationRefreshKey?: number
  composer: ReactNode
  preflightUserActionCard?: LooseOptional<UserActionCardType>
  scrollRef: React.RefObject<Nullable<HTMLDivElement>>
  streamSlot?: ReactNode
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onCreateSessionBranch?: (name: string) => Promise<void>
  onResolveConfirmation?: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: { userActionCardResults?: UserActionCardResult[] }
  ) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onDismissStickyDockItem?: (itemId: string) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
  getDvdAction?: (message: ChatMessage) => LooseOptional<ChatConversationDvdAction>
}

function normalizeLiveStatusText(value: string | undefined): string | undefined {
  const normalized = value?.trim()
  return optionalWhen(normalized && !normalized.isEmpty, normalized)
}

function useQueuedLiveStatusText(
  value: string | undefined,
  enabled: boolean,
  resetKey: string
): string | undefined {
  const nextValue = normalizeLiveStatusText(value)
  const [displayValue, setDisplayValue] = useState(nextValue)
  const displayValueRef = useRef(nextValue)
  const lastChangeAtRef = useRef(Date.now())
  const queueRef = useRef<Array<string | undefined>>([])
  const timers = useTimerScope('useQueuedLiveStatusText')
  const timerRef = useRef<TimerLease>(null)
  const enabledLatest = useLatest(enabled)

  const clearTimer = useCallback((): void => {
    if (!isPresent(timerRef.current)) return

    timerRef.current.cancel()
    timerRef.current = null
  }, [])

  const flushQueue = useCallback((): void => {
    clearTimer()

    if (!enabledLatest.current || queueRef.current.isEmpty) return

    const elapsed = Date.now() - lastChangeAtRef.current
    const delay = !isPresent(displayValueRef.current)
      ? 0
      : Math.max(0, LiveStatusMinVisibleMs - elapsed)
    if (delay > 0) {
      timerRef.current = timers.after(delay, flushQueue, { label: 'chat.liveStatus.flush' })
      return
    }

    let queuedValue = queueRef.current.shift()
    while (!queueRef.current.isEmpty && Object.is(queuedValue, displayValueRef.current)) {
      queuedValue = queueRef.current.shift()
    }

    if (!Object.is(queuedValue, displayValueRef.current)) {
      displayValueRef.current = queuedValue
      lastChangeAtRef.current = Date.now()
      setDisplayValue(queuedValue)
    }

    if (!queueRef.current.isEmpty) {
      timerRef.current = timers.after(LiveStatusMinVisibleMs, flushQueue, {
        label: 'chat.liveStatus.minVisible',
      })
    }
  }, [clearTimer, timers])

  useEffect(() => {
    clearTimer()
    queueRef.current = []
    displayValueRef.current = nextValue
    lastChangeAtRef.current = Date.now()
    setDisplayValue(nextValue)
  }, [clearTimer, resetKey])

  useEffect(() => {
    if (enabled) {
      flushQueue()
      return
    }

    clearTimer()
    queueRef.current = []
    displayValueRef.current = nextValue
    lastChangeAtRef.current = Date.now()
    setDisplayValue(nextValue)
  }, [clearTimer, enabled, flushQueue, nextValue])

  useEffect(() => {
    if (!enabled) return

    if (Object.is(nextValue, displayValueRef.current) && queueRef.current.isEmpty) return

    const hasQueuedValue = !queueRef.current.isEmpty
    const lastQueuedValue = optionalWhen(hasQueuedValue, queueRef.current.last)

    if (!hasQueuedValue || !Object.is(nextValue, lastQueuedValue)) {
      queueRef.current.push(nextValue)
    }

    flushQueue()
  }, [enabled, flushQueue, nextValue])

  useUnmount(clearTimer)

  return displayValue
}

function getLatestPlanToolBlock(messages: ChatMessage[]): Nullable<ToolCallBlockType> {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]

    if (message.role !== 'assistant') {
      continue
    }

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]

      if (block.type === 'tool-call' && block.toolName === 'update_plan') return block
    }
  }

  return null
}

function formatWorkerThreadTarget(thread: ChatWorkerThread): Nullable<string> {
  const target = thread.workspaceTarget
  if (!target) return null

  switch (target.kind) {
    case 'project':
    case 'session': {
      const rootPath = target.rootPath?.trim()
      if (!rootPath) return target.kind === 'project' ? 'project' : 'session'

      const parts = rootPath.split(/[\\/]/).filter((value) => !!value)
      return parts[parts.length - 1] ?? rootPath
    }
    case 'browser-site':
      return target.browserUrl?.trim() || 'browser'
    default:
      return 'system'
  }
}

function getWorkerThreadStatusLabel(
  thread: ChatWorkerThread,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (thread.status) {
    case 'completed':
      return t('chat.workerThreadCompleted')
    case 'failed':
      return t('chat.workerThreadFailed')
    case 'aborted':
      return t('chat.workerThreadAborted')
    case 'awaiting_confirmation':
    case 'awaiting_input':
    case 'pending':
      return t('chat.workerThreadPending')
    default:
      return t('chat.workerThreadRunning')
  }
}

function isWorkerThreadActive(thread: ChatWorkerThread): boolean {
  return thread.status !== 'completed' && thread.status !== 'failed' && thread.status !== 'aborted'
}

function WorkerThreadStatusText({ thread }: { thread: ChatWorkerThread }): ReactElement {
  const { t } = useI18n()

  return <>{getWorkerThreadStatusLabel(thread, t)}</>
}

function formatWorkerThreadList(
  label: string,
  items: readonly string[],
  emptyLabel: string
): string {
  if ((items as string[]).isEmpty) return `${label}: ${emptyLabel}`

  return [label, ...items.map((item) => `- ${item}`)].join('\n')
}

function createWorkerThreadMessages(
  thread: ChatWorkerThread,
  t: ReturnType<typeof useI18n>['t']
): ChatMessage[] {
  const dag = thread.dag
  const dependencyLines =
    dag && !dag.dependencySummaries.isEmpty
      ? dag.dependencySummaries.map((entry) => `${entry.nodeId}: ${entry.summary}`)
      : (dag?.dependencies ?? [])
  const coordinatorText = [
    `${t('chat.workerThreadCoordinatorRole')}: ${thread.title}`,
    thread.summary?.trim() ? thread.summary.trim() : null,
    dag
      ? [
          formatWorkerThreadList(
            t('chat.workerThreadInputs'),
            dag.inputs,
            t('chat.workerThreadNoItems')
          ),
          formatWorkerThreadList(
            t('chat.workerThreadDependencies'),
            dependencyLines,
            t('chat.workerThreadNoItems')
          ),
          formatWorkerThreadList(
            t('chat.workerThreadExpectedOutputs'),
            dag.expectedOutputs,
            t('chat.workerThreadNoItems')
          ),
        ].join('\n\n')
      : null,
  ]
    .filter((line): line is string => !!line)
    .join('\n\n')

  const workerText = thread.error
    ? `${t('chat.workerThreadWorkerRole')}: ${t('chat.workerThreadFailed')}\n\n${thread.error}`
    : thread.output?.trim() ||
      thread.dag?.latestSummary?.trim() ||
      thread.summary?.trim() ||
      t('chat.workerThreadWaitingForOutput')

  return [
    {
      id: `${thread.threadId}:coordinator`,
      role: 'user',
      blocks: [{ type: 'text', text: coordinatorText }],
      timestamp: thread.startedAt,
    },
    {
      id: `${thread.threadId}:worker`,
      role: 'assistant',
      blocks: [
        {
          type: 'text',
          text: workerText,
          tone: thread.error ? 'error' : 'default',
        },
      ],
      timestamp: thread.updatedAt,
    },
  ]
}

type WorkerThreadLayoutKind = 'single' | 'two' | 'three' | 'grid'

interface WorkerThreadDagViewModel {
  dagThreads: ChatWorkerThread[]
  threadIndexById: ReadonlyMap<string, number>
}

function resolveWorkerThreadLayoutKind(count: number): WorkerThreadLayoutKind {
  switch (count) {
    case 0:
    case 1:
      return 'single'
    case 2:
      return 'two'
    case 3:
      return 'three'
    default:
      return 'grid'
  }
}

function formatWorkerThreadDagList(items: readonly string[], emptyLabel: string): string {
  return !items.isEmpty ? items.join(', ') : emptyLabel
}

function WorkerThreadDagView({ threads }: { threads: ChatWorkerThread[] }): Nullable<ReactElement> {
  const { t } = useI18n()
  const { dagThreads, threadIndexById } = useMemo<WorkerThreadDagViewModel>(() => {
    const dagThreads: ChatWorkerThread[] = []
    const threadIndexById = new Map<string, number>()

    threads.forEach((thread, index) => {
      threadIndexById.set(thread.threadId, index)
      if (thread.dag) dagThreads.push(thread)
    })

    return {
      dagThreads,
      threadIndexById,
    }
  }, [threads])

  if (dagThreads.isEmpty) return null

  return (
    <div className={styles.workerThreadDagView}>
      <div className={styles.workerThreadDagTitle}>{t('chat.workerThreadDagTitle')}</div>
      <div className={styles.workerThreadDagNodes}>
        {dagThreads.map((thread) => {
          const threadIndex = threadIndexById.get(thread.threadId) ?? 0
          const displayName = formatWorkerThreadDisplayName(thread, Math.max(threadIndex, 0), t)
          const dependencies = thread.dag?.dependencies ?? []
          const inputs = thread.dag?.inputs ?? []
          const expectedOutputs = thread.dag?.expectedOutputs ?? []
          const dependencySummaries =
            thread.dag?.dependencySummaries.map(
              (summary) => `${summary.nodeId}: ${summary.summary}`
            ) ?? []
          const isCompleted = thread.status === 'completed'
          const isFailed = thread.status === 'failed'
          return (
            <div
              key={`dag:${thread.threadId}`}
              className={cx(
                'workerThreadDagNode',
                isCompleted && 'workerThreadDagNodeCompleted',
                isFailed && 'workerThreadDagNodeFailed'
              )}
            >
              <div className={styles.workerThreadDagNodeHeader}>
                <span className={styles.workerThreadDagNodeTitle}>{displayName}</span>
                <span className={styles.workerThreadDagNodeStatus}>
                  <WorkerThreadStatusText thread={thread} />
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagDependsOn')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(dependencies, t('chat.workerThreadDagNoDependencies'))}
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagInputs')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(inputs, t('chat.workerThreadDagEmptyValue'))}
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagOutputs')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(expectedOutputs, t('chat.workerThreadDagEmptyValue'))}
                </span>
              </div>
              {!dependencySummaries.isEmpty ? (
                <div className={styles.workerThreadDagNodeDetail}>
                  <span className={styles.workerThreadDagNodeLabel}>
                    {t('chat.workerThreadDagUpstream')}
                  </span>
                  <span className={styles.workerThreadDagNodeValue}>
                    {dependencySummaries.join(', ')}
                  </span>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function WorkerThreadPanel({
  threads,
  sessionId,
  variant,
  activeWorkspaceRoot,
  workspaceRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
}: {
  threads: ChatWorkerThread[]
  sessionId: string
  variant?: 'default' | 'side'
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}): Nullable<ReactElement> {
  const { t } = useI18n()

  if (threads.length === 0) return null
  const layoutKind = resolveWorkerThreadLayoutKind(threads.length)
  const shouldScrollThreadBody = layoutKind === 'three' || layoutKind === 'grid'
  const activeThreadIndex = threads.findIndex(isWorkerThreadActive)
  const focusThreadIndex = activeThreadIndex >= 0 ? activeThreadIndex : threads.length - 1
  const focusThread = threads[focusThreadIndex]
  const focusThreadLabel = t('chat.workerThreadActivityLabel', {
    name: formatWorkerThreadDisplayName(focusThread, focusThreadIndex, t),
    status: getWorkerThreadStatusLabel(focusThread, t),
  })
  const groupLabel = t('chat.workerThreadsGroupLabel', {
    title: t('chat.workerThreadsGroupTitle'),
    count: threads.length,
    current: focusThreadLabel,
  })

  return (
    <section
      className={cx(
        'workerThreadPanel',
        variant === 'side' && 'workerThreadPanelSide',
        layoutKind === 'single' && 'workerThreadPanelSingle',
        layoutKind === 'two' && 'workerThreadPanelTwo',
        layoutKind === 'three' && 'workerThreadPanelThree',
        layoutKind === 'grid' && 'workerThreadPanelGrid'
      )}
      aria-label={t('chat.workerThreadsRegionAriaLabel')}
    >
      <ToolActivityDisclosure
        defaultExpanded
        isRunning={threads.some(isWorkerThreadActive)}
        label={groupLabel}
      >
        <div className={styles.workerThreadPanelViewport}>
          <WorkerThreadDagView threads={threads} />
          <div
            className={cx(
              'workerThreadList',
              layoutKind === 'single' && 'workerThreadListSingle',
              layoutKind === 'two' && 'workerThreadListTwo',
              layoutKind === 'three' && 'workerThreadListThree',
              layoutKind === 'grid' && 'workerThreadListGrid'
            )}
          >
            {threads.map((thread, index) => {
              const targetLabel = formatWorkerThreadTarget(thread)
              const threadMessages = !thread.messages.isEmpty
                ? thread.messages
                : createWorkerThreadMessages(thread, t)
              const displayName = formatWorkerThreadDisplayName(thread, index, t)
              const statusLabel = getWorkerThreadStatusLabel(thread, t)
              const metaLabel = [thread.title, targetLabel]
                .filter((value): value is string => !!value)
                .join(' · ')
              const activityLabel = metaLabel
                ? t('chat.workerThreadActivityLabelWithMeta', {
                    name: displayName,
                    status: statusLabel,
                    meta: metaLabel,
                  })
                : t('chat.workerThreadActivityLabel', {
                    name: displayName,
                    status: statusLabel,
                  })

              return (
                <article
                  key={thread.threadId}
                  className={cx(
                    'workerThreadItem',
                    shouldScrollThreadBody && 'workerThreadItemScrollable'
                  )}
                >
                  <ToolActivityDisclosure
                    defaultExpanded
                    isRunning={isWorkerThreadActive(thread)}
                    label={activityLabel}
                  >
                    {metaLabel ? (
                      <div className={styles.workerThreadBodyMeta}>{metaLabel}</div>
                    ) : null}
                    <div
                      className={cx(
                        'workerThreadNestedChat',
                        shouldScrollThreadBody && 'workerThreadNestedChatScrollable'
                      )}
                    >
                      <ChatTranscript
                        messages={threadMessages}
                        sessionId={`${sessionId}:${thread.threadId}`}
                        showToolDetails
                        activeWorkspaceRoot={activeWorkspaceRoot}
                        workspaceRoots={workspaceRoots}
                        billingModel={null}
                        getRuntimeCostContexts={getEmptyRuntimeCostContexts}
                        onOpenBrowserLink={onOpenBrowserLink}
                        onOpenFileChange={onOpenFileChange}
                        onReviewFileChanges={onReviewFileChanges}
                        canRewindToMessage={false}
                      />
                    </div>
                  </ToolActivityDisclosure>
                </article>
              )
            })}
          </div>
        </div>
      </ToolActivityDisclosure>
    </section>
  )
}

export function ChatConversationPane({
  browserScreenshotDisplayMode = 'original',
  conversation,
  conversationRefreshKey,
  composer,
  preflightUserActionCard,
  scrollRef,
  streamSlot,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  onCreateSessionBranch,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
  onTranslateThinkingBlock,
  onDismissStickyDockItem,
  onResolvePreflightUserActionCard,
  getDvdAction,
}: ChatConversationPaneProps): ReactElement {
  const { t } = useI18n()
  const initialBottomScrollTimers = useTimerScope('ChatConversationPane.initialBottomScroll')
  const objectAssemblySource524 = conversation
  const {
    sessionId,
    messages,
    queuedMessages = EmptyQueuedMessages,
    messageRunMarkers,
    turnContexts = EmptyRuntimeCostContexts,
    workerThreads = EmptyWorkerThreads,
    runtime,
    isStreaming,
    streamingAssistantMessageId,
    hasStreamingThinkingBlock,
  } = objectAssemblySource524
  const {
    liveTraceSummary,
    runningLabel,
    activeWorkspaceRoot,
    workspaceSourceRoot,
    workspaceRoots = EmptyWorkspaceRoots,
    billingModel = null,
    hasOlderMessages = false,
    isLoadingOlderMessages = false,
    onLoadOlderMessages,
  } = objectAssemblySource524

  // ── 向上翻页哨兵 (IntersectionObserver) ──────────────────────────────
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null)
  const initialBottomScrollKey = `${sessionId}:${conversationRefreshKey ?? ''}`
  const [initialBottomScrollState, setInitialBottomScrollState] = useState({
    key: initialBottomScrollKey,
    settled: false,
  })
  const initialBottomScrollSettled =
    initialBottomScrollState.key === initialBottomScrollKey && initialBottomScrollState.settled
  const isLoadingOlderLatest = useLatest(isLoadingOlderMessages)
  const onLoadOlderLatest = useLatest(onLoadOlderMessages)
  const canTriggerOlderLoad = shouldObserveOlderMessageSentinel({
    hasOlderMessages,
    hasLoadHandler: !!onLoadOlderMessages,
    initialBottomScrollSettled,
  })

  useLayoutEffect(() => {
    setInitialBottomScrollState({ key: initialBottomScrollKey, settled: false })

    const frame = initialBottomScrollTimers.nextFrame(() => {
      setInitialBottomScrollState({ key: initialBottomScrollKey, settled: true })
    })

    return () => {
      frame.cancel()
    }
  }, [initialBottomScrollKey, initialBottomScrollTimers])

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current
    if (!sentinel || !canTriggerOlderLoad) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isLoadingOlderLatest.current) {
          onLoadOlderLatest.current?.()
        }
      },
      {
        // 用滚动容器作为 root，这里用 null （viewport）即可因为 ScrollArea 自己是 overflow
        threshold: 0,
        rootMargin: '200px 0px 0px 0px', // 满屏前 200px 即触发
      }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [canTriggerOlderLoad, isLoadingOlderLatest, onLoadOlderLatest])
  const displayedLiveTraceSummary = useQueuedLiveStatusText(
    liveTraceSummary,
    isStreaming || runtime.status === 'running',
    sessionId
  )

  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const shouldRenderAwaitingInputCard = isAwaitingInput && !!onSubmitInput
  const activeUserActionCards = useMemo(() => {
    if (!isAwaitingConfirmation) return EmptyUserActionCards

    const cards: UserActionCardType[] = []
    for (const card of runtime.awaitingConfirmationUserActionCards) {
      if (card.blocking) {
        cards.push(card)
      }
    }

    return cards
  }, [isAwaitingConfirmation, runtime.awaitingConfirmationUserActionCards])
  const activeUserActionCardIds = useMemo(
    () => {
      if (activeUserActionCards.isEmpty) return EmptyUserActionCardIds

      return activeUserActionCards.map((card) => card.id)
    },
    [activeUserActionCards]
  )
  const [, setUserActionCardResults] = useState<Record<string, UserActionCardResult>>({})
  const activeUserActionCardKey = activeUserActionCardIds.join('|')

  useEffect(() => {
    setUserActionCardResults({})
  }, [runtime.awaitingConfirmationExecutionId, activeUserActionCardKey])

  const resolveUserActionCard = useCallback(
    (result: UserActionCardResult): void => {
      if (!onResolveConfirmation || activeUserActionCardIds.isEmpty) return

      setUserActionCardResults((current) => {
        if (current[result.cardId]) return current

        const next = {
          ...current,
          [result.cardId]: result,
        }
        const results: UserActionCardResult[] = []
        let allSettled = true
        for (const cardId of activeUserActionCardIds) {
          const entry = next[cardId]
          if (!entry) {
            allSettled = false
            break
          }
          results.push(entry)
        }

        if (allSettled) {
          const approved = results.every((entry) => entry.approved)
          const message = JSON.stringify({ userActionCardResults: results })
          onResolveConfirmation(approved, message, { userActionCardResults: results })
        }

        return next
      })
    },
    [activeUserActionCardIds, onResolveConfirmation]
  )
  const shouldRenderAwaitingConfirmationCard =
    isAwaitingConfirmation && !!onResolveConfirmation && activeUserActionCards.isEmpty
  const shouldHideInlineNoticeForAwaitingInteraction =
    shouldRenderAwaitingInputCard ||
    shouldRenderAwaitingConfirmationCard ||
    !activeUserActionCardIds.isEmpty
  const canRewindToMessage =
    !isStreaming && runtime.status !== 'running' && !isAwaitingInput && !isAwaitingConfirmation
  const inlineNotice = shouldHideInlineNoticeForAwaitingInteraction
    ? null
    : getChatInlineNoticeMeta(runtime, t, {
        liveTraceSummary: displayedLiveTraceSummary,
      })
  const inlineNoticeRuntimeSource = useMemo(() => {
    if (inlineNotice?.tone !== 'running' || runtime.status !== 'running') return null

    return isPresent(displayedLiveTraceSummary)
      ? { runtime, liveTraceSummary: displayedLiveTraceSummary }
      : { runtime }
  }, [displayedLiveTraceSummary, inlineNotice?.tone, runtime])
  const messageRunMarkerMap = useMemo(() => {
    const nextMessageRunMarkerMap = new Map<string, ChatMessageRunMarker>()

    for (const marker of messageRunMarkers) {
      nextMessageRunMarkerMap.set(marker.messageId, marker)
    }

    return nextMessageRunMarkerMap
  }, [messageRunMarkers])
  const latestCompletedAssistantMessageId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'assistant') {
        continue
      }
      if (messageRunMarkerMap.get(message.id)?.status === 'completed') return message.id
    }
    return null
  }, [messageRunMarkerMap, messages])
  const runtimeCostContextMap = useMemo(() => {
    const nextMap = new Map<string, ChatTurnContextSnapshot[]>()
    const latestAssistantMessage = findLatestAssistantConversationMessage(messages)

    if (!latestAssistantMessage || turnContexts.length === 0) return nextMap

    const marker = messageRunMarkerMap.get(latestAssistantMessage.id)
    const maxTurn =
      isNumber(marker?.turnCount) && Number.isFinite(marker.turnCount)
        ? marker.turnCount
        : isPositiveNumber(runtime.completedTurns)
          ? runtime.completedTurns
          : isPositiveNumber(runtime.activeTurn)
            ? runtime.activeTurn
            : null
    const latestRunContexts = getRuntimeCostContextsForTurn(turnContexts, maxTurn)

    if (latestRunContexts.length > 0) {
      nextMap.set(latestAssistantMessage.id, latestRunContexts)
    }

    return nextMap
  }, [messageRunMarkerMap, messages, runtime.activeTurn, runtime.completedTurns, turnContexts])
  const latestRecalledMemories = useMemo(
    () => findLatestConversationRecalledMemories(turnContexts),
    [turnContexts]
  )
  const { planUpdateIndexByToolCallId, latestPlanUpdateToolCallId } = useMemo(() => {
    const nextMap = new Map<string, number>()
    let planUpdateIndex = 0
    let latestToolCallId: Nullable<string> = null

    messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.type !== 'tool-call' || block.toolName !== 'update_plan') return

        nextMap.set(block.toolCallId, planUpdateIndex)
        latestToolCallId = block.toolCallId
        planUpdateIndex += 1
      })
    })

    return {
      planUpdateIndexByToolCallId: nextMap,
      latestPlanUpdateToolCallId: latestToolCallId,
    }
  }, [messages])
  const assistantQuestionMap = useMemo(() => {
    const nextMap = new Map<string, ChatMessage>()
    let latestUserMessage: Nullable<ChatMessage> = null

    messages.forEach((message) => {
      if (message.role === 'user') {
        latestUserMessage = message
        return
      }

      if (message.role === 'assistant' && latestUserMessage) {
        nextMap.set(message.id, latestUserMessage)
      }
    })

    return nextMap
  }, [messages])
  const goalCompletionSummaryByMessageId = useMemo(() => {
    const nextMap = new Map<string, GoalCompletionActivitySummary>()
    if (!latestCompletedAssistantMessageId) return nextMap

    const runMarker = messageRunMarkerMap.get(latestCompletedAssistantMessageId)
    if (runMarker?.status !== 'completed' || !isTrue(runMarker.goalMode)) return nextMap

    const finishedAt = runtime.lastRunFinishedAt ?? runMarker.timestamp
    const durationMs =
      isRuntimeTimestamp(runtime.lastRunStartedAt) && isRuntimeTimestamp(finishedAt)
        ? Math.max(0, finishedAt - runtime.lastRunStartedAt)
        : null
    const runUsageTelemetry = filterUsageTelemetryByRunWindow(
      runtime.usageTelemetry,
      runtime.lastRunStartedAt,
      finishedAt
    )
    const assistantMessage = messages.find(
      (message) => message.id === latestCompletedAssistantMessageId
    )
    const questionMessage = assistantQuestionMap.get(latestCompletedAssistantMessageId)
    const costEstimate = billingModel
      ? estimateSessionCost({
          provider: billingModel.provider,
          model: billingModel.model,
          messages: [questionMessage, assistantMessage].filter(isPresent),
          turnContexts: runtimeCostContextMap.get(latestCompletedAssistantMessageId) ?? [],
          usageTelemetry: runUsageTelemetry,
        })
      : null
    const totalTokens =
      sumUsageTelemetryTotalTokens(runUsageTelemetry) ??
      (costEstimate ? costEstimate.inputTokens + costEstimate.outputTokens : null)
    const costUsd = costEstimate?.usd ?? sumUsageTelemetryReportedCostUsd(runUsageTelemetry)

    if (!isPresent(durationMs) && !isPresent(totalTokens) && !isPresent(costUsd)) return nextMap

    nextMap.set(latestCompletedAssistantMessageId, {
      durationMs,
      totalTokens,
      costUsd,
    })
    return nextMap
  }, [
    assistantQuestionMap,
    billingModel,
    latestCompletedAssistantMessageId,
    messageRunMarkerMap,
    messages,
    runtime.lastRunFinishedAt,
    runtime.lastRunStartedAt,
    runtime.usageTelemetry,
    runtimeCostContextMap,
  ])
  const guidedInputMessageIds = useMemo(() => {
    const nextIds = new Set<string>()
    let previousMessage: Nullable<ChatMessage> = null

    messages.forEach((message) => {
      if (message.role === 'user' && previousMessage?.role === 'assistant') {
        const previousMarker = messageRunMarkerMap.get(previousMessage.id)

        if (previousMarker?.status === 'awaiting-input') {
          nextIds.add(message.id)
        }
      }

      previousMessage = message
    })

    return nextIds
  }, [messageRunMarkerMap, messages])
  const activeAwaitingInputMessageId = useMemo(() => {
    if (!shouldRenderAwaitingInputCard) return null

    const expectedQuestion = toNullable(runtime.awaitingInputQuestion?.trim())

    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]

      if (message.role !== 'assistant') {
        continue
      }

      const marker = messageRunMarkerMap.get(message.id)

      if (marker?.status !== 'awaiting-input') {
        continue
      }

      if (!expectedQuestion || marker.detail?.trim() === expectedQuestion) return message.id
    }

    return null
  }, [messageRunMarkerMap, messages, runtime.awaitingInputQuestion, shouldRenderAwaitingInputCard])
  const visibleMessages = useMemo(() => {
    const baseMessages = activeAwaitingInputMessageId
      ? messages.filter((message) => message.id !== activeAwaitingInputMessageId)
      : messages

    return queuedMessages.length ? [...baseMessages, ...queuedMessages] : baseMessages
  }, [activeAwaitingInputMessageId, messages, queuedMessages])
  const activeDockPlanBlock = useMemo(() => {
    const latestPlanBlock = getLatestPlanToolBlock(messages)

    return latestPlanBlock && !isPlanToolBlockComplete(latestPlanBlock) ? latestPlanBlock : null
  }, [messages])
  const activeDockPlanItemId = optionalWhenLazy(
    activeDockPlanBlock,
    () => `plan-update:${activeDockPlanBlock!.toolCallId}`
  )
  const preflightDockItemId = optionalWhenLazy(
    preflightUserActionCard,
    () => `preflight-action:${preflightUserActionCard!.id}`
  )
  const activeDockPlanRevealKey = optionalWhenLazy(activeDockPlanBlock, () =>
    getPlanToolBlockSignature(activeDockPlanBlock!)
  )
  const activeDockPlanSpotlightItemIds = useMemo(
    () => (activeDockPlanItemId ? [activeDockPlanItemId] : []),
    [activeDockPlanItemId]
  )
  const inlineNoticeMessageId = isStreaming
    ? streamingAssistantMessageId
    : optionalWhenLazy(visibleMessages.last?.role === 'assistant', () => visibleMessages.last!.id)
  const stickyDockItems = useMemo<SessionStickyDockItem[]>(() => {
    const dockItems: SessionStickyDockItem[] = []

    for (const item of runtime.stickyDockItems) {
      const onDismiss = optionalWhenLazy(
        onDismissStickyDockItem,
        () => () => onDismissStickyDockItem!(item.id)
      )

      if (item.kind === 'user-action-card') {
        dockItems.push({
          id: item.id,
          createdAt: item.createdAt,
          content: (
            <UserActionCard
              block={{ type: 'user-action-card', card: item.card }}
              sessionId={sessionId}
              onDismiss={onDismiss}
            />
          ),
        })
        continue
      }

      if (item.kind === 'workspace-auto-approval') {
        dockItems.push({
          id: item.id,
          createdAt: item.createdAt,
          content: (
            <WorkspaceAutoApprovalNoticeCard
              notice={item.notice}
              onDismiss={onDismiss}
            />
          ),
        })
      }
    }

    if (preflightUserActionCard && preflightDockItemId) {
      dockItems.push({
        id: preflightDockItemId,
        createdAt: preflightUserActionCard.createdAt,
        content: (
          <UserActionCard
            block={{ type: 'user-action-card', card: preflightUserActionCard }}
            sessionId={sessionId}
            onActionComplete={(resolution) =>
              onResolvePreflightUserActionCard?.({
                cardId: preflightUserActionCard.id,
                ...resolution,
              })
            }
          />
        ),
      })
    }

    if (activeDockPlanBlock && activeDockPlanItemId) {
      dockItems.push({
        id: activeDockPlanItemId,
        createdAt: activeDockPlanBlock.finishedAt ?? activeDockPlanBlock.startedAt,
        content: <PlanToolRender block={activeDockPlanBlock} compact variant="plain" />,
      })
    }

    return dockItems
  }, [
    activeDockPlanBlock,
    activeDockPlanItemId,
    onDismissStickyDockItem,
    onResolvePreflightUserActionCard,
    preflightDockItemId,
    preflightUserActionCard,
    runtime.stickyDockItems,
    sessionId,
  ])
  const getTranscriptQuestionMessage = useCallback(
    (message: ChatMessage) => toNullable(assistantQuestionMap.get(message.id)),
    [assistantQuestionMap]
  )
  const getTranscriptIsGuidedInput = useCallback(
    (message: ChatMessage) => guidedInputMessageIds.has(message.id),
    [guidedInputMessageIds]
  )
  const getTranscriptIsStreaming = useCallback(
    (message: ChatMessage) => isStreaming && message.id === streamingAssistantMessageId,
    [isStreaming, streamingAssistantMessageId]
  )
  const getTranscriptRunMarker = useCallback(
    (message: ChatMessage) => toNullable(messageRunMarkerMap.get(message.id)),
    [messageRunMarkerMap]
  )
  const getTranscriptInlineNotice = useCallback(
    (message: ChatMessage) => (message.id === inlineNoticeMessageId ? inlineNotice : null),
    [inlineNotice, inlineNoticeMessageId]
  )
  const getTranscriptRuntimeCostContexts = useCallback(
    (message: ChatMessage) =>
      runtimeCostContextMap.get(message.id) ?? EmptyRuntimeCostContexts,
    [runtimeCostContextMap]
  )
  const getTranscriptGoalCompletionSummary = useCallback(
    (message: ChatMessage) => toNullable(goalCompletionSummaryByMessageId.get(message.id)),
    [goalCompletionSummaryByMessageId]
  )
  const getTranscriptCanCreateBranch = useCallback(
    (message: ChatMessage) =>
      !!onCreateSessionBranch &&
      !!workspaceSourceRoot &&
      canRewindToMessage &&
      message.id === latestCompletedAssistantMessageId,
    [canRewindToMessage, latestCompletedAssistantMessageId, onCreateSessionBranch, workspaceSourceRoot]
  )
  const handleTranscriptCreateBranch = useCallback(
    (_messageId: string, name: string) => onCreateSessionBranch?.(name),
    [onCreateSessionBranch]
  )

  return (
    <section className={cx('chatPane', variant === 'side' && 'chatPaneSide')}>
      <div key={conversationRefreshKey} className={styles.conversationBody}>
        <ScrollArea
          ref={scrollRef}
          className={styles.messageList}
          aria-label={t('chat.messagesRegionAriaLabel')}
        >
          <Stack
            className={cx('messageListInner', variant === 'side' && 'messageListInnerSide')}
            gap="lg"
          >
            {/* 向上翻页哨兵：满屏前即触发加载更旧消息 */}
            {hasOlderMessages ? (
              <div ref={loadMoreSentinelRef} className={styles.loadMoreSentinel}>
                {isLoadingOlderMessages ? '...' : null}
              </div>
            ) : null}
            <SessionStickyDock
              variant={variant}
              items={stickyDockItems}
              autoRevealKey={preflightDockItemId ?? activeDockPlanRevealKey}
              autoRevealDurationMs={2000}
              spotlightItemIds={
                preflightDockItemId ? [preflightDockItemId] : activeDockPlanSpotlightItemIds
              }
            />
            <MemoryRecallGroup memories={latestRecalledMemories} variant={variant} />
            <ChatTranscript
              messages={visibleMessages}
              browserScreenshotDisplayMode={browserScreenshotDisplayMode}
              sessionId={sessionId}
              className={styles.messageSequence}
              itemClassName={styles.messageListItemContain}
              getQuestionMessage={getTranscriptQuestionMessage}
              getIsGuidedInput={getTranscriptIsGuidedInput}
              getIsStreaming={getTranscriptIsStreaming}
              getRunMarker={getTranscriptRunMarker}
              getInlineNotice={getTranscriptInlineNotice}
              inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
              showToolDetails
              hidePlanToolBlocks={!!activeDockPlanBlock}
              planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
              latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
              activeWorkspaceRoot={activeWorkspaceRoot}
              workspaceRoots={workspaceRoots}
              billingModel={billingModel}
              getRuntimeCostContexts={getTranscriptRuntimeCostContexts}
              getGoalCompletionSummary={getTranscriptGoalCompletionSummary}
              onOpenBrowserLink={onOpenBrowserLink}
              onOpenFileChange={onOpenFileChange}
              onReviewFileChanges={onReviewFileChanges}
              getCanCreateBranch={getTranscriptCanCreateBranch}
              onCreateBranch={handleTranscriptCreateBranch}
              activeUserActionCardIds={activeUserActionCardIds}
              onResolveUserActionCard={resolveUserActionCard}
              onRewindToMessage={onRewindToMessage}
              onTranslateThinkingBlock={onTranslateThinkingBlock}
              canRewindToMessage={canRewindToMessage}
              getDvdAction={getDvdAction}
            />
            <WorkerThreadPanel
              threads={workerThreads}
              sessionId={sessionId}
              variant={variant}
              activeWorkspaceRoot={activeWorkspaceRoot}
              workspaceRoots={workspaceRoots}
              onOpenBrowserLink={onOpenBrowserLink}
              onOpenFileChange={onOpenFileChange}
              onReviewFileChanges={onReviewFileChanges}
            />
            {streamSlot ? <div className={styles.streamSlot}>{streamSlot}</div> : null}
            {!inlineNoticeMessageId && inlineNotice && (
              <MessageBubble
                message={RuntimeInlineNoticeMessage}
                sessionId={sessionId}
                browserScreenshotDisplayMode={browserScreenshotDisplayMode}
                inlineNotice={inlineNotice}
                inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
                showToolDetails
                hidePlanToolBlocks={!!activeDockPlanBlock}
                planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
                latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
                activeWorkspaceRoot={activeWorkspaceRoot}
                workspaceRoots={workspaceRoots}
                billingModel={billingModel}
                runtimeCostContexts={EmptyRuntimeCostContexts}
                onOpenBrowserLink={onOpenBrowserLink}
                onOpenFileChange={onOpenFileChange}
                onReviewFileChanges={onReviewFileChanges}
                activeUserActionCardIds={activeUserActionCardIds}
                onResolveUserActionCard={resolveUserActionCard}
                onRewindToMessage={onRewindToMessage}
                onTranslateThinkingBlock={onTranslateThinkingBlock}
                canRewindToMessage={canRewindToMessage}
              />
            )}
            {shouldRenderAwaitingInputCard && (
              <ChatAwaitingInputCard
                question={runtime.awaitingInputQuestion}
                onSubmit={onSubmitInput}
              />
            )}
            {shouldRenderAwaitingConfirmationCard && (
              <ChatConfirmationCard
                message={runtime.awaitingConfirmationMessage}
                onApprove={() => onResolveConfirmation(true)}
                onReject={(rejectionMessage) => onResolveConfirmation(false, rejectionMessage)}
              />
            )}
            {isStreaming && !hasStreamingThinkingBlock && !inlineNotice && (
              <div className={styles.thinkingRow}>
                <div className={styles.thinkingText}>
                  <span className={styles.thinkingDot} />
                  <Paragraph spacing="none">{displayedLiveTraceSummary ?? runningLabel}</Paragraph>
                </div>
              </div>
            )}
          </Stack>
        </ScrollArea>

        <ChatScrollNavigator scrollRef={scrollRef} />
      </div>

      <section className={styles.inputDock} aria-label={t('chat.composerRegionAriaLabel')}>
        <div className={cx('inputDockInner', variant === 'side' && 'inputDockInnerSide')}>
          {composer}
        </div>
      </section>
    </section>
  )
}
