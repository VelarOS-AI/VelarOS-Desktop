/**
 * Chat page surface — one `useChat()` read plus prefs, preflight/toast, and model config.
 *
 *   useChatPageChatContextSlice
 *   ├─ useI18n
 *   ├─ useSystemConfig
 *   ├─ useRendererPreferences
 *   ├─ useChat
 *   ├─ useChatPagePreflightSlice → useChatPreflight + useChatPreflightNoticeToast
 *   ├─ chatPageWorkspaceRefreshKey
 *   └─ useChatConfig
 */

import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig } from '@hooks/chat'
import { useI18n } from '@/i18n'

import { chatPageWorkspaceRefreshKey } from './chatPageWorkspaceRefreshKey'
import type { UseChatPagePreflightSliceResult } from './useChatPagePreflightSlice'
import { useChatPagePreflightSlice } from './useChatPagePreflightSlice'

export interface UseChatPageChatContextSliceParams {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

type ChatRuntimePick = Pick<
  ReturnType<typeof useChat>,
  | 'isStreaming'
  | 'messages'
  | 'queuedMessages'
  | 'runtime'
  | 'sendMessage'
  | 'restoreContextView'
  | 'stopStreaming'
  | 'currentSession'
  | 'setSessionThinkingDepth'
  | 'setSessionAgentExperienceMode'
  | 'setSessionPermissionApprovalMode'
  | 'setSessionModelSelection'
  | 'trace'
  | 'conversationVersion'
  | 'hasOlderMessages'
  | 'isLoadingOlderMessages'
  | 'loadOlderMessages'
  | 'resolveConfirmation'
  | 'rewindToMessage'
  | 'translateThinkingBlock'
  | 'dismissStickyDockItem'
>

export interface UseChatPageChatContextSliceResult {
  i18n: Pick<ReturnType<typeof useI18n>, 't' | 'locale'>
  system: {
    skillsEntries: ReturnType<typeof useSystemConfig>['skills']['config']['entries']
    providerRuntimeConfigs: ReturnType<
      typeof useSystemConfig
    >['modelProvider']['providerRuntimeConfigs']
  }
  rendererPrefs: Pick<ReturnType<typeof useRendererPreferences>, 'debugFeaturesEnabled'>
  chatRuntime: ChatRuntimePick
  preflight: UseChatPagePreflightSliceResult
  chatConfig: Pick<ReturnType<typeof useChatConfig>, 'config' | 'isSaving'>
  workspaceRefreshKey: number
}

export function useChatPageChatContextSlice({
  onOpenSettingsLocation,
}: UseChatPageChatContextSliceParams): UseChatPageChatContextSliceResult {
  const i18n = useI18n()
  const { skills, modelProvider } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()

  const chatRuntime = useChat()

  const preflight = useChatPagePreflightSlice({
    onOpenSettingsLocation,
    runtimeStatus: chatRuntime.runtime.status,
  })

  const { config, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = chatPageWorkspaceRefreshKey(
    chatRuntime.currentSession.workspaceVersion,
    chatRuntime.conversationVersion
  )

  return {
    i18n: { t: i18n.t, locale: i18n.locale },
    system: {
      skillsEntries: skills.config.entries,
      providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    },
    rendererPrefs: { debugFeaturesEnabled },
    chatRuntime,
    preflight,
    chatConfig: { config, isSaving: isModelSaving },
    workspaceRefreshKey,
  }
}
