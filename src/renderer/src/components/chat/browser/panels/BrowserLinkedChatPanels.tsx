import type { ReactElement, ReactNode } from 'react'
import { ExternalLink, MessageSquare } from 'lucide-react'
import { IconButton } from '@/components/ui/buttons/IconButton'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/chat/ChatWindow.module.css'
import { BrowserChatPopoutWindow } from '@/components/chat/browser/panels/BrowserChatPopoutWindow'

interface BrowserLinkedChatPaneProps {
  chatPane: ReactNode
  isVisible: boolean
  onOpenPopout: () => void
}

interface BrowserLinkedChatPopoutProps {
  chatPane: ReactNode
  isOpen: boolean
  onClose: () => void
}

export function BrowserLinkedChatPane({
  chatPane,
  isVisible,
  onOpenPopout,
}: BrowserLinkedChatPaneProps): ReactElement | null {
  const { t } = useI18n()

  if (!isVisible) {
    return null
  }

  return (
    <section className={styles.browserSideChatPanel} aria-label={t('browser.linkedChat')}>
      <header className={styles.browserSideChatHeader}>
        <div className={styles.browserSideChatTitle}>
          <MessageSquare size={14} strokeWidth={1.8} />
          <span>{t('browser.linkedChat')}</span>
        </div>
        <IconButton
          label={t('browser.openLinkedChatWindow')}
          size="icon-sm"
          variant="ghost"
          className={styles.browserSideChatAction}
          onClick={onOpenPopout}
        >
          <ExternalLink size={14} strokeWidth={1.8} />
        </IconButton>
      </header>
      <div className={styles.browserSideChatBody}>{chatPane}</div>
    </section>
  )
}

export function BrowserLinkedChatPopout({
  chatPane,
  isOpen,
  onClose,
}: BrowserLinkedChatPopoutProps): ReactElement | null {
  const { t } = useI18n()

  if (!isOpen) {
    return null
  }

  return (
    <BrowserChatPopoutWindow title={t('browser.linkedChatWindow')} onClose={onClose}>
      <section
        className={styles.browserChatPopoutWindow}
        role="dialog"
        aria-label={t('browser.linkedChatWindow')}
      >
        <div className={styles.browserChatPopoutBody}>{chatPane}</div>
      </section>
    </BrowserChatPopoutWindow>
  )
}
