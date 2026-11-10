import type { ReactElement, ReactNode } from 'react'

import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'
import { LinkedChatPanel, LinkedChatPopout } from '@/features/chat/surfaces/LinkedChatPanel'
import { useI18n } from '@/i18n/core/I18nContext'

interface BrowserLinkedChatPaneProps {
  chatPane: ReactNode
  isVisible: boolean
  navigatorAvailable: boolean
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
  navigatorAvailable,
  onOpenPopout,
}: BrowserLinkedChatPaneProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (!isVisible) return null

  return (
    <LinkedChatPanel
      title={t('browser.linkedChat')}
      chatPane={chatPane}
      navigatorAvailable={navigatorAvailable}
      toggleNavigatorLabel={t('chat.toggleScrollNavigator')}
      openPopoutLabel={t('browser.openLinkedChatWindow')}
      onOpenPopout={onOpenPopout}
    />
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
    <LinkedChatPopout
      title={t('browser.linkedChatWindow')}
      windowName={BrowserChatPopoutWindowFrameName}
      chatPane={chatPane}
      isOpen
      onClose={onClose}
    />
  )
}
