/** 任务用量等待独立展示，关闭思考过程也能看到原因与预计恢复时间。 */
import type { ReactElement } from 'react'

import { Text } from '@velaros-ai/ui/primitives/display/Text'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/chat/conversation/ChatModelWaitNotice.module.css'

export function ChatModelWaitNotice({ sessionId }: { sessionId: string }): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const wait = useChatStore((state) => {
    const runtime = state.chat.sessions.find((session) => session.id === sessionId)?.runtime
    return runtime?.status === 'running' ? runtime.modelWait : undefined
  })
  if (!wait) return null
  const time = new Date(wait.retryAt).toLocaleString(locale)
  return (
    <div className={styles.notice} role="status">
      <Text>{t('chat.modelWaitTitle')}</Text>
      <Text>{wait.message}</Text>
      <Text>{t('chat.modelWaitRetryAt', { time })}</Text>
    </div>
  )
}
