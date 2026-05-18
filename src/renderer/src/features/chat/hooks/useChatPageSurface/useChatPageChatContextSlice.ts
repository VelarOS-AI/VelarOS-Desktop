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
  | 'setSessionTeamStrategy'
  | 'setSessionModel'
  | 'trace'
  | 'conversationVersion'
  | 'hasOlderMessages'
  | 'isLoadingOlderMessages'
  | 'loadOlderMessages'
  | 'resolveConfirmation'
  | 'rewindToMessage'
  | 'dismissStickyDockItem'
>

export interface UseChatPageChatContextSliceResult {
  i18n: Pick<ReturnType<typeof useI18n>, 't' | 'locale'>
  system: {
    agentExperienceMode: ReturnType<typeof useSystemConfig>['execution']['agentExperienceMode']
    skillsEntries: ReturnType<typeof useSystemConfig>['skills']['config']['entries']
  }
  rendererPrefs: Pick<ReturnType<typeof useRendererPreferences>, 'debugFeaturesEnabled'>
  chatRuntime: ChatRuntimePick
  preflight: UseChatPagePreflightSliceResult
  chatConfig: Pick<ReturnType<typeof useChatConfig>, 'config' | 'modelOptions' | 'isSaving'>
  workspaceRefreshKey: number
}

export function useChatPageChatContextSlice({
  onOpenSettingsLocation,
}: UseChatPageChatContextSliceParams): UseChatPageChatContextSliceResult {
  const i18n = useI18n()
  const { execution, skills } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()

    const objectAssemblySource67 = useChat()
  const { isStreaming, messages, queuedMessages, runtime, sendMessage, restoreContextView, resolveConfirmation, stopStreaming, rewindToMessage, currentSession } = objectAssemblySource67
  const { setSessionTeamStrategy, setSessionModel, trace, conversationVersion, hasOlderMessages, isLoadingOlderMessages, loadOlderMessages, dismissStickyDockItem } = objectAssemblySource67

  const preflight = useChatPagePreflightSlice({
    onOpenSettingsLocation,
    runtimeStatus: runtime.status,
  })

  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = chatPageWorkspaceRefreshKey(
    currentSession.workspaceVersion,
    conversationVersion
  )

  return {
    i18n: { t: i18n.t, locale: i18n.locale },
    system: {
      agentExperienceMode: execution.agentExperienceMode,
      skillsEntries: skills.config.entries,
    },
    rendererPrefs: { debugFeaturesEnabled },
    chatRuntime: {
      isStreaming,
      messages,
      queuedMessages,
      runtime,
      sendMessage,
      restoreContextView,
      stopStreaming,
      rewindToMessage,
      currentSession,
      setSessionTeamStrategy,
      setSessionModel,
      trace,
      conversationVersion,
      hasOlderMessages,
      isLoadingOlderMessages,
      loadOlderMessages,
      resolveConfirmation,
      dismissStickyDockItem,
    },
    preflight,
    chatConfig: { config, modelOptions, isSaving: isModelSaving },
    workspaceRefreshKey,
  }
}
