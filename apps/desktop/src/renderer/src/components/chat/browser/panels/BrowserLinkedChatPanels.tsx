import { ArrowSquareOutIcon, ChatCircleIcon, ListMagnifyingGlassIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactElement, ReactNode } from 'react'

import { BrowserChatPopoutWindow } from '@components/chat/browser/panels/BrowserChatPopoutWindow'
import {
  toggleSideChatScrollNavigator,
  useSideChatScrollNavigatorHidden,
} from '@/features/chat/surfaces/chatScrollNavigatorStore'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatWindow.module.css'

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
}: BrowserLinkedChatPaneProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const navigatorHidden = useSideChatScrollNavigatorHidden()

  if (!isVisible) return null

  return (
    <section className={styles.browserSideChatPanel} aria-label={t('browser.linkedChat')}>
      <header className={styles.browserSideChatHeader}>
        <div className={styles.browserSideChatTitle}>
          <ChatCircleIcon size={14} />
          <Text>{t('browser.linkedChat')}</Text>
        </div>
        {/* 滚动导航栏的显隐归这条头部——它是「属于这段对话」的那一条。 */}
        <IconButton
          label={t('chat.toggleScrollNavigator')}
          title={t('chat.toggleScrollNavigator')}
          size="icon-sm"
          variant="ghost"
          className={styles.browserSideChatAction}
          aria-pressed={!navigatorHidden}
          data-active={!navigatorHidden}
          onClick={toggleSideChatScrollNavigator}
        >
          <ListMagnifyingGlassIcon size={14} />
        </IconButton>
        <IconButton
          label={t('browser.openLinkedChatWindow')}
          size="icon-sm"
          variant="ghost"
          className={styles.browserSideChatAction}
          onClick={onOpenPopout}
        >
          <ArrowSquareOutIcon size={14} />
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
}: BrowserLinkedChatPopoutProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (!isOpen) return null

  return (
    <BrowserChatPopoutWindow title={t('browser.linkedChatWindow')} onClose={onClose}>
      <section
        className={styles.browserChatPopoutWindow}
        role="dialog"
        aria-label={t('browser.linkedChatWindow')}
      >
        <div className={styles.browserChatPopoutDragSafeArea} aria-hidden="true" />
        <div className={styles.browserChatPopoutBody}>{chatPane}</div>
      </section>
    </BrowserChatPopoutWindow>
  )
}
