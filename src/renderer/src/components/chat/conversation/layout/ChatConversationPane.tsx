import {
  type CSSProperties,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { isEmpty, isPresent, last, Log, optionalWhenLazy, toNullable,toOptional } from '@velaros/core'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ActiveContextArtifact,
  ChatGoalLifecycleAction,
  ChatMessage,
  ChatProviderId,
  SerializedMessage,
  ToolCallBlock as ToolCallBlockType,
  UserActionCard as UserActionCardType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'
import { buildGoalDockViewModel } from '@velaros/core/utils/goalLifecycle'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import {
  GoalDockCard,
  SessionStickyDock,
  type SessionStickyDockItem,
  WorkspaceAutoApprovalNoticeCard,
} from '@components/business/session'
import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { ChatScrollNavigator } from '@components/chat/conversation/layout/ChatScrollNavigator'
import {
  ChatTranscript,
  type ChatTranscriptNavigationHandle,
} from '@components/chat/conversation/layout/ChatTranscript'
import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import {
  UserActionCard,
  type UserActionResolution,
} from '@components/chat/conversation/tools/UserActionCard'
import { groupWorkerThreadsByTranscriptAnchor } from '@components/chat/conversation/worker-threads/workerThreadTimeline.pure'
import { useChatThinkingVisibility } from '@hooks/chat/conversation/ChatThinkingVisibilityContext'
import { useAwaitingConfirmationUserActionCards } from '@hooks/chat/conversation/useAwaitingConfirmationUserActionCards'
import { useChatConversationScroll } from '@hooks/chat/conversation/useChatConversationScroll'
import { useChatConversationTranscriptModel } from '@hooks/chat/conversation/useChatConversationTranscriptModel'
import { useChatTranscriptWindow } from '@hooks/chat/conversation/useChatTranscriptWindow'
import { useQueuedLiveStatusText } from '@hooks/chat/conversation/useQueuedLiveStatusText'
import {
  HandoffSuggestionCardIdPrefix,
  type HandoffSuggestionResolveEventDetail,
  HandoffSuggestionResolveEventName,
} from '@hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
import {
  isChatInteractionRunActive,
  resolveChatInteractionState,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type {
  ChatMessageRunMarker,
  ChatRuntimeState,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat/runtime/models/chatTypes'
import { getChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { isGoalToolBlockActive, isGoalToolStateToolName } from '@utils/tool/goalToolBlock.utils'
import { getPlanToolBlockSignature, isPlanToolBlockComplete } from '@utils/tool/planToolBlock.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)
const log = Log.tag('chat-conversation-pane')
const EmptyQueuedMessages: ChatMessage[] = []
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []
const EmptyWorkerThreads: ChatWorkerThread[] = []
const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []
const RuntimeInlineNoticeMessage = {
  id: 'runtime-inline-notice',
  role: 'assistant',
  blocks: [],
  timestamp: 0,
} satisfies ChatMessage

function buildGoalContinueGuidanceMessage(text: string): SerializedMessage {
  const timestamp = Date.now()
  return {
    messageId: `goal-dock-continue:${timestamp}`,
    timestamp,
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
  }
}

const LazyPlanToolRender = lazy(async () =>
  import('@components/debug/toolRenders/plan/PlanToolRender').then((module) => ({
    default: module.PlanToolRender,
  }))
)

const LazyWorkerThreadPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

export interface ChatConversationState {
  sessionId: string
  activeMemberSessionId: string
  space: WorkspaceSpaceKind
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

export interface ChatConversationPaneProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  conversation: ChatConversationState
  /** 对话代际刷新键：仅用于 remount 消息区，避免连带卸载输入区（如分支面板）。 */
  conversationRefreshKey?: string | number
  composer: ReactNode
  followLocked: boolean
  preflightUserActionCard?: LooseOptional<UserActionCardType>
  scrollRef: React.RefObject<Nullable<HTMLDivElement>>
  streamSlot?: ReactNode
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: (threadId: string) => void
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onResolveConfirmation?: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: { userActionCardResults?: UserActionCardResult[] }
  ) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onContinueGoal?: (input: string) => unknown | Promise<unknown>
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onDismissStickyDockItem?: (itemId: string) => void
  onFollowLockedChange: (locked: boolean) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
}

function getLatestPlanToolBlock(messages: ChatMessage[]): Nullable<ToolCallBlockType> {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]

    if (message.role === 'user') return null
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

function getLatestGoalToolBlock(messages: ChatMessage[]): Nullable<ToolCallBlockType> {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]

    if (message.role === 'user') return null
    if (message.role !== 'assistant') {
      continue
    }

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]

      if (block.type === 'tool-call' && isGoalToolStateToolName(block.toolName)) return block
    }
  }

  return null
}

