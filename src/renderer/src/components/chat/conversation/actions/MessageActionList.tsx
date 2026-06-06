import { memo, type ReactElement } from 'react'

import { MessageActionRow } from '@components/chat/conversation/actions/MessageActionRow'
import type { ChatMessageActionRowViewModel } from '@hooks/chat/messages/useChatMessageActionViewModel'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

function MessageActionListInner({
  rows,
  revealLabel,
}: {
  rows: ChatMessageActionRowViewModel[]
  revealLabel: string
}): Nullable<ReactElement> {
  if (!rows.length) return null

  return (
    <div className={styles.actionList}>
      {rows.map((row) => (
        <MessageActionRow
          key={row.item.key}
          item={row.item}
          displayTitle={row.displayTitle}
          onClick={row.onClick}
          onReveal={row.onReveal}
          revealLabel={revealLabel}
        />
      ))}
    </div>
  )
}

export const MessageActionList = memo(MessageActionListInner)
MessageActionList.displayName = 'MessageActionList'
