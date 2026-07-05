import {
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ArrowUpIcon, SparkleIcon, StopIcon } from '@phosphor-icons/react'

import type { ChatMessage } from '@velaros/core/types'

import { useI18n } from '@/i18n'

import {
  AssistantMessageBubble,
  getMessageDisplayText,
  UserMessageBubble,
} from './MemoryGraphChatBubbles'

import styles from '@/styles/features/memory/MemoryGraphChat.module.css'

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
  const parsed = Number(stored)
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
  chatEndRef: RefObject<HTMLDivElement | null>
  composerRef?: RefObject<HTMLTextAreaElement | null>
  placeholder: string
  isChatExpanded: boolean
  hasChatActivity: boolean
  sessionReady: boolean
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
  isChatExpanded,
  hasChatActivity,
  sessionReady,
  onSend,
  onStop,
}: MemoryGraphChatPanelProps): ReactElement {
  const { t } = useI18n()
  const { height: messagesHeight, isResizing, onResizePointerDown } = useChatMessagesHeight()

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        void onSend()
      }
    },
    [onSend]
  )

  const handleComposerSurfaceMouseDown = useCallback(() => {
    composerRef?.current?.focus()
  }, [composerRef])

  return (
    <section className={styles.chatRoot}>
      {!isChatExpanded ? (
        <div className={styles.chatIdleMark} aria-hidden>
          <SparkleIcon size={22} weight="duotone" className={styles.chatIdleMarkIcon} />
        </div>
      ) : null}

      <div className={`mg-chat-stack ${isChatExpanded ? 'mg-chat-stack-expanded' : 'mg-chat-stack-idle'} ${styles.chatStack}`}>
        {hasChatActivity ? (
          <div
            className={`mg-panel mg-chat-messages ${styles.chatMessages} ${isResizing ? styles.chatMessagesResizing : ''}`}
            style={{ height: messagesHeight }}
          >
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
              {initError ? <div className={styles.chatError}>{initError}</div> : null}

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

                {isStreaming && messages.last?.role !== 'assistant' ? (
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
                ) : null}

                <div ref={chatEndRef} />
              </div>
            </div>
          </div>
        ) : null}

        <div className={`mg-chat-composer-row ${styles.chatComposerRow}`}>
          <div
            className={`mg-panel mg-chat-input-surface ${styles.chatInputSurface}`}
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
            onClick={isStreaming ? onStop : onSend}
            disabled={!sessionReady || (!isStreaming && note.trim().isEmpty)}
            className={`${styles.chatSendButton} ${isStreaming ? styles.chatSendButtonStop : `${styles.chatSendButtonSend} mg-chat-send-button`}`}
            title={isStreaming ? t('memoryPage.graphChatStop') : t('memoryPage.graphChatSend')}
          >
            {!isStreaming ? (
              <span className={styles.chatSendButtonLiquid} aria-hidden>
                <span className={styles.chatSendLiquidFill} />
                <span className={`${styles.chatSendLiquidWave} ${styles.chatSendLiquidWave1}`} />
                <span className={`${styles.chatSendLiquidWave} ${styles.chatSendLiquidWave2}`} />
                <span className={`${styles.chatSendLiquidWave} ${styles.chatSendLiquidWave3}`} />
                <span className={styles.chatSendLiquidSheen} />
              </span>
            ) : null}
            <span className={styles.chatSendButtonIcon}>
              {isStreaming ? <StopIcon size={12} weight="fill" /> : <ArrowUpIcon size={16} weight="bold" />}
            </span>
          </button>
        </div>
      </div>
    </section>
  )
}
