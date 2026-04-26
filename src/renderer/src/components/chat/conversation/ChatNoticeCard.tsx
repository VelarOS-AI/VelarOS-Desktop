import React from 'react'
import { SpinnerGapIcon, WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import { Inline } from '@/components/ui'
import type { ChatRuntimeState } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import type { ChatNoticeMeta } from '@/utils/chatStatus.utils'
import { getChatNoticeMeta } from '@/utils/chatStatus.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ChatNoticeCard.module.css'

interface ChatNoticeCardProps {
  runtime: ChatRuntimeState
  notice?: ChatNoticeMeta | null
  actions?: React.ReactNode
}

const cx = StyleUtils.bindCx(styles)

function NoticeIcon({ tone }: { tone: 'running' | 'warning' | 'error' }): React.ReactElement {
  if (tone === 'running') {
    return <SpinnerGapIcon size={16} className={styles.spinIcon} weight="bold" />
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
}: ChatNoticeCardProps): React.ReactElement | null {
  const { t } = useI18n()
  const notice = overrideNotice ?? getChatNoticeMeta(runtime, t)

  if (!notice) {
    return null
  }

  return (
    <div className={cx('root', notice.tone)}>
      <div className={styles.icon}>
        <NoticeIcon tone={notice.tone} />
      </div>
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
