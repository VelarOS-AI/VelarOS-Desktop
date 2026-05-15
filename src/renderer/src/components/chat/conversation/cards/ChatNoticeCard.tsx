import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { Inline } from '@velaros/ui-foundation'

import { type ChatRuntimeState } from '@hooks/chat'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { getChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/conversation/cards/ChatNoticeCard.module.css'

interface ChatNoticeCardProps {
  runtime: ChatRuntimeState
  notice?: ChatNoticeMeta | null
  actions?: ReactNode
}

const cx = StyleUtils.bindCx(styles)

function renderNoticeIcon({
  tone,
}: {
  tone: 'running' | 'warning' | 'error'
}): ReactElement | null {
  if (tone === 'running') {
    return null
  }

  if (tone === 'error') {
    return <XCircleIcon size={16} weight="fill" />
  }

  return <WarningCircleIcon size={16} weight="fill" />
}

export function ChatNoticeCard({
  runtime,
  notice: overrideNotice,
  actions,
}: ChatNoticeCardProps): ReactElement | null {
  const { t } = useI18n()
  const notice = overrideNotice ?? getChatNoticeMeta(runtime, t)

  if (!notice) {
    return null
  }

  const icon = renderNoticeIcon({ tone: notice.tone })

  return (
    <div className={cx('root', notice.tone)}>
      {icon && <div className={styles.icon}>{icon}</div>}
      <div className={styles.body}>
        <div className={styles.title}>{notice.title}</div>
        <div className={styles.description}>{notice.description}</div>
        {actions && (
          <Inline className={styles.actions} gap="sm">
            {actions}
          </Inline>
        )}
      </div>
    </div>
  )
}
