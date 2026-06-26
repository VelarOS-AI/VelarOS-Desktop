import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useI18n } from '@/i18n'

import { agentSurfaceWorkspaceRefreshKey } from '../models/agentSurfaceWorkspaceRefreshKey'

import type { UseAgentSurfacePreflightResult } from './useAgentSurfacePreflight'
import { useAgentSurfacePreflight } from './useAgentSurfacePreflight'

export interface UseAgentSurfaceRuntimeContextParams {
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
  | 'selectOrCreateActiveSessionProjectWorkspaceContext'
  | 'selectOrCreateActiveSessionBrowserWorkspaceContext'
  | 'selectOrCreateActiveSessionSystemWorkspaceContext'
  | 'setSessionGoalMode'
  | 'setSessionPureChatMode'
  | 'setSessionModelSelection'
  | 'trace'
  | 'conversationVersion'
  | 'hasOlderMessages'
  | 'isLoadingOlderMessages'
  | 'loadOlderMessages'
  | 'resolveConfirmation'
  | 'rewindToMessage'
  | 'translateThinkingBlock'
  | 'sessionBranchActions'
  | 'dismissStickyDockItem'
>

export interface UseAgentSurfaceRuntimeContextResult {
  i18n: Pick<ReturnType<typeof useI18n>, 't' | 'locale'>
  system: {
    skillsEntries: ReturnType<typeof useSystemConfig>['skills']['config']['entries']
    providerRuntimeConfigs: ReturnType<
      typeof useSystemConfig
    >['modelProvider']['providerRuntimeConfigs']
  }
  rendererPrefs: Pick<ReturnType<typeof useRendererPreferences>, 'debugFeaturesEnabled'>
  chatRuntime: ChatRuntimePick
  preflight: UseAgentSurfacePreflightResult
  chatConfig: Pick<ReturnType<typeof useChatConfig>, 'config' | 'isSaving'>
  workspaceRefreshKey: number
}

export function useAgentSurfaceRuntimeContext({
  onOpenSettingsLocation,
}: UseAgentSurfaceRuntimeContextParams): UseAgentSurfaceRuntimeContextResult {
  const i18n = useI18n()
  const { skills, modelProvider } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const chatRuntime = useChat()

  const preflight = useAgentSurfacePreflight({
    onOpenSettingsLocation,
    runtimeStatus: chatRuntime.runtime.status,
  })

  const { config, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = agentSurfaceWorkspaceRefreshKey(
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
