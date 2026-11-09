import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import type { ReactElement, ReactNode } from 'react'

import {
  ChatScrollNavigatorVisibilityToggle,
  useChatScrollNavigatorHidden,
} from '@velaros-ai/ui/conversation'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { ChatPopoutWindow } from './ChatPopoutWindow'
import { sideChatScrollNavigatorVisibilityStore } from './chatScrollNavigatorStore'

import styles from '@/styles/features/chat/LinkedChatPanel.module.css'

interface LinkedChatPanelProps {
  title: string
  chatPane: ReactNode
  openPopoutLabel: string
  toggleNavigatorLabel: string
  navigatorAvailable?: boolean
  onOpenPopout: () => void
}

interface LinkedChatPopoutProps {
  title: string
  windowName: string
  chatPane: ReactNode
  isOpen: boolean
  onClose: () => void
}

/** 浏览器舞台、Mod 舞台等左右分栏页面共用的联动聊天栏。 */
export function LinkedChatPanel({
  title,
  chatPane,
  openPopoutLabel,
  toggleNavigatorLabel,
  navigatorAvailable = true,
  onOpenPopout,
}: LinkedChatPanelProps): ReactElement {
  const navigatorHidden = useChatScrollNavigatorHidden(sideChatScrollNavigatorVisibilityStore)

  return (
    <section className={styles.panel} aria-label={title}>
      <header className={styles.header}>
        <div className={styles.title}>
          <ChatCircleIcon size={14} />
          <span>{title}</span>
        </div>
        <div className={styles.actions}>
          {navigatorAvailable && (
            <ChatScrollNavigatorVisibilityToggle
              hidden={navigatorHidden}
              label={toggleNavigatorLabel}
              title={toggleNavigatorLabel}
              iconSize={14}
              size="icon-sm"
              variant="ghost"
              className={styles.action}
              onHiddenChange={sideChatScrollNavigatorVisibilityStore.setHidden}
            />
          )}
          <IconButton
            label={openPopoutLabel}
            title={openPopoutLabel}
            size="icon-sm"
            variant="ghost"
            className={styles.action}
            onClick={onOpenPopout}
          >
            <ArrowSquareOutIcon size={14} />
          </IconButton>
        </div>
      </header>
      <div className={styles.body}>{chatPane}</div>
    </section>
  )
}

export function LinkedChatPopout({
  title,
  windowName,
  chatPane,
  isOpen,
  onClose,
}: LinkedChatPopoutProps): Nullable<ReactElement> {
  if (!isOpen) return null

  return (
    <ChatPopoutWindow title={title} windowName={windowName} onClose={onClose}>
      <section className={styles.popoutWindow} role="dialog" aria-label={title}>
        <div className={styles.popoutDragSafeArea} aria-hidden="true" />
        <div className={styles.popoutBody}>{chatPane}</div>
      </section>
    </ChatPopoutWindow>
  )
}