export function ChatConversationPane({
  browserScreenshotDisplayMode = 'original',
  conversation,
  conversationRefreshKey,
  composer,
  followLocked,
  preflightUserActionCard,
  scrollRef,
  streamSlot,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenWorkspacePath,
  onReviewFileChanges,
  onResolveConfirmation,
  onSubmitInput,
  onContinueGoal,
  onRewindToMessage,
  onTranslateThinkingBlock,
  onDismissStickyDockItem,
  onFollowLockedChange,
  onResolvePreflightUserActionCard,
}: ChatConversationPaneProps): ReactElement {
  const showThinkingProcess = useChatThinkingVisibility()
  const { t } = useI18n()
  const inputDockRef = useRef<HTMLElement>(null)
  const [inputDockHeight, setInputDockHeight] = useState(0)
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
    space,
    activeWorkspaceRoot,
    workspaceRoots = EmptyWorkspaceRoots,
    billingModel = null,
    hasOlderMessages = false,
    isLoadingOlderMessages = false,
    onLoadOlderMessages,
  } = objectAssemblySource524

  // 单一交互状态：等待交互优先于流式标记（isStreaming 残留不再被当作运行中）。
  const interactionState = resolveChatInteractionState(isStreaming, runtime.status)
  const isRunActive = isChatInteractionRunActive(interactionState)
  const [goalLifecycleArtifact, setGoalLifecycleArtifact] =
    useState<Nullable<ActiveContextArtifact>>(null)
  const [goalLifecycleBusy, setGoalLifecycleBusy] = useState(false)

  useLayoutEffect(() => {
    const inputDock = inputDockRef.current
    if (!inputDock) return

    const syncInputDockHeight = (): void => {
      const nextHeight = Math.ceil(inputDock.getBoundingClientRect().height)
      setInputDockHeight((currentHeight) =>
        currentHeight === nextHeight ? currentHeight : nextHeight
      )
    }

    syncInputDockHeight()

    const ResizeObserverConstructor = globalThis.ResizeObserver
    if (!ResizeObserverConstructor) {
      globalThis.addEventListener('resize', syncInputDockHeight)
      return () => globalThis.removeEventListener('resize', syncInputDockHeight)
    }

    const observer = new ResizeObserverConstructor(syncInputDockHeight)
    observer.observe(inputDock)
    return () => observer.disconnect()
  }, [])

  const liveStatusResetKey = [sessionId, runtime.lastRunStartedAt ?? ''].join(':')
  const displayedLiveTraceSummary = useQueuedLiveStatusText(
    liveTraceSummary,
    isRunActive,
    liveStatusResetKey
  )
  const visibleLiveTraceSummary = showThinkingProcess ? displayedLiveTraceSummary : null
  const visibleRuntimeSummary = visibleLiveTraceSummary

  const isAwaitingInput = interactionState === 'awaiting-input'
  const isAwaitingConfirmation = interactionState === 'awaiting-confirmation'
  const shouldRenderAwaitingInputCard = isAwaitingInput && !!onSubmitInput
  const { activeUserActionCards, activeUserActionCardIds, resolveUserActionCard } =
    useAwaitingConfirmationUserActionCards({
      runtime,
      isAwaitingConfirmation,
      onResolveConfirmation,
    })
  const shouldRenderAwaitingConfirmationCard =
    isAwaitingConfirmation && !!onResolveConfirmation && isEmpty(activeUserActionCards)
  const shouldHideInlineNoticeForAwaitingInteraction =
    shouldRenderAwaitingInputCard ||
    shouldRenderAwaitingConfirmationCard ||
    !isEmpty(activeUserActionCardIds)
  const stickyUserActionCardIds = useMemo(
    () =>
      runtime.stickyDockItems
        .filter((item) => item.kind === 'user-action-card')
        .map((item) => item.card.id),
    [runtime.stickyDockItems]
  )
  const transcriptActiveUserActionCardIds = useMemo(() => {
    if (isEmpty(stickyUserActionCardIds)) return activeUserActionCardIds
    if (isEmpty(activeUserActionCardIds)) return stickyUserActionCardIds

    return [...activeUserActionCardIds, ...stickyUserActionCardIds]
  }, [activeUserActionCardIds, stickyUserActionCardIds])

  const refreshGoalLifecycle = useCallback(async (): Promise<void> => {
    try {
      const result = await rendererIpc.chat.getGoalLifecycle({ sessionId })
      if (result.ok) {
        setGoalLifecycleArtifact(result.data.goal)
      }
    } catch (error) {
      log.warn('读取目标生命周期状态失败', { error, sessionId })
    }
  }, [sessionId])

  useEffect(() => {
    let active = true
    void rendererIpc.chat
      .getGoalLifecycle({ sessionId })
      .then((result) => {
        if (active && result.ok) {
          setGoalLifecycleArtifact(result.data.goal)
        }
      })
      .catch((error) => {
        if (active) {
          log.warn('刷新目标生命周期状态失败', { error, sessionId })
        }
      })

    return () => {
      active = false
    }
  }, [sessionId, messages.length, runtime.lastRunFinishedAt, runtime.status])

  const goalDockModel = useMemo(
    () => (goalLifecycleArtifact ? buildGoalDockViewModel(goalLifecycleArtifact) : null),
    [goalLifecycleArtifact]
  )

  const handleGoalLifecycleAction = useCallback(
    async (action: ChatGoalLifecycleAction): Promise<boolean> => {
      if (goalLifecycleBusy) return false
      setGoalLifecycleBusy(true)
      try {
        const result = await rendererIpc.chat.updateGoalLifecycle({ sessionId, action })
        if (result.ok) {
          setGoalLifecycleArtifact(action === 'remove' ? null : result.data.goal)
          return true
        }
        await refreshGoalLifecycle()
        return false
      } catch (error) {
        log.warn('更新目标生命周期状态失败', { action, error, sessionId })
        await refreshGoalLifecycle()
        return false
      } finally {
        setGoalLifecycleBusy(false)
      }
    },
    [goalLifecycleBusy, refreshGoalLifecycle, sessionId]
  )

  const handleContinueGoal = useCallback(async (): Promise<void> => {
    const resumed = await handleGoalLifecycleAction('resume')
    if (!resumed) return

    const guidance = t('chat.goalDockContinueGuidance')
    if (!isRunActive) {
      await onContinueGoal?.(guidance)
      return
    }

    try {
      await rendererIpc.chat.provideExecutionGuidance({
        sessionId,
        message: buildGoalContinueGuidanceMessage(guidance),
      })
    } catch (error) {
      log.warn('发送目标继续引导失败', { error, sessionId })
      await refreshGoalLifecycle()
    }
  }, [handleGoalLifecycleAction, isRunActive, onContinueGoal, refreshGoalLifecycle, sessionId, t])

  const canRewindToMessage = interactionState === 'idle'
  const presentationRuntime = runtime
  const inlineNotice = shouldHideInlineNoticeForAwaitingInteraction
    ? null
    : getChatInlineNoticeMeta(presentationRuntime, t, {
        liveTraceSummary: toOptional(visibleRuntimeSummary),
      })
  const inlineNoticeRuntimeSource = useMemo(() => {
    if (inlineNotice?.tone !== 'running' || presentationRuntime.status !== 'running') return null

    return isPresent(visibleRuntimeSummary)
      ? { runtime: presentationRuntime, liveTraceSummary: visibleRuntimeSummary }
      : { runtime: presentationRuntime }
  }, [inlineNotice?.tone, presentationRuntime, visibleRuntimeSummary])
  const {
    messageRunMarkerMap,
    runtimeCostContextMap,
    planUpdateIndexByToolCallId,
    latestPlanUpdateToolCallId,
    assistantQuestionMap,
    goalCompletionSummaryByMessageId,
    guidedInputMessageIds,
    visibleMessages,
  } = useChatConversationTranscriptModel({
    messages,
    queuedMessages,
    messageRunMarkers,
    turnContexts,
    runtime,
    billingModel,
    shouldRenderAwaitingInputCard,
  })
  const isTranscriptRunActive = isRunActive
  const fallbackAssistantMessageId = optionalWhenLazy(
    last(visibleMessages)?.role === 'assistant',
    () => last(visibleMessages)!.id
  )
  const activeAssistantMessageId = isTranscriptRunActive
    ? (streamingAssistantMessageId ?? fallbackAssistantMessageId)
    : null
  const transcriptNavigationRef = useRef<Nullable<ChatTranscriptNavigationHandle>>(null)
  const { windowMessages, isWindowAtLoadedTop } = useChatTranscriptWindow({
    messages: visibleMessages,
    sessionId,
    scrollRef,
    transcriptNavigationRef,
    pinnedMessageId: activeAssistantMessageId,
    hasOlderMessages,
    onLoadOlderMessages,
  })
  const { loadMoreSentinelRef } = useChatConversationScroll({
    sessionId,
    conversationRefreshKey,
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages,
    enableOlderMessageSentinel: isWindowAtLoadedTop,
  })
  const activeDockPlanBlock = useMemo(() => {
    const latestPlanBlock = getLatestPlanToolBlock(messages)

    return latestPlanBlock && !isPlanToolBlockComplete(latestPlanBlock) ? latestPlanBlock : null
  }, [messages])
  const activeDockGoalBlock = useMemo(() => {
    const latestGoalBlock = getLatestGoalToolBlock(messages)

    return latestGoalBlock && isGoalToolBlockActive(latestGoalBlock) ? latestGoalBlock : null
  }, [messages])
  const activeDockPlanItemId = optionalWhenLazy(
    activeDockPlanBlock,
    () => `plan-update:${activeDockPlanBlock!.toolCallId}`
  )
  const goalLifecycleDockItemId = optionalWhenLazy(
    goalDockModel,
    () => `goal-lifecycle:${goalDockModel!.id}:${goalDockModel!.status}`
  )
  const preflightDockItemId = optionalWhenLazy(
    preflightUserActionCard,
    () => `preflight-action:${preflightUserActionCard!.id}`
  )
  const activeDockPlanRevealKey = optionalWhenLazy(activeDockPlanBlock, () =>
    getPlanToolBlockSignature(activeDockPlanBlock!)
  )
  const goalLifecycleRevealKey = optionalWhenLazy(goalDockModel, () =>
    [
      goalDockModel!.id,
      goalDockModel!.status,
      goalDockModel!.updatedAt,
      goalDockModel!.blockedAuditTurns,
    ].join(':')
  )
  const activeDockStatusSpotlightItemIds = useMemo(
    () => [goalLifecycleDockItemId, activeDockPlanItemId].filter(isPresent),
    [activeDockPlanItemId, goalLifecycleDockItemId]
  )
  const hideGoalToolBlocks = !!goalDockModel || !!activeDockGoalBlock
  const inlineNoticeMessageId = activeAssistantMessageId ?? fallbackAssistantMessageId
  const stickyDockItems = useMemo<SessionStickyDockItem[]>(() => {
    const dockItems: SessionStickyDockItem[] = []

    for (const item of runtime.stickyDockItems) {
      const onDismiss = optionalWhenLazy(
        onDismissStickyDockItem,
        () => () => onDismissStickyDockItem!(item.id)
      )

      if (item.kind === 'user-action-card') {
        const dockBlock = { type: 'user-action-card' as const, card: item.card }
        // 转交建议卡是渲染层自有卡（非模型产出），点击经 CustomEvent 回传给 useChatHandoffSuggestion 解析。
        const isHandoffCard = item.id.startsWith(HandoffSuggestionCardIdPrefix)
        const onHandoffActionComplete = isHandoffCard
          ? (resolution: UserActionResolution): void => {
              window.dispatchEvent(
                new CustomEvent<HandoffSuggestionResolveEventDetail>(
                  HandoffSuggestionResolveEventName,
                  {
                    detail: {
                      sessionId,
                      cardId: item.card.id,
                      approved: resolution.approved && resolution.actionKind === 'acknowledge',
                    },
                  }
                )
              )
            }
          : undefined
        dockItems.push({
          id: item.id,
          createdAt: item.createdAt,
          content:
            item.card.form?.presentation === 'wizard' ? (
              <AskUserCarousel block={dockBlock} sessionId={sessionId} onDismiss={onDismiss} />
            ) : (
              <UserActionCard
                block={dockBlock}
                sessionId={sessionId}
                onActionComplete={onHandoffActionComplete}
                onDismiss={onDismiss}
                onOpenArtifact={onOpenWorkspacePath}
              />
            ),
        })
        continue
      }

      if (item.kind === 'workspace-auto-approval') {
        dockItems.push({
          id: item.id,
          createdAt: item.createdAt,
          content: <WorkspaceAutoApprovalNoticeCard notice={item.notice} onDismiss={onDismiss} />,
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
            onOpenArtifact={onOpenWorkspacePath}
          />
        ),
      })
    }

    if (goalDockModel && goalLifecycleDockItemId) {
      dockItems.push({
        id: goalLifecycleDockItemId,
        createdAt: goalDockModel.updatedAt,
        content: (
          <GoalDockCard
            model={goalDockModel}
            busy={goalLifecycleBusy}
            onAction={handleGoalLifecycleAction}
            onContinue={handleContinueGoal}
          />
        ),
      })
    }

    if (activeDockPlanBlock && activeDockPlanItemId) {
      dockItems.push({
        id: activeDockPlanItemId,
        createdAt: activeDockPlanBlock.finishedAt ?? activeDockPlanBlock.startedAt,
        content: (
          <Suspense fallback={null}>
            <LazyPlanToolRender block={activeDockPlanBlock} compact variant="plain" />
          </Suspense>
        ),
      })
    }

    return dockItems
  }, [
    activeDockPlanBlock,
    activeDockPlanItemId,
    goalDockModel,
    goalLifecycleBusy,
    goalLifecycleDockItemId,
    handleContinueGoal,
    handleGoalLifecycleAction,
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
    (message: ChatMessage) => isTranscriptRunActive && message.id === activeAssistantMessageId,
    [activeAssistantMessageId, isTranscriptRunActive]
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
    (message: ChatMessage) => runtimeCostContextMap.get(message.id) ?? EmptyRuntimeCostContexts,
    [runtimeCostContextMap]
  )
  const getTranscriptGoalCompletionSummary = useCallback(
    (message: ChatMessage) => toNullable(goalCompletionSummaryByMessageId.get(message.id)),
    [goalCompletionSummaryByMessageId]
  )
  const workerThreadPlacement = useMemo(
    () => groupWorkerThreadsByTranscriptAnchor(visibleMessages, workerThreads),
    [visibleMessages, workerThreads]
  )
  const renderWorkerThreadPanel = useCallback(
    (threads: ChatWorkerThread[]) => (
      <Suspense fallback={null}>
        <LazyWorkerThreadPanel
          threads={threads}
          sessionId={sessionId}
          variant={variant}
          selectedThreadId={selectedWorkerThreadId}
          onOpenThread={onOpenWorkerThread}
        />
      </Suspense>
    ),
    [
      conversation.activeMemberSessionId,
      onOpenWorkerThread,
      selectedWorkerThreadId,
      sessionId,
      variant,
    ]
  )
  const renderWorkerThreadsAfterMessage = useCallback(
    (message: ChatMessage) => {
      const threads = workerThreadPlacement.afterMessageId.get(message.id)

      return threads && !isEmpty(threads) ? renderWorkerThreadPanel(threads) : null
    },
    [renderWorkerThreadPanel, workerThreadPlacement]
  )
  const renderWorkerThreadsAfterToolCall = useCallback(
    (block: ToolCallBlockType) => {
      const threads = workerThreadPlacement.afterToolCallId.get(block.toolCallId)

      return threads && !isEmpty(threads) ? renderWorkerThreadPanel(threads) : null
    },
    [renderWorkerThreadPanel, workerThreadPlacement]
  )
  return (
    <section
      className={cx('chatPane', variant === 'side' && 'chatPaneSide')}
      data-tour-id="chat-conversation"
      style={{ '--chat-input-dock-height': `${inputDockHeight}px` } as CSSProperties}
    >
      <div key={conversationRefreshKey} className={styles.conversationBody}>
        <ScrollArea
          ref={scrollRef}
          className={styles.messageList}
          data-tour-id="chat-output"
          aria-label={t('chat.messagesRegionAriaLabel')}
        >
          <Stack
            className={cx('messageListInner', variant === 'side' && 'messageListInnerSide')}
            gap="lg"
          >
            {/* 向上翻页哨兵：窗口已在已加载顶端时，满屏前即触发从磁盘加载更旧消息 */}
            {hasOlderMessages && isWindowAtLoadedTop && (
              <div ref={loadMoreSentinelRef} className={styles.loadMoreSentinel}>
                {isLoadingOlderMessages ? '...' : null}
              </div>
            )}
            <SessionStickyDock
              variant={variant}
              items={stickyDockItems}
              autoRevealKey={
                preflightDockItemId ?? goalLifecycleRevealKey ?? activeDockPlanRevealKey
              }
              autoRevealDurationMs={2000}
              spotlightItemIds={
                preflightDockItemId ? [preflightDockItemId] : activeDockStatusSpotlightItemIds
              }
            />
            {!isEmpty(workerThreadPlacement.beforeTranscript)
              ? renderWorkerThreadPanel(workerThreadPlacement.beforeTranscript)
              : null}
            <ChatTranscript
              messages={windowMessages}
              browserScreenshotDisplayMode={browserScreenshotDisplayMode}
              sessionId={sessionId}
              className={styles.messageSequence}
              getQuestionMessage={getTranscriptQuestionMessage}
              getIsGuidedInput={getTranscriptIsGuidedInput}
              getIsStreaming={getTranscriptIsStreaming}
              getRunMarker={getTranscriptRunMarker}
              getInlineNotice={getTranscriptInlineNotice}
              inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
              showToolDetails
              hideGoalToolBlocks={hideGoalToolBlocks}
              hiddenPlanToolCallId={activeDockPlanBlock?.toolCallId}
              planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
              latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
              activeWorkspaceRoot={activeWorkspaceRoot}
              workspaceRoots={workspaceRoots}
              canShowFileChangeSummary={space === WorkspaceSpaceKind.Project}
              billingModel={billingModel}
              getRuntimeCostContexts={getTranscriptRuntimeCostContexts}
              getGoalCompletionSummary={getTranscriptGoalCompletionSummary}
              renderAfterMessage={renderWorkerThreadsAfterMessage}
              renderAfterToolCall={renderWorkerThreadsAfterToolCall}
              onOpenBrowserLink={onOpenBrowserLink}
              onOpenFileChange={onOpenFileChange}
              onOpenWorkspacePath={onOpenWorkspacePath}
              onReviewFileChanges={onReviewFileChanges}
              activeUserActionCardIds={transcriptActiveUserActionCardIds}
              onResolveUserActionCard={resolveUserActionCard}
              onRewindToMessage={onRewindToMessage}
              onTranslateThinkingBlock={onTranslateThinkingBlock}
              canRewindToMessage={canRewindToMessage}
              canChooseRewindFiles={space === WorkspaceSpaceKind.Project}
            />
            {!!streamSlot && <div className={styles.streamSlot}>{streamSlot}</div>}
            {!inlineNoticeMessageId && inlineNotice && (
              <MessageBubble
                message={RuntimeInlineNoticeMessage}
                sessionId={sessionId}
                browserScreenshotDisplayMode={browserScreenshotDisplayMode}
                inlineNotice={inlineNotice}
                inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
                showToolDetails
                hideGoalToolBlocks={hideGoalToolBlocks}
                hiddenPlanToolCallId={activeDockPlanBlock?.toolCallId}
                planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
                latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
                activeWorkspaceRoot={activeWorkspaceRoot}
                workspaceRoots={workspaceRoots}
                canShowFileChangeSummary={space === WorkspaceSpaceKind.Project}
                billingModel={billingModel}
                runtimeCostContexts={EmptyRuntimeCostContexts}
                onOpenBrowserLink={onOpenBrowserLink}
                onOpenFileChange={onOpenFileChange}
                onOpenWorkspacePath={onOpenWorkspacePath}
                onReviewFileChanges={onReviewFileChanges}
                activeUserActionCardIds={transcriptActiveUserActionCardIds}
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
            {isStreaming &&
              (!showThinkingProcess || !hasStreamingThinkingBlock) &&
              !inlineNotice && (
                <div className={styles.thinkingRow}>
                  <div className={styles.thinkingText}>
                    <span className={styles.thinkingDot} />
                    <Paragraph spacing="none">{visibleRuntimeSummary ?? runningLabel}</Paragraph>
                  </div>
                </div>
              )}
          </Stack>
        </ScrollArea>

        <ChatScrollNavigator
          followLocked={followLocked}
          onFollowLockedChange={onFollowLockedChange}
          scrollRef={scrollRef}
          transcriptNavigationRef={transcriptNavigationRef}
        />
      </div>

      <section
        ref={inputDockRef}
        className={styles.inputDock}
        aria-label={t('chat.composerRegionAriaLabel')}
      >
        <div className={cx('inputDockInner', variant === 'side' && 'inputDockInnerSide')}>
          <div className={styles.inputDockSurface}>{composer}</div>
        </div>
      </section>
    </section>
  )
}
