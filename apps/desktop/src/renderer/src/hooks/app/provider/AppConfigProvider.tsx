import React, { useCallback, useEffect } from 'react'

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
  const debugFeaturesAvailable = import.meta.env.DEV
  usePrimaryColorTheme(rendererPreferences.primaryColor)

  // 正式包不只是隐藏开关：即使旧版本 localStorage 曾经开启，也立即回写为关闭。
  useEffect(() => {
    if (debugFeaturesAvailable || !rendererPreferences.debugFeaturesEnabled) return
    void updateRendererPreferences((current) => ({
      ...current,
      debugFeaturesEnabled: false,
    }))
  }, [debugFeaturesAvailable, rendererPreferences.debugFeaturesEnabled, updateRendererPreferences])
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
        debugFeaturesEnabled: debugFeaturesAvailable && enabled,
      }))
    },
    [debugFeaturesAvailable, updateRendererPreferences]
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
    // 生产构建同步强制 false，避免首帧在旧持久化值清理前短暂暴露调试入口。
    debugFeaturesEnabled: debugFeaturesAvailable && rendererPreferences.debugFeaturesEnabled,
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
      defaultEditor: runtimeConfig.defaultEditor,
      setDefaultRunStrategy: systemConfigActions.setDefaultRunStrategy,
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
    modelProvider: {
      thinking: {
        autoTranslateThinking: runtimeConfig.autoTranslateThinking,
        setAutoTranslateThinking: systemConfigActions.setAutoTranslateThinking,
      },
      providerRuntimeConfigs: runtimeConfig.providerRuntimeConfigs,
      openRouter: runtimeConfig.openRouter,
      knowledgeEmbedding: runtimeConfig.knowledgeEmbedding,
      contextSummarizer: runtimeConfig.contextSummarizer,
      auxiliaryModels: runtimeConfig.auxiliaryModels,
      setOpenRouterConfig: systemConfigActions.setOpenRouterConfig,
      setKnowledgeEmbeddingConfig: systemConfigActions.setKnowledgeEmbeddingConfig,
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
    memory: {
      config: runtimeConfig.memory,
      setConfig: systemConfigActions.setMemoryConfig,
    },
    proactiveCompanion: {
      config: runtimeConfig.proactiveCompanion,
      setConfig: systemConfigActions.setProactiveCompanionConfig,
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
