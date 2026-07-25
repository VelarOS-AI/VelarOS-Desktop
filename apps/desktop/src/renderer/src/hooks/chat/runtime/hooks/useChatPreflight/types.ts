import type { ChatNoticeMeta } from '@velaros-ai/conversation-ui'

export interface UseChatPreflightReturn {
  preflightNotice?: ChatNoticeMeta
  preflightFocus: 'provider'
  preflightNoticeKey: number
  clearPreflightNotice: () => void
  validateBeforeSend: () => Promise<boolean>
}
