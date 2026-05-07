import type { ReactElement } from 'react'
import type { ChatMessageActionRowViewModel } from '@/hooks/chat/useChatMessageActionViewModel'
import { MessageActionRow } from './MessageActionRow'
import styles from '@/styles/MessageBubble.module.css'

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
