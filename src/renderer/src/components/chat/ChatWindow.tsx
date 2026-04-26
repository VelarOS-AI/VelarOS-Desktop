import type { ReactElement, ReactNode } from 'react'
import { ChatDebugPane, type ChatDebugPaneState } from '@/components'
import styles from '@/styles/ChatWindow.module.css'

interface ChatWindowProps {
  mainPane: ReactNode
  overlay?: ReactNode
  debug: ChatDebugPaneState
}

export function ChatWindow({ mainPane, overlay, debug }: ChatWindowProps): ReactElement {
  return (
    <div className={styles.root}>
      <div className={styles.layout}>
        <div className={styles.mainPaneSlot}>
          {mainPane}
          {overlay}
        </div>
        <ChatDebugPane debug={debug} />
      </div>
    </div>
  )
}
