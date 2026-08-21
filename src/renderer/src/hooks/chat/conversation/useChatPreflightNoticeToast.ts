/**
 * 预检通知到全局消息的依赖树：
 *
 *   useChatPreflightNoticeToast
 *   ├─ useStableGlobalMessageTranslate
 *   └─ useLatest                (stable clear + settings navigation callbacks)
 */

import { useEffect } from 'react'
import type { ChatNoticeMeta } from '@velaros-ai/ui/conversation'

import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

interface UseChatPreflightNoticeToastOptions {
  clearPreflightNotice: () => void
  notice?: ChatNoticeMeta
  noticeFocus: 'provider'
  noticeKey: number
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export function useChatPreflightNoticeToast({
  clearPreflightNotice,
  notice,
  noticeFocus,
  noticeKey,
  onOpenSettingsLocation,
}: UseChatPreflightNoticeToastOptions): void {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const clearPreflightNoticeLatest = useLatest(clearPreflightNotice)
  const onOpenSettingsLocationLatest = useLatest(onOpenSettingsLocation)

  useEffect(() => {
    if (!notice) return

    messageLatest.current.open({
      title: notice.title,
      description: notice.description,
      tone: notice.tone === 'warning' ? 'warning' : 'error',
      showClose: true,
      actionLabel: tLatest.current('chat.openModelSettings'),
      onAction: () => onOpenSettingsLocationLatest.current?.('model', noticeFocus),
      onClose: () => clearPreflightNoticeLatest.current(),
    })
  }, [
    clearPreflightNoticeLatest,
    messageLatest,
    notice,
    noticeFocus,
    noticeKey,
    onOpenSettingsLocationLatest,
    tLatest,
  ])
}
