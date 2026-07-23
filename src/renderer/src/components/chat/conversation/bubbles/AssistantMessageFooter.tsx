import { memo, type ReactElement } from 'react'

import { isBlank } from '@velaros/core'
import type { AppLocale, ChatMessage } from '@velaros/core/types'

import {
  MessageCopyButton,
  MessageCostEstimate,
  MessageTimestamp,
} from '@components/chat/conversation/actions/MessageBubbleActions'
import type { MessageCostEstimate as MessageCostEstimateValue } from '@utils/chat/messageCostEstimate.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

function AssistantMessageFooterInner({
  message,
  answerText,
  answerCostEstimate,
  copyLabel,
  copiedLabel,
  locale,
}: {
  message: ChatMessage
  answerText: string
  answerCostEstimate: Nullable<MessageCostEstimateValue>
  copyLabel: string
  copiedLabel: string
  locale: AppLocale
}): Nullable<ReactElement> {
  if (isBlank(answerText)) return null

  return (
    <div className={styles.assistantCopyFooter}>
      <MessageCopyButton text={answerText} label={copyLabel} copiedLabel={copiedLabel} />
      <div className={styles.assistantMessageMeta}>
        <MessageCostEstimate estimate={answerCostEstimate} locale={locale} />
        <MessageTimestamp timestamp={message.timestamp} locale={locale} />
      </div>
    </div>
  )
}

export const AssistantMessageFooter = memo(AssistantMessageFooterInner)

AssistantMessageFooter.displayName = 'AssistantMessageFooter'
