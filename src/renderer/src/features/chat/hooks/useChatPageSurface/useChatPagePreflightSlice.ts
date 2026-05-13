/**
 * Chat page preflight + settings notice toast (`useChatPreflight` + `useChatPreflightNoticeToast`).
 */

import { type UseChatPreflightReturn, useChatPreflight } from '@hooks/chat'
import { useChatPreflightNoticeToast } from '@hooks/chat/conversation/useChatPreflightNoticeToast'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'

export interface UseChatPagePreflightSliceParams {
  runtimeStatus: ChatRunStatus
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export type UseChatPagePreflightSliceResult = UseChatPreflightReturn

export function useChatPagePreflightSlice({
  runtimeStatus,
  onOpenSettingsLocation,
}: UseChatPagePreflightSliceParams): UseChatPagePreflightSliceResult {
  const preflight = useChatPreflight(runtimeStatus)
  useChatPreflightNoticeToast({
    clearPreflightNotice: preflight.clearPreflightNotice,
    notice: preflight.preflightNotice,
    noticeFocus: preflight.preflightFocus,
    noticeKey: preflight.preflightNoticeKey,
    onOpenSettingsLocation,
  })
  return preflight
}
