import type { SkillSummary } from '@velaros-ai/core/types'

import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatFolderSurfaceScope } from '@hooks/chat/runtime/models/chatTypes'
import { useInstalledSkills } from '@hooks/chat/useInstalledSkills'
import { useI18n } from '@/i18n'

import { agentSurfaceWorkspaceRefreshKey } from '../models/agentSurfaceWorkspaceRefreshKey'

import type { UseAgentSurfacePreflightResult } from './useAgentSurfacePreflight'
import { useAgentSurfacePreflight } from './useAgentSurfacePreflight'

export interface UseAgentSurfaceRuntimeContextParams {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
}

type ChatRuntimePick = Pick<
  ReturnType<typeof useChat>,
  | 'isStreaming'
  | 'messages'
  | 'queuedMessages'
  | 'runtime'
  | 'sendMessage'
  | 'startNewChat'
  | 'restoreContextView'
  | 'stopStreaming'
  | 'currentSession'
  | 'selectOrCreateActiveSessionProjectWorkspaceContext'
  | 'selectOrCreateActiveSessionBrowserWorkspaceContext'
  | 'selectOrCreateActiveSessionSystemWorkspaceContext'
  | 'addWorkspaceToFolder'
  | 'clearActiveSessionSelection'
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
  | 'dismissStickyDockItem'
>

export interface UseAgentSurfaceRuntimeContextResult {
  i18n: Pick<ReturnType<typeof useI18n>, 't' | 'locale'>
  system: {
    skillsEntries: SkillSummary[]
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
  surfaceScope = null,
}: UseAgentSurfaceRuntimeContextParams): UseAgentSurfaceRuntimeContextResult {
  const i18n = useI18n()
  const { modelProvider } = useSystemConfig()
  const installedSkills = useInstalledSkills()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const chatRuntime = useChat({ surfaceScope })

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
      skillsEntries: installedSkills,
      providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    },
    rendererPrefs: { debugFeaturesEnabled },
    chatRuntime,
    preflight,
    chatConfig: { config, isSaving: isModelSaving },
    workspaceRefreshKey,
  }
}
