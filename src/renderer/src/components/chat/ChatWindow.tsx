import type { ReactElement, ReactNode } from 'react'
import styles from '@/styles/ChatWindow.module.css'

interface ChatWindowProps {
  mainPane: ReactNode
  sidePane?: ReactNode
  sidePaneKind?: 'browser' | 'chat'
  overlay?: ReactNode
}

export function ChatWindow({
  mainPane,
  sidePane,
  sidePaneKind = 'browser',
  overlay,
}: ChatWindowProps): ReactElement {
  const sidePaneClassName =
    sidePaneKind === 'chat' ? styles.chatSidePaneSlot : styles.browserPaneSlot

  return (
    <div className={styles.root}>
      <div className={styles.layout}>
        <div className={styles.mainPaneSlot}>
          {mainPane}
          {overlay}
        </div>
        {sidePane && <aside className={sidePaneClassName}>{sidePane}</aside>}
      </div>
    </div>
  )
}
