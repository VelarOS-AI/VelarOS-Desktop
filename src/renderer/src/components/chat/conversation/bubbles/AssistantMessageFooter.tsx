import type { ReactElement } from 'react'
import type { AppLocale, ChatMessage } from '@shared/types'
import type { MessageCostEstimate as MessageCostEstimateValue } from '@/utils/chat/messageCostEstimate.utils'
import {
  MessageCopyButton,
  MessageCostEstimate,
  MessageMemoryButton,
  MessageTimestamp,
} from '@/components/chat/conversation/actions/MessageBubbleActions'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function AssistantMessageFooter({
  message,
  sessionId,
  questionMessage,
  questionText,
  answerText,
  answerCostEstimate,
  copyLabel,
  copiedLabel,
  locale,
}: {
  message: ChatMessage
  sessionId: string
  questionMessage: ChatMessage | null
  questionText: string
  answerText: string
  answerCostEstimate: MessageCostEstimateValue | null
  copyLabel: string
  copiedLabel: string
  locale: AppLocale
}): ReactElement | null {
  if (answerText.isBlank) {
    return null
  }

  return (
    <div className={styles.assistantCopyFooter}>
      <MessageCopyButton
        text={answerText}
        label={copyLabel}
        copiedLabel={copiedLabel}
      />
      {questionMessage && (
        <MessageMemoryButton
          sessionId={sessionId}
          questionMessageId={questionMessage.id}
          assistantMessageId={message.id}
          question={questionText}
          answer={answerText}
        />
      )}
      <div className={styles.assistantMessageMeta}>
        <MessageCostEstimate estimate={answerCostEstimate} locale={locale} />
        <MessageTimestamp timestamp={message.timestamp} locale={locale} />
      </div>
    </div>
  )
}
