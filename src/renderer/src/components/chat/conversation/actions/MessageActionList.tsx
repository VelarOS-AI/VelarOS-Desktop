import type { ReactElement } from 'react'
import type { ChatMessageActionRowViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'
import { MessageActionRow } from '@/components/chat/conversation/actions/MessageActionRow'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function MessageActionList({
  rows,
  revealLabel,
}: {
  rows: ChatMessageActionRowViewModel[]
  revealLabel: string
}): ReactElement | null {
  if (!rows.length) {
    return null
  }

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
