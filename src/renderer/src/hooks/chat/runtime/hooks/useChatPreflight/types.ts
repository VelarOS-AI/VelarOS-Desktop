import type { ChatNoticeMeta } from '@velaros-ai/ui/conversation'

export interface UseChatPreflightReturn {
  preflightNotice?: ChatNoticeMeta
  preflightFocus: 'provider'
  preflightNoticeKey: number
  clearPreflightNotice: () => void
  validateBeforeSend: () => Promise<boolean>
}
