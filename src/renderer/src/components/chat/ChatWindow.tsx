import type { ReactElement, ReactNode } from 'react'
import styles from '@/styles/ChatWindow.module.css'

interface ChatWindowProps {
  mainPane: ReactNode
  sidePane?: ReactNode
  overlay?: ReactNode
}

export function ChatWindow({
  mainPane,
  sidePane,
  overlay,
}: ChatWindowProps): ReactElement {
  return (
    <div className={styles.root}>
      <div className={styles.layout}>
        <div className={styles.mainPaneSlot}>
          {mainPane}
          {overlay}
        </div>
        {sidePane && <aside className={styles.chatSidePaneSlot}>{sidePane}</aside>}
      </div>
    </div>
  )
}
