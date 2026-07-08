import { memo, type ReactElement } from 'react'

import type { AppLocale, ChatMessage, SessionLineageContext } from '@velaros/core/types'

import {
  MessageCopyButton,
  MessageCostEstimate,
  MessageMemoryButton,
  MessageTimestamp,
} from '@components/chat/conversation/actions/MessageBubbleActions'
import { getSavedMemoryFromMessageBlocks } from '@hooks/chat/messages/chatMessageMemoryAction.pure'
import type { MessageCostEstimate as MessageCostEstimateValue } from '@utils/chat/messageCostEstimate.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

function AssistantMessageFooterInner({
  message,
  sessionId,
  sessionLineage,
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
  sessionLineage?: LooseOptional<SessionLineageContext>
  questionMessage: Nullable<ChatMessage>
  questionText: string
  answerText: string
  answerCostEstimate: Nullable<MessageCostEstimateValue>
  copyLabel: string
  copiedLabel: string
  locale: AppLocale
}): Nullable<ReactElement> {
  if (answerText.isBlank) return null

  return (
    <div className={styles.assistantCopyFooter}>
      <MessageCopyButton text={answerText} label={copyLabel} copiedLabel={copiedLabel} />
      {questionMessage && (
        <MessageMemoryButton
          sessionId={sessionId}
          sessionLineage={sessionLineage}
          questionMessageId={questionMessage.id}
          assistantMessageId={message.id}
          existingSavedMemory={getSavedMemoryFromMessageBlocks(message.blocks)}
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

export const AssistantMessageFooter = memo(AssistantMessageFooterInner)

AssistantMessageFooter.displayName = 'AssistantMessageFooter'
