import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { List, Paragraph, ScrollArea, Stack } from '@velaros/ui-foundation'
import type { ChatMessage, ChatProviderId, WorkspaceRootEntry } from '@shared/types'
import type { ChatMessageRunMarker, ChatRuntimeState, ChatTurnContextSnapshot } from '@hooks/chat'
import { useI18n } from '@/i18n'
import { getChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
import styles from '@/styles/components/chat/ChatWindow.module.css'
import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import { ChatScrollNavigator } from '@components/chat/conversation/layout/ChatScrollNavigator'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { useInterval, useLatest, useUnmount } from '@hooks/generic'

const cx = StyleUtils.bindCx(styles)

const LiveStatusMinVisibleMs = 900
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

export interface ChatConversationState {
  sessionId: string
  messages: ChatMessage[]
  queuedMessages?: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  turnContexts?: ChatTurnContextSnapshot[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  streamingAssistantMessageId?: string
  hasStreamingThinkingBlock: boolean
  liveTraceSummary?: string
  runningLabel: string
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: {
    provider: ChatProviderId
    model: string
  } | null
  /** 是否还有更早的消息可以加载（分页） */
  hasOlderMessages?: boolean
  /** 正在加载更早消息 */
  isLoadingOlderMessages?: boolean
  /** 触发向上翻页加载 */
  onLoadOlderMessages?: () => void
}

export interface ChatConversationPaneProps {
  conversation: ChatConversationState
  composer: ReactNode
  scrollRef: React.RefObject<HTMLDivElement | null>
  streamSlot?: ReactNode
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: string | null) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
}

function normalizeLiveStatusText(value: string | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized && normalized.length > 0 ? normalized : undefined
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
  const timerRef = useRef<number | null>(null)
  const enabledLatest = useLatest(enabled)

  const clearTimer = useCallback((): void => {
    if (timerRef.current === null) {
      return
    }

    window.clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const flushQueue = useCallback((): void => {
    clearTimer()

    if (!enabledLatest.current || queueRef.current.length === 0) {
      return
    }

    const elapsed = Date.now() - lastChangeAtRef.current
    const delay =
      displayValueRef.current === undefined ? 0 : Math.max(0, LiveStatusMinVisibleMs - elapsed)
    if (delay > 0) {
      timerRef.current = window.setTimeout(flushQueue, delay)
      return
    }

    let queuedValue = queueRef.current.shift()
    while (queueRef.current.length > 0 && Object.is(queuedValue, displayValueRef.current)) {
      queuedValue = queueRef.current.shift()
    }

    if (!Object.is(queuedValue, displayValueRef.current)) {
      displayValueRef.current = queuedValue
      lastChangeAtRef.current = Date.now()
      setDisplayValue(queuedValue)
    }

    if (queueRef.current.length > 0) {
      timerRef.current = window.setTimeout(flushQueue, LiveStatusMinVisibleMs)
    }
  }, [clearTimer])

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
    if (!enabled) {
      return
    }

    if (Object.is(nextValue, displayValueRef.current) && queueRef.current.length === 0) {
      return
    }

    const hasQueuedValue = queueRef.current.length > 0
    const lastQueuedValue = hasQueuedValue
      ? queueRef.current[queueRef.current.length - 1]
      : undefined

    if (!hasQueuedValue || !Object.is(nextValue, lastQueuedValue)) {
      queueRef.current.push(nextValue)
    }

    flushQueue()
  }, [enabled, flushQueue, nextValue])

  useUnmount(clearTimer)

  return displayValue
}

export function ChatConversationPane({
  conversation,
  composer,
  scrollRef,
  streamSlot,
  variant = 'default',
  onOpenBrowserLink,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
}: ChatConversationPaneProps): ReactElement {
  const { t } = useI18n()
  const {
    sessionId,
    messages,
    queuedMessages = [],
    messageRunMarkers,
    turnContexts = [],
    runtime,
    isStreaming,
    streamingAssistantMessageId,
    hasStreamingThinkingBlock,
    liveTraceSummary,
    runningLabel,
    activeWorkspaceRoot,
    workspaceRoots = [],
    billingModel = null,
    hasOlderMessages = false,
    isLoadingOlderMessages = false,
    onLoadOlderMessages,
  } = conversation

  // ── 向上翻页哨兵 (IntersectionObserver) ──────────────────────────────
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)
  const isLoadingOlderLatest = useLatest(isLoadingOlderMessages)
  const onLoadOlderLatest = useLatest(onLoadOlderMessages)
  const canTriggerOlderLoad = hasOlderMessages && !!onLoadOlderMessages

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
  }, [canTriggerOlderLoad])
  const [runningClock, setRunningClock] = useState(() => Date.now())
  const displayedLiveTraceSummary = useQueuedLiveStatusText(
    liveTraceSummary,
    isStreaming || runtime.status === 'running',
    sessionId
  )

  useInterval(
    () => {
      setRunningClock(Date.now())
    },
    isStreaming || runtime.status === 'running' ? 1000 : undefined,
    { immediate: true }
  )

  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const shouldRenderAwaitingInputCard = isAwaitingInput && !!onSubmitInput
  const shouldRenderAwaitingConfirmationCard = isAwaitingConfirmation && !!onResolveConfirmation
  const canRewindToMessage =
    !isStreaming && runtime.status !== 'running' && !isAwaitingInput && !isAwaitingConfirmation
  const inlineNotice =
    shouldRenderAwaitingInputCard || shouldRenderAwaitingConfirmationCard
      ? null
      : getChatInlineNoticeMeta(runtime, t, {
          liveTraceSummary: displayedLiveTraceSummary,
          now: runningClock,
        })
  const messageRunMarkerMap = useMemo(
    () => new Map(messageRunMarkers.map((marker) => [marker.messageId, marker])),
    [messageRunMarkers]
  )
  const runtimeCostContextMap = useMemo(() => {
    const nextMap = new Map<string, ChatTurnContextSnapshot[]>()
    const latestAssistantMessage = [...messages]
      .reverse()
      .find((message) => message.role === 'assistant')

    if (!latestAssistantMessage || turnContexts.length === 0) {
      return nextMap
    }

    const marker = messageRunMarkerMap.get(latestAssistantMessage.id)
    const maxTurn =
      typeof marker?.turnCount === 'number' && Number.isFinite(marker.turnCount)
        ? marker.turnCount
        : typeof runtime.completedTurns === 'number' && runtime.completedTurns > 0
          ? runtime.completedTurns
          : typeof runtime.activeTurn === 'number' && runtime.activeTurn > 0
            ? runtime.activeTurn
            : null
    const latestRunContexts =
      maxTurn === null ? turnContexts : turnContexts.filter((context) => context.turn <= maxTurn)

    if (latestRunContexts.length > 0) {
      nextMap.set(latestAssistantMessage.id, latestRunContexts)
    }

    return nextMap
  }, [messageRunMarkerMap, messages, runtime.activeTurn, runtime.completedTurns, turnContexts])
  const { planUpdateIndexByToolCallId, latestPlanUpdateToolCallId } = useMemo(() => {
    const nextMap = new Map<string, number>()
    let planUpdateIndex = 0
    let latestToolCallId: string | null = null

    messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.type !== 'tool-call' || block.toolName !== 'update_plan') {
          return
        }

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
    let latestUserMessage: ChatMessage | null = null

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
  const guidedInputMessageIds = useMemo(() => {
    const nextIds = new Set<string>()
    let previousMessage: ChatMessage | null = null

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
    if (!shouldRenderAwaitingInputCard) {
      return null
    }

    const expectedQuestion = runtime.awaitingInputQuestion?.trim() ?? null

    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]

      if (message.role !== 'assistant') {
        continue
      }

      const marker = messageRunMarkerMap.get(message.id)

      if (marker?.status !== 'awaiting-input') {
        continue
      }

      if (!expectedQuestion || marker.detail?.trim() === expectedQuestion) {
        return message.id
      }
    }

    return null
  }, [messageRunMarkerMap, messages, runtime.awaitingInputQuestion, shouldRenderAwaitingInputCard])
  const visibleMessages = useMemo(() => {
    const baseMessages = activeAwaitingInputMessageId
      ? messages.filter((message) => message.id !== activeAwaitingInputMessageId)
      : messages

    return queuedMessages.length ? [...baseMessages, ...queuedMessages] : baseMessages
  }, [activeAwaitingInputMessageId, messages, queuedMessages])
  const inlineNoticeMessageId = isStreaming
    ? streamingAssistantMessageId
    : visibleMessages.last?.role === 'assistant'
      ? visibleMessages.last.id
      : undefined

  return (
    <section className={cx('chatPane', variant === 'side' && 'chatPaneSide')}>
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
          <List
            items={visibleMessages}
            className={styles.messageSequence}
            keyExtractor={(msg) => msg.id}
            renderItem={(msg) => (
              // content-visibility: auto 让 Chromium 跳过屏外内容的渲染
              // contain-intrinsic-block-size 提供估算占位高度，维持滚动条精度
              <div className={styles.messageListItemContain}>
                <MessageBubble
                  message={msg}
                sessionId={sessionId}
                questionMessage={assistantQuestionMap.get(msg.id) ?? null}
                isGuidedInput={guidedInputMessageIds.has(msg.id)}
                isStreaming={isStreaming && msg.id === streamingAssistantMessageId}
                runMarker={messageRunMarkerMap.get(msg.id) ?? null}
                inlineNotice={msg.id === inlineNoticeMessageId ? inlineNotice : null}
                showToolDetails
                planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
                latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
                activeWorkspaceRoot={activeWorkspaceRoot}
                workspaceRoots={workspaceRoots}
                billingModel={billingModel}
                runtimeCostContexts={runtimeCostContextMap.get(msg.id) ?? EmptyRuntimeCostContexts}
                onOpenBrowserLink={onOpenBrowserLink}
                onRewindToMessage={onRewindToMessage}
                canRewindToMessage={canRewindToMessage}
              />
              </div>
            )}
          />
          {streamSlot ? <div className={styles.streamSlot}>{streamSlot}</div> : null}
          {!inlineNoticeMessageId && inlineNotice && (
            <MessageBubble
              message={{
                id: 'runtime-inline-notice',
                role: 'assistant',
                blocks: [],
                timestamp: Date.now(),
              }}
              sessionId={sessionId}
              inlineNotice={inlineNotice}
              showToolDetails
              planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
              latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
              activeWorkspaceRoot={activeWorkspaceRoot}
              workspaceRoots={workspaceRoots}
              billingModel={billingModel}
              runtimeCostContexts={EmptyRuntimeCostContexts}
              onOpenBrowserLink={onOpenBrowserLink}
              onRewindToMessage={onRewindToMessage}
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
                <Paragraph spacing="none">
                  {displayedLiveTraceSummary ?? runningLabel}
                </Paragraph>
              </div>
            </div>
          )}
        </Stack>
      </ScrollArea>

      <ChatScrollNavigator scrollRef={scrollRef} />

      <section className={styles.inputDock} aria-label={t('chat.composerRegionAriaLabel')}>
        <div className={cx('inputDockInner', variant === 'side' && 'inputDockInnerSide')}>
          {composer}
        </div>
      </section>
    </section>
  )
}
