import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'

export interface UseChatPreflightReturn {
  preflightNotice?: ChatNoticeMeta
  preflightFocus: 'provider'
  preflightNoticeKey: number
  clearPreflightNotice: () => void
  validateBeforeSend: () => Promise<boolean>
}
