import type { CSSProperties, ReactElement, ReactNode } from 'react'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/chat/ChatWindow.module.css'

interface ChatWindowProps {
  tourId?: string
  mainPane: ReactNode
  sidePane?: ReactNode
  sidePaneClassName?: string
  sidePaneStyle?: CSSProperties
}

export function ChatWindow({
  tourId,
  mainPane,
  sidePane,
  sidePaneClassName,
  sidePaneStyle,
}: ChatWindowProps): ReactElement {
  const { t } = useI18n()
  const sidePaneClass = sidePaneClassName
    ? `${styles.chatSidePaneSlot} ${sidePaneClassName}`
    : styles.chatSidePaneSlot

  return (
    <section
      className={styles.root}
      data-tour-id={tourId}
      aria-label={t('chat.workspaceAriaLabel')}
    >
      <div className={styles.layout}>
        <div className={styles.mainPaneSlot}>{mainPane}</div>
        {sidePane && (
          <aside className={sidePaneClass} style={sidePaneStyle}>
            {sidePane}
          </aside>
        )}
      </div>
    </section>
  )
}
