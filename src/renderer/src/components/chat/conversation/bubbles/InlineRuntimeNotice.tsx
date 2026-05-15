import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Text } from '@velaros/ui-foundation'

import type { ChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

export function InlineRuntimeNotice({
  notice,
}: {
  notice: ChatInlineNoticeMeta
}): ReactElement {
  const icon =
    notice.tone === 'running' ? null : notice.tone === 'warning' ? (
      <WarningCircleIcon size={12} weight="fill" />
    ) : (
      <XCircleIcon size={12} weight="fill" />
    )

  return (
    <div
      className={cx(
        'inlineNotice',
        notice.tone === 'running' && 'inlineNoticeRunning',
        notice.tone === 'warning' && 'inlineNoticeWarning',
        notice.tone === 'error' && 'inlineNoticeError'
      )}
      title={notice.text}
    >
      {icon && <span className={styles.inlineNoticeIcon}>{icon}</span>}
      <Text className={styles.inlineNoticeText}>{notice.text}</Text>
    </div>
  )
}
