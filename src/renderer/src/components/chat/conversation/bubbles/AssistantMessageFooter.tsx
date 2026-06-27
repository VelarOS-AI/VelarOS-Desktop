import { memo, type ReactElement } from 'react'

import type { AppLocale, ChatMessage, SessionLineageContext } from '@velaros/core/types'

import {
  MessageCopyButton,
  MessageCostEstimate,
  MessageMemoryButton,
  MessageTimestamp,
} from '@components/chat/conversation/actions/MessageBubbleActions'
import type { MessageCostEstimate as MessageCostEstimateValue } from '@utils/chat/messageCostEstimate.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

function AssistantMessageFooterInner({
  message,
  sessionId,
  sessionLineage,
  workspaceContextId,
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
  workspaceContextId?: LooseOptional<string>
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
      <MessageCopyButton
        text={answerText}
        label={copyLabel}
        copiedLabel={copiedLabel}
      />
      {questionMessage && (
        <MessageMemoryButton
          sessionId={sessionId}
          sessionLineage={sessionLineage}
          workspaceContextId={workspaceContextId}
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

export const AssistantMessageFooter = memo(AssistantMessageFooterInner)

AssistantMessageFooter.displayName = 'AssistantMessageFooter'
