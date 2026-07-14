import { useChatPreflightNoticeToast } from '@hooks/chat/conversation/useChatPreflightNoticeToast'
import {
  useChatPreflight,
  type UseChatPreflightReturn,
} from '@hooks/chat/runtime/hooks/useChatPreflight'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'

export interface UseAgentSurfacePreflightParams {
  runtimeStatus: ChatRunStatus
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export type UseAgentSurfacePreflightResult = UseChatPreflightReturn

export function useAgentSurfacePreflight({
  runtimeStatus,
  onOpenSettingsLocation,
}: UseAgentSurfacePreflightParams): UseAgentSurfacePreflightResult {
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
