import { type ReactElement, type ReactNode } from 'react'

import { Inline } from '@velaros/ui/primitives/layout/Inline'

import {
  type ChatNoticeTone,
  renderChatNoticeToneIcon,
} from '@components/business/chat/chatNoticePresentation'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/chat/ChatInteractionNotice.module.css'

export type ChatInteractionNoticeTone = ChatNoticeTone

export interface ChatInteractionNoticeProps {
  tone: ChatInteractionNoticeTone
  title: ReactNode
  description: ReactNode
  icon?: ReactNode
  actions?: ReactNode
}

const cx = StyleUtils.bindCx(styles)

/** 对话内轻量通知条（等待、警告、错误）— 纯展示，不含 runtime 推导。 */
export function ChatInteractionNotice(props: ChatInteractionNoticeProps): ReactElement {
  const { tone, title, description, actions } = props
  const resolvedIcon = 'icon' in props ? props.icon : renderChatNoticeToneIcon(tone)

  return (
    <div className={cx('root', tone)}>
      {resolvedIcon ? <div className={styles.icon}>{resolvedIcon}</div> : null}
      <div className={styles.body}>
        <div className={styles.title}>{title}</div>
        <div className={styles.description}>{description}</div>
        {actions ? (
          <Inline className={styles.actions} gap="sm">
            {actions}
          </Inline>
        ) : null}
      </div>
    </div>
  )
}
