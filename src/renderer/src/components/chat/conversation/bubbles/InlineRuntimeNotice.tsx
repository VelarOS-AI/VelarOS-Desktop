import { memo, type ReactElement, useMemo, useState } from 'react'
import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'

import { Text } from '@velaros/ui-foundation'

import { useInterval } from '@hooks/generic'
import {
  type ChatInlineNoticeMeta,
  type ChatInlineNoticeRuntimeSource,
  getChatInlineNoticeMeta,
} from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

function InlineRuntimeNoticeInner({
  notice,
  runtimeSource = null,
}: {
  notice: ChatInlineNoticeMeta
  runtimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
}): ReactElement {
  const { t } = useI18n()
  const [clock, setClock] = useState(() => Date.now())
  const shouldRefreshRunningNotice =
    notice.tone === 'running' && runtimeSource?.runtime.status === 'running'

  useInterval(
    () => {
      setClock(Date.now())
    },
    optionalWhenLazy(shouldRefreshRunningNotice, () => 1000),
    { immediate: true }
  )

  const displayNotice = useMemo(() => {
    if (!shouldRefreshRunningNotice || !runtimeSource) return notice

    const options = isPresent(runtimeSource.liveTraceSummary)
      ? { liveTraceSummary: runtimeSource.liveTraceSummary, now: clock }
      : { now: clock }

    return (
      getChatInlineNoticeMeta(runtimeSource.runtime, t, options) ?? notice
    )
  }, [clock, notice, runtimeSource, shouldRefreshRunningNotice, t])

  const icon =
    displayNotice.tone === 'running' ? null : displayNotice.tone === 'warning' ? (
      <WarningCircleIcon size={12} weight="fill" />
    ) : (
      <XCircleIcon size={12} weight="fill" />
    )

  return (
    <div
      className={cx(
        'inlineNotice',
        displayNotice.tone === 'running' && 'inlineNoticeRunning',
        displayNotice.tone === 'warning' && 'inlineNoticeWarning',
        displayNotice.tone === 'error' && 'inlineNoticeError'
      )}
      title={displayNotice.text}
    >
      {icon && <span className={styles.inlineNoticeIcon}>{icon}</span>}
      <Text className={styles.inlineNoticeText}>{displayNotice.text}</Text>
    </div>
  )
}

export const InlineRuntimeNotice = memo(InlineRuntimeNoticeInner)
InlineRuntimeNotice.displayName = 'InlineRuntimeNotice'
