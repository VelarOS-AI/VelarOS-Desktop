import type { CSSProperties, ReactElement, ReactNode } from 'react'

import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/ChatWindow.module.css'

interface ChatWindowProps {
  mainPane: ReactNode
  sidePane?: ReactNode
  sidePaneClassName?: string
  sidePaneStyle?: CSSProperties
  overlay?: ReactNode
}

export function ChatWindow({
  mainPane,
  sidePane,
  sidePaneClassName,
  sidePaneStyle,
  overlay,
}: ChatWindowProps): ReactElement {
  const { t } = useI18n()
  const sidePaneClass = sidePaneClassName
    ? `${styles.chatSidePaneSlot} ${sidePaneClassName}`
    : styles.chatSidePaneSlot

  return (
    <section className={styles.root} aria-label={t('chat.workspaceAriaLabel')}>
      <div className={styles.layout}>
        <div className={styles.mainPaneSlot}>
          {mainPane}
          {overlay}
        </div>
        {sidePane && (
          <aside className={sidePaneClass} style={sidePaneStyle}>
            {sidePane}
          </aside>
        )}
      </div>
    </section>
  )
}
