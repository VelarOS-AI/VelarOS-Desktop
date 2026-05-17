import React, { createContext, useCallback, useContext } from 'react'

import { useRendererPreferencesState } from '@hooks/app/preferences/useRendererPreferencesState'
import type {
  RendererPreferencesContextValue,
  SystemConfigContextValue,
} from '@hooks/app/provider/appContext.shared'
import { useSystemConfigActions } from '@hooks/app/provider/useSystemConfigActions'
import { useSystemConfigState } from '@hooks/app/provider/useSystemConfigState'

const RendererPreferencesContext = createContext<RendererPreferencesContextValue | null>(null)
const SystemConfigContext = createContext<SystemConfigContextValue | null>(null)

function AppConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { rendererPreferences, updateRendererPreferences } = useRendererPreferencesState()
  const { runtimeConfig, persistConfig } = useSystemConfigState()
  const setLocale = useCallback(
    async (locale: RendererPreferencesContextValue['locale']): Promise<void> => {
      await updateRendererPreferences((current) => ({
        ...current,
        locale,
      }))
    },
    [updateRendererPreferences]
  )
  const setDebugFeaturesEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      await updateRendererPreferences((current) => ({
        ...current,
        debugFeaturesEnabled: enabled,
      }))
    },
    [updateRendererPreferences]
  )
  const setShowTranslationKeys = useCallback(
    async (enabled: boolean): Promise<void> => {
      await updateRendererPreferences((current) => ({
        ...current,
        showTranslationKeys: enabled,
      }))
    },
    [updateRendererPreferences]
  )
  const {
    setAgentExperienceMode,
    setTeamStrategy,
    setAutoVerificationMode,
    setDefaultEditor,
    setMaxSteps,
    setProjectDiscoveryConfig,
    setSkillsConfig,
    setOpenRouterConfig,
    setMemoryEmbeddingConfig,
    setMemoryConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setPermission,
    setProviderRuntimeConfig,
    isToolEnabled,
    setToolEnabled,
  } = useSystemConfigActions({
    runtimeConfig,
    persistConfig,
  })

  const rendererPreferencesValue: RendererPreferencesContextValue = {
    locale: rendererPreferences.locale,
    debugFeaturesEnabled: rendererPreferences.debugFeaturesEnabled,
    showTranslationKeys: rendererPreferences.showTranslationKeys,
    setLocale,
    setDebugFeaturesEnabled,
    setShowTranslationKeys,
  }
  const systemConfigValue: SystemConfigContextValue = {
    agentExperienceMode: runtimeConfig.agentExperienceMode,
    teamStrategy: runtimeConfig.teamStrategy,
    autoVerificationMode: runtimeConfig.autoVerificationMode,
    defaultEditor: runtimeConfig.defaultEditor,
    maxSteps: runtimeConfig.maxSteps,
    teamModelMatrix: runtimeConfig.teamModelMatrix,
    permissions: runtimeConfig.permissions,
    projectDiscovery: runtimeConfig.projectDiscovery,
    skills: runtimeConfig.skills,
    openRouter: runtimeConfig.openRouter,
    memoryEmbedding: runtimeConfig.memoryEmbedding,
    memory: runtimeConfig.memory,
    providerRuntimeConfigs: runtimeConfig.providerRuntimeConfigs,
    disabledToolNames: runtimeConfig.disabledToolNames,
    setAgentExperienceMode,
    setTeamStrategy,
    setAutoVerificationMode,
    setDefaultEditor,
    setMaxSteps,
    setProjectDiscoveryConfig,
    setSkillsConfig,
    setOpenRouterConfig,
    setMemoryEmbeddingConfig,
    setMemoryConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setPermission,
    setProviderRuntimeConfig,
    isToolEnabled,
    setToolEnabled,
  }

  return (
    <RendererPreferencesContext.Provider value={rendererPreferencesValue}>
      <SystemConfigContext.Provider value={systemConfigValue}>
        {children}
      </SystemConfigContext.Provider>
    </RendererPreferencesContext.Provider>
  )
}

function useRendererPreferences(): RendererPreferencesContextValue {
  const context = useContext(RendererPreferencesContext)

  if (!context) {
    throw new RendererError('useRendererPreferences must be used within AppConfigProvider')
  }

  return context
}

function useSystemConfig(): SystemConfigContextValue {
  const context = useContext(SystemConfigContext)

  if (!context) {
    throw new RendererError('useSystemConfig must be used within AppConfigProvider')
  }

  return context
}

export { AppConfigProvider, useRendererPreferences, useSystemConfig }
