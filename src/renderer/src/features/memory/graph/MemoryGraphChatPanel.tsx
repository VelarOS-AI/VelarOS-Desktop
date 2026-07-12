import {
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  ArrowUpIcon,
  ChatCircleTextIcon,
  ChatTeardropDotsIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react'

import type { ChatMessage } from '@velaros/core/types'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'

import {
  AssistantMessageBubble,
  getMessageDisplayText,
  UserMessageBubble,
} from './MemoryGraphChatBubbles'

import styles from '@/styles/features/memory/MemoryGraphChat.module.css'

export { resolveMemoryGraphChatExpanded } from './memoryGraphChatExpansion'

const CHAT_MESSAGES_HEIGHT_KEY = 'velaros-memory-graph-chat-messages-height'
const DEFAULT_MESSAGES_HEIGHT = 320
const MIN_MESSAGES_HEIGHT = 120

function clampMessagesHeight(height: number): number {
  const max = Math.min(560, Math.round(window.innerHeight * 0.55))
  return Math.max(MIN_MESSAGES_HEIGHT, Math.min(max, Math.round(height)))
}

function readStoredMessagesHeight(): number {
  const stored = localStorage.getItem(CHAT_MESSAGES_HEIGHT_KEY)
  if (!stored) return DEFAULT_MESSAGES_HEIGHT
  const parsed = +stored
  return Number.isFinite(parsed) ? clampMessagesHeight(parsed) : DEFAULT_MESSAGES_HEIGHT
}

function useChatMessagesHeight() {
  const [height, setHeight] = useState(readStoredMessagesHeight)
  const [isResizing, setIsResizing] = useState(false)
  const heightRef = useRef(height)

  useEffect(() => {
    heightRef.current = height
  }, [height])

  useEffect(() => {
    const onResize = () => setHeight((current) => clampMessagesHeight(current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onResizePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = heightRef.current
    setIsResizing(true)
    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEvent: PointerEvent) => {
      const delta = startY - moveEvent.clientY
      setHeight(clampMessagesHeight(startHeight + delta))
    }

    const onUp = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      setIsResizing(false)
      localStorage.setItem(CHAT_MESSAGES_HEIGHT_KEY, String(heightRef.current))
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [])

  return { height, isResizing, onResizePointerDown }
}

interface MemoryGraphChatPanelProps {
  messages: ChatMessage[]
  sessionId: string
  isStreaming: boolean
  initError: Nullable<string>
  note: string
  setNote: (value: string) => void
  chatEndRef: RefObject<Nullable<HTMLDivElement>>
  composerRef?: RefObject<Nullable<HTMLTextAreaElement>>
  placeholder: string
  isChatCollapsed: boolean
  isChatExpanded: boolean
  hasChatActivity: boolean
  sessionReady: boolean
  onChatExpandedChange: (expanded: boolean) => void
  onSend: () => void
  onStop: () => void
}

export function MemoryGraphChatPanel({
  messages,
  sessionId,
  isStreaming,
  initError,
  note,
  setNote,
  chatEndRef,
  composerRef,
  placeholder,
  isChatCollapsed,
  isChatExpanded,
  hasChatActivity,
  sessionReady,
  onChatExpandedChange,
  onSend,
  onStop,
}: MemoryGraphChatPanelProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('MemoryGraphChatPanel')
  const { height: messagesHeight, isResizing, onResizePointerDown } = useChatMessagesHeight()
  const canSend = sessionReady && !isStreaming && !note.trim().isEmpty
  const showIdleMark = !isChatExpanded && !isChatCollapsed
  const chatStackStateClassName =
    isChatExpanded || isChatCollapsed ? 'mg-chat-stack-expanded' : 'mg-chat-stack-idle'

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        if (canSend) onChatExpandedChange(true)
        void onSend()
      }
    },
    [canSend, onChatExpandedChange, onSend]
  )

  const handleComposerSurfaceMouseDown = useCallback(() => {
    composerRef?.current?.focus()
  }, [composerRef])

  const handleOpenChatClick = useCallback(() => {
    onChatExpandedChange(true)
    timers.nextFrame(() => composerRef?.current?.focus(), {
      label: 'memoryGraphChat.open.focus',
    })
  }, [composerRef, onChatExpandedChange, timers])

  const handleSendButtonClick = useCallback(() => {
    if (isStreaming) {
      onStop()
      return
    }

    if (canSend) onChatExpandedChange(true)
    void onSend()
  }, [canSend, isStreaming, onChatExpandedChange, onSend, onStop])

  return (
    <section className={styles.chatRoot}>
      <div className={`mg-chat-stack ${chatStackStateClassName} ${styles.chatStack}`}>
        {hasChatActivity && isChatExpanded && (
          <div
            className={`mg-panel mg-chat-messages ${styles.chatMessages} ${isResizing ? styles.chatMessagesResizing : ''}`}
            style={{ height: messagesHeight }}
          >
            <button
              type="button"
              className={styles.chatCloseButton}
              onClick={() => onChatExpandedChange(false)}
              aria-label={t('memoryPage.graphChatClose')}
              title={t('memoryPage.graphChatClose')}
            >
              <XIcon size={13} weight="bold" />
            </button>

            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={t('memoryPage.graphChatResize')}
              onPointerDown={onResizePointerDown}
              className={styles.chatResizeHandle}
            >
              <span className={styles.chatResizeBar} />
            </div>

            <div className={styles.chatMessagesBody}>
              {!!initError && <div className={styles.chatError}>{initError}</div>}

              <div className={styles.chatMessageList}>
                {messages.map((message) =>
                  message.role === 'user' ? (
                    <UserMessageBubble key={message.id} text={getMessageDisplayText(message)} />
                  ) : (
                    <AssistantMessageBubble
                      key={message.id}
                      message={message}
                      sessionId={sessionId}
                    />
                  )
                )}

                {isStreaming && messages.last?.role !== 'assistant' && (
                  <AssistantMessageBubble
                    sessionId={sessionId}
                    message={{
                      id: '__streaming__',
                      role: 'assistant',
                      blocks: [{ type: 'text', text: t('memoryPage.graphChatThinking') }],
                      timestamp: Date.now(),
                    }}
                    isStreaming
                  />
                )}

                <div ref={chatEndRef} />
              </div>
            </div>
          </div>
        )}

        <div className={`mg-panel mg-chat-composer-row ${styles.chatComposerRow}`}>
          {showIdleMark && (
            <div className={styles.chatIdleMark} aria-hidden>
              <ChatTeardropDotsIcon
                size={20}
                weight="duotone"
                className={styles.chatIdleMarkIcon}
              />
            </div>
          )}
          {isChatCollapsed && (
            <button
              type="button"
              className={styles.chatOpenButton}
              onClick={handleOpenChatClick}
              aria-label={t('memoryPage.graphChatOpen')}
              title={t('memoryPage.graphChatOpen')}
            >
              <ChatCircleTextIcon size={18} weight="duotone" />
            </button>
          )}

          <div
            className={styles.chatInputSurface}
            onMouseDown={handleComposerSurfaceMouseDown}
          >
            <textarea
              ref={composerRef}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={placeholder}
              rows={1}
              className={styles.chatTextarea}
              onInput={(event) => {
                const element = event.currentTarget
                element.style.height = 'auto'
                element.style.height = `${Math.min(element.scrollHeight, 160)}px`
              }}
            />
          </div>
          <button
            type="button"
            onClick={handleSendButtonClick}
            disabled={!sessionReady || (!isStreaming && note.trim().isEmpty)}
            className={`${styles.chatSendButton} ${isStreaming ? styles.chatSendButtonStop : styles.chatSendButtonSend}`}
            title={isStreaming ? t('memoryPage.graphChatStop') : t('memoryPage.graphChatSend')}
          >
            <span className={styles.chatSendButtonIcon}>
              {isStreaming ? (
                <StopIcon size={12} weight="fill" />
              ) : (
                <ArrowUpIcon size={16} weight="bold" />
              )}
            </span>
          </button>
        </div>
      </div>
    </section>
  )
}
