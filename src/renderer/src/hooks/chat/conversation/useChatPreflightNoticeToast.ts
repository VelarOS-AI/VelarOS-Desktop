import { useEffect } from 'react'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { ChatNoticeMeta } from '@/utils/chat/chatStatus.utils'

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
  const { t } = useI18n()
  const message = useGlobalMessage()

  useEffect(() => {
    if (!notice) {
      return
    }

    message.open({
      title: notice.title,
      description: notice.description,
      tone: notice.tone === 'warning' ? 'warning' : 'error',
      showClose: true,
      actionLabel: t('chat.openModelSettings'),
      onAction: () => onOpenSettingsLocation?.('model', noticeFocus),
      onClose: clearPreflightNotice,
    })
  }, [clearPreflightNotice, message, notice, noticeFocus, noticeKey, onOpenSettingsLocation, t])
}
