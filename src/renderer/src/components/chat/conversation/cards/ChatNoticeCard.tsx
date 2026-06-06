import { memo, type ReactElement, type ReactNode } from 'react'
import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'

import { Inline } from '@velaros/ui-foundation'

import { type ChatRuntimeState } from '@hooks/chat'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { getChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/cards/ChatNoticeCard.module.css'

interface ChatNoticeCardProps {
  runtime: ChatRuntimeState
  notice?: LooseOptional<ChatNoticeMeta>
  actions?: ReactNode
}

const cx = StyleUtils.bindCx(styles)

function renderNoticeIcon({
  tone,
}: {
  tone: 'running' | 'warning' | 'error'
}): Nullable<ReactElement> {
  switch (tone) {
    case 'running': {
      return null
    }
    case 'error': {
      return <XCircleIcon size={16} weight="fill" />
    }
    default: {
      return <WarningCircleIcon size={16} weight="fill" />
    }
  }
}

function ChatNoticeCardInner({
  runtime,
  notice: overrideNotice,
  actions,
}: ChatNoticeCardProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const notice = overrideNotice ?? getChatNoticeMeta(runtime, t)

  if (!notice) return null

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

export const ChatNoticeCard = memo(ChatNoticeCardInner)
ChatNoticeCard.displayName = 'ChatNoticeCard'
