import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { List, ScrollArea, Stack } from '@/components/ui'
import type { ChatMessage, StreamExecutionGraphPayload } from '@shared/types'
import type { ChatMessageRunMarker, ChatRuntimeState } from '@/hooks/chat'
import { MessageBubble } from '@/components'
import { useI18n } from '@/i18n'
import { getChatInlineNoticeMeta } from '@/utils/chatStatus.utils'
import styles from '@/styles/ChatWindow.module.css'
import { ChatExecutionPlanPanel } from './ChatExecutionPlanPanel'
import { ChatScrollNavigator } from './ChatScrollNavigator'
import { ChatConfirmationCard } from './ChatConfirmationCard'

export interface ChatConversationState {
  sessionId: string
  messages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  streamingAssistantMessageId?: string
  hasStreamingThinkingBlock: boolean
  liveTraceSummary?: string
  executionGraph?: StreamExecutionGraphPayload | null
  runningLabel: string
}

interface ChatConversationPaneProps {
  conversation: ChatConversationState
  composer: ReactNode
  scrollRef: React.RefObject<HTMLDivElement | null>
  streamSlot?: ReactNode
  variant?: 'default' | 'side'
  onResolveConfirmation?: (approved: boolean) => void
}

export function ChatConversationPane({
  conversation,
  composer,
  scrollRef,
  streamSlot,
  variant = 'default',
  onResolveConfirmation,
}: ChatConversationPaneProps): ReactElement {
  const { t } = useI18n()
  const {
    sessionId,
    messages,
    messageRunMarkers,
    runtime,
    isStreaming,
    streamingAssistantMessageId,
    hasStreamingThinkingBlock,
    liveTraceSummary,
    executionGraph,
    runningLabel,
  } = conversation
  const [runningClock, setRunningClock] = useState(() => Date.now())

  useEffect(() => {
    if (!isStreaming && runtime.status !== 'running') {
      return
    }

    setRunningClock(Date.now())
    const timer = window.setInterval(() => {
      setRunningClock(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(timer)
    }
  }, [isStreaming, runtime.status])

  const inlineNotice = getChatInlineNoticeMeta(runtime, t, {
    liveTraceSummary,
    now: runningClock,
  })
  const messageRunMarkerMap = useMemo(
    () => new Map(messageRunMarkers.map((marker) => [marker.messageId, marker])),
    [messageRunMarkers]
  )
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
  const inlineNoticeMessageId = isStreaming
    ? streamingAssistantMessageId
    : messages.last?.role === 'assistant'
      ? messages.last.id
      : undefined

  return (
    <div className={`${styles.chatPane} ${variant === 'side' ? styles.chatPaneSide : ''}`.trim()}>
      <ChatExecutionPlanPanel runtime={runtime} executionGraph={executionGraph} />

      <ScrollArea ref={scrollRef} className={styles.messageList}>
        <Stack
          className={`${styles.messageListInner} ${
            variant === 'side' ? styles.messageListInnerSide : ''
          }`.trim()}
          gap="lg"
        >
          <List
            items={messages}
            className={styles.messageSequence}
            keyExtractor={(msg) => msg.id}
            renderItem={(msg) => (
              <MessageBubble
                message={msg}
                sessionId={sessionId}
                questionMessage={assistantQuestionMap.get(msg.id) ?? null}
                isStreaming={isStreaming && msg.id === streamingAssistantMessageId}
                runMarker={messageRunMarkerMap.get(msg.id) ?? null}
                inlineNotice={msg.id === inlineNoticeMessageId ? inlineNotice : null}
                showToolDetails
              />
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
            />
          )}
          {runtime.status === 'awaiting-confirmation' && onResolveConfirmation && (
            <ChatConfirmationCard
              message={runtime.awaitingConfirmationMessage}
              onApprove={() => onResolveConfirmation(true)}
              onReject={() => onResolveConfirmation(false)}
            />
          )}
          {isStreaming && !hasStreamingThinkingBlock && !inlineNotice && (
            <div className={styles.thinkingRow}>
              <div className={styles.thinkingText}>
                <span className={styles.thinkingDot} />
                <p>{liveTraceSummary ?? runningLabel}</p>
              </div>
            </div>
          )}
        </Stack>
      </ScrollArea>

      <ChatScrollNavigator scrollRef={scrollRef} />

      <div className={styles.inputDock}>
        <div
          className={`${styles.inputDockInner} ${
            variant === 'side' ? styles.inputDockInnerSide : ''
          }`.trim()}
        >
          {composer}
        </div>
      </div>
    </div>
  )
}
