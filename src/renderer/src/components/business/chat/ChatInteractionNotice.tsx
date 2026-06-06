import { type ReactElement, type ReactNode } from 'react'
import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'

import { Inline } from '@velaros/ui'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/chat/ChatInteractionNotice.module.css'

export type ChatInteractionNoticeTone = 'running' | 'warning' | 'error'

export interface ChatInteractionNoticeProps {
  tone: ChatInteractionNoticeTone
  title: ReactNode
  description: ReactNode
  icon?: ReactNode
  actions?: ReactNode
}

const cx = StyleUtils.bindCx(styles)

function defaultIcon(tone: ChatInteractionNoticeTone): Nullable<ReactElement> {
  switch (tone) {
    case 'running':
      return null
    case 'error':
      return <XCircleIcon size={16} weight="fill" />
    default:
      return <WarningCircleIcon size={16} weight="fill" />
  }
}

/** 对话内轻量通知条（等待、警告、错误）— 纯展示，不含 runtime 推导。 */
export function ChatInteractionNotice({
  tone,
  title,
  description,
  icon,
  actions,
}: ChatInteractionNoticeProps): ReactElement {
  const resolvedIcon = icon === undefined ? defaultIcon(tone) : icon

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
