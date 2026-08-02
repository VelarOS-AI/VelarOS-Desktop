import React, { useCallback, useEffect } from 'react'

import { useRendererPreferencesState } from '@hooks/app/preferences/useRendererPreferencesState'
import type {
  AppConfigContextValue,
  RendererPreferencesContextValue,
} from '@hooks/app/provider/appContext.shared'
import { useAppConfigActions } from '@hooks/app/provider/useAppConfigActions'
import { useAppConfigState } from '@hooks/app/provider/useAppConfigState'
import { usePrimaryColorTheme } from '@hooks/style/usePrimaryColorTheme'

import {
  AppConfigContext,
  RendererPreferencesContext,
  useAppConfig,
  useRendererPreferences,
} from './appConfigContexts'

function AppConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { rendererPreferences, updateRendererPreferences } = useRendererPreferencesState()
  const {
    runtimeConfig,
    projectConfig,
    browserConfig,
    persistConfig,
    persistProjectConfig,
    persistBrowserConfig,
  } = useAppConfigState()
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
  const appConfigActions = useAppConfigActions({
    runtimeConfig,
    persistConfig,
    persistProjectConfig,
    persistBrowserConfig,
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
  const appConfigValue: AppConfigContextValue = {
    execution: {
      defaultRunStrategy: runtimeConfig.thinkingDepth,
      defaultEditor: runtimeConfig.defaultEditor,
      setDefaultRunStrategy: appConfigActions.setDefaultRunStrategy,
      setDefaultEditor: appConfigActions.setDefaultEditor,
    },
    teamModel: {
      teamModelMatrix: runtimeConfig.teamModelMatrix,
      setTeamModelMatrix: appConfigActions.setTeamModelMatrix,
      setTeamWorkerModelConfig: appConfigActions.setTeamWorkerModelConfig,
    },
    projectDiscovery: {
      config: projectConfig.discovery,
      setConfig: appConfigActions.setProjectDiscoveryConfig,
    },
    git: {
      config: projectConfig.git,
      setConfig: appConfigActions.setGitConfig,
    },
    modelProvider: {
      thinking: {
        autoTranslateThinking: runtimeConfig.autoTranslateThinking,
        setAutoTranslateThinking: appConfigActions.setAutoTranslateThinking,
      },
      providerRuntimeConfigs: runtimeConfig.providerRuntimeConfigs,
      openRouter: runtimeConfig.openRouter,
      knowledgeEmbedding: runtimeConfig.knowledgeEmbedding,
      contextSummarizer: runtimeConfig.contextSummarizer,
      auxiliaryModels: runtimeConfig.auxiliaryModels,
      setOpenRouterConfig: appConfigActions.setOpenRouterConfig,
      setKnowledgeEmbeddingConfig: appConfigActions.setKnowledgeEmbeddingConfig,
      setContextSummarizerConfig: appConfigActions.setContextSummarizerConfig,
      setAuxiliaryModelConfig: appConfigActions.setAuxiliaryModelConfig,
      setProviderRuntimeConfig: appConfigActions.setProviderRuntimeConfig,
    },
    tools: {
      disabledToolNames: runtimeConfig.disabledToolNames,
      permissionReviewRequired: runtimeConfig.toolPermissionReviewRequired,
      isEnabled: appConfigActions.isToolEnabled,
      setEnabled: appConfigActions.setToolEnabled,
      confirmPermissionReview: appConfigActions.confirmToolPermissionReview,
    },
    browser: {
      config: browserConfig,
      setConfig: appConfigActions.setBrowserConfig,
    },
    memory: {
      config: runtimeConfig.memory,
      setConfig: appConfigActions.setMemoryConfig,
    },
    proactiveCompanion: {
      config: runtimeConfig.proactiveCompanion,
      setConfig: appConfigActions.setProactiveCompanionConfig,
    },
    advancedRuntime: {
      config: runtimeConfig.advancedRuntime,
      setConfig: appConfigActions.setAdvancedRuntimeConfig,
    },
  }

  return (
    <RendererPreferencesContext.Provider value={rendererPreferencesValue}>
      <AppConfigContext.Provider value={appConfigValue}>{children}</AppConfigContext.Provider>
    </RendererPreferencesContext.Provider>
  )
}

export { AppConfigProvider, useAppConfig,useRendererPreferences }
