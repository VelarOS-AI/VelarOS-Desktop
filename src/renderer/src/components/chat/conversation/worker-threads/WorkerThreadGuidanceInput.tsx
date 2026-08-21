import { type KeyboardEvent, type ReactElement, useCallback, useRef, useState } from 'react'
import { PaperPlaneRightIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { ChatMessage } from '@velaros-ai/agent/protocol'
import { isBlank, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'

import type { ChatWorkerThread } from '@hooks/chat'
import { useAutoResize } from '@hooks/ui/useAutoResize'
import { ChatComposerInputMaxChars, clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { isWorkerThreadActive } from './workerThreadPresentation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const WorkerThreadGuidanceInputMaxHeight = 96
const log = Log.tag('worker-thread-guidance-input')

interface WorkerThreadGuidanceInputProps {
  sessionId: string
  thread: ChatWorkerThread
  onGuidanceSent?: (message: ChatMessage) => void
  onSendGuidance?: (message: string) => Promise<boolean>
}

function createGuidanceUserMessage(threadId: string, text: string): ChatMessage {
  const timestamp = Date.now()
  return {
    id: `${threadId}:guidance:${timestamp}`,
    role: 'user',
    conversationKind: 'run-guidance',
    blocks: [{ type: 'text', text }],
    timestamp,
    guidanceStatus: 'sent',
  }
}

export function WorkerThreadGuidanceInput({
  sessionId,
  thread,
  onGuidanceSent,
  onSendGuidance,
}: WorkerThreadGuidanceInputProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const [message, setMessage] = useState('')
  const [isSending, setIsSending] = useState(false)
  const isComposingRef = useRef(false)
  const textareaRef = useAutoResize(message, { maxHeight: WorkerThreadGuidanceInputMaxHeight })

  const handleSend = useCallback(async (): Promise<void> => {
    const trimmed = message.trim()
    if (!trimmed || isSending || !isWorkerThreadActive(thread)) return

    setIsSending(true)
    try {
      if (onSendGuidance) {
        const relayed = await onSendGuidance(trimmed)
        if (!relayed) {
          throw new AppError('VALIDATION', t('chat.workerThreadGuidanceUnavailable'))
        }
      } else {
        const response = Result.unwrap(
          await rendererIpc.chat.relaySubAgentGuidance({
            sessionId,
            threadId: thread.threadId,
            message: trimmed,
          })
        )
        if (!response.relayed) {
          throw new AppError('VALIDATION', t('chat.workerThreadGuidanceUnavailable'))
        }
      }

      onGuidanceSent?.(createGuidanceUserMessage(thread.threadId, trimmed))
      setMessage('')
    } catch (error) {
      log.debug('发送 worker thread 指导失败，可能已在输入期间结束', {
        error: String(error),
        sessionId,
        threadId: thread.threadId,
      })
    } finally {
      setIsSending(false)
    }
  }, [isSending, message, onGuidanceSent, onSendGuidance, sessionId, t, thread])

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (isComposingRef.current) return

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  if (!isWorkerThreadActive(thread)) return null

  const canSend = !isSending && !isBlank(message.trim())

  return (
    <div
      className={styles.workerThreadGuidanceInput}
      role="group"
      aria-label={t('chat.workerThreadGuidanceInputAriaLabel')}
    >
      <Textarea
        ref={textareaRef}
        value={message}
        maxLength={ChatComposerInputMaxChars}
        rows={1}
        size="sm"
        variant="bare"
        className={styles.workerThreadGuidanceTextarea}
        placeholder={t('chat.workerThreadGuidancePlaceholder')}
        disabled={isSending}
        onChange={(event) => {
          const limited = clampChatComposerInput(event.currentTarget.value)
          setMessage(limited.value)
        }}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => {
          isComposingRef.current = true
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        className={styles.workerThreadGuidanceSendButton}
        aria-label={t('chat.workerThreadGuidanceSend')}
        title={t('chat.workerThreadGuidanceSend')}
        disabled={!canSend}
        onClick={() => {
          void handleSend()
        }}
      >
        {isSending && <SpinnerGapIcon size={15} className={styles.workerThreadGuidanceSpinner} />}
        <PaperPlaneRightIcon size={15} />
      </Button>
    </div>
  )
}
