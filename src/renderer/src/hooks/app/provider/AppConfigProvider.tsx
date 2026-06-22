import React, { useCallback } from 'react'

import { useRendererPreferencesState } from '@hooks/app/preferences/useRendererPreferencesState'
import type {
  RendererPreferencesContextValue,
  SystemConfigContextValue,
} from '@hooks/app/provider/appContext.shared'
import { useSystemConfigActions } from '@hooks/app/provider/useSystemConfigActions'
import { useSystemConfigState } from '@hooks/app/provider/useSystemConfigState'
import { usePrimaryColorTheme } from '@hooks/style/usePrimaryColorTheme'

import {
  RendererPreferencesContext,
  SystemConfigContext,
  useRendererPreferences,
  useSystemConfig,
} from './appConfigContexts'

function AppConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { rendererPreferences, updateRendererPreferences } = useRendererPreferencesState()
  const { runtimeConfig, persistConfig } = useSystemConfigState()
  usePrimaryColorTheme(rendererPreferences.primaryColor)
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
  const setPrimaryColor = useCallback(
    async (color: string): Promise<void> => {
      await updateRendererPreferences((current) => ({
        ...current,
        primaryColor: color,
      }))
    },
    [updateRendererPreferences]
  )
  const systemConfigActions = useSystemConfigActions({
    runtimeConfig,
    persistConfig,
  })

  const rendererPreferencesValue: RendererPreferencesContextValue = {
    locale: rendererPreferences.locale,
    debugFeaturesEnabled: rendererPreferences.debugFeaturesEnabled,
    showTranslationKeys: rendererPreferences.showTranslationKeys,
    primaryColor: rendererPreferences.primaryColor,
    setLocale,
    setDebugFeaturesEnabled,
    setShowTranslationKeys,
    setPrimaryColor,
  }
  const systemConfigValue: SystemConfigContextValue = {
    execution: {
      defaultRunStrategy: runtimeConfig.thinkingDepth,
      autoVerificationMode: runtimeConfig.autoVerificationMode,
      defaultEditor: runtimeConfig.defaultEditor,
      setDefaultRunStrategy: systemConfigActions.setDefaultRunStrategy,
      setAutoVerificationMode: systemConfigActions.setAutoVerificationMode,
      setDefaultEditor: systemConfigActions.setDefaultEditor,
    },
    teamModel: {
      teamModelMatrix: runtimeConfig.teamModelMatrix,
      setTeamModelMatrix: systemConfigActions.setTeamModelMatrix,
      setTeamWorkerModelConfig: systemConfigActions.setTeamWorkerModelConfig,
    },
    projectDiscovery: {
      config: runtimeConfig.projectDiscovery,
      setConfig: systemConfigActions.setProjectDiscoveryConfig,
    },
    git: {
      config: runtimeConfig.git,
      setConfig: systemConfigActions.setGitConfig,
    },
    skills: {
      config: runtimeConfig.skills,
      setConfig: systemConfigActions.setSkillsConfig,
    },
    modelProvider: {
      thinking: {
        autoTranslateThinking: runtimeConfig.autoTranslateThinking,
        reasoningLanguage: runtimeConfig.reasoningLanguage,
        setAutoTranslateThinking: systemConfigActions.setAutoTranslateThinking,
        setConfig: systemConfigActions.setThinkingConfig,
      },
      providerRuntimeConfigs: runtimeConfig.providerRuntimeConfigs,
      openRouter: runtimeConfig.openRouter,
      memoryEmbedding: runtimeConfig.memoryEmbedding,
      contextSummarizer: runtimeConfig.contextSummarizer,
      auxiliaryModels: runtimeConfig.auxiliaryModels,
      setOpenRouterConfig: systemConfigActions.setOpenRouterConfig,
      setMemoryEmbeddingConfig: systemConfigActions.setMemoryEmbeddingConfig,
      setContextSummarizerConfig: systemConfigActions.setContextSummarizerConfig,
      setAuxiliaryModelConfig: systemConfigActions.setAuxiliaryModelConfig,
      setProviderRuntimeConfig: systemConfigActions.setProviderRuntimeConfig,
    },
    tools: {
      disabledToolNames: runtimeConfig.disabledToolNames,
      isEnabled: systemConfigActions.isToolEnabled,
      setEnabled: systemConfigActions.setToolEnabled,
    },
    browser: {
      config: runtimeConfig.browser,
      setConfig: systemConfigActions.setBrowserConfig,
    },
    systemSafety: {
      config: runtimeConfig.systemSafety,
      setConfig: systemConfigActions.setSystemSafetyConfig,
    },
    advancedRuntime: {
      config: runtimeConfig.advancedRuntime,
      setConfig: systemConfigActions.setAdvancedRuntimeConfig,
    },
  }

  return (
    <RendererPreferencesContext.Provider value={rendererPreferencesValue}>
      <SystemConfigContext.Provider value={systemConfigValue}>
        {children}
      </SystemConfigContext.Provider>
    </RendererPreferencesContext.Provider>
  )
}

export { AppConfigProvider, useRendererPreferences, useSystemConfig }
