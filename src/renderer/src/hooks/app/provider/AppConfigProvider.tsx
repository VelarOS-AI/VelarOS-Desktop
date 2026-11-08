import React, { useCallback } from 'react'

import { useRendererPreferencesState } from '@/hooks/app/preferences/useRendererPreferencesState'
import type {
  AppConfigContextValue,
  RendererPreferencesContextValue,
} from '@/hooks/app/provider/appContext.shared'
import { useAppConfigActions } from '@/hooks/app/provider/useAppConfigActions'
import { useAppConfigState } from '@/hooks/app/provider/useAppConfigState'
import { usePrimaryColorTheme } from '@/hooks/usePrimaryColorTheme'

import {
  AppConfigContext,
  RendererPreferencesContext,
  useAppConfig,
  useRendererPreferences,
} from './appConfigContexts'

function AppConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { rendererPreferences, updateRendererPreferences } = useRendererPreferencesState()
  const { system, browser } = useAppConfigState()
  const { config: runtimeConfig, persist: persistConfig, ...systemStatus } = system
  const { config: browserConfig, persist: persistBrowserConfig, ...browserStatus } = browser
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
  const appConfigActions = useAppConfigActions({ persistConfig, persistBrowserConfig })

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
  const appConfigValue: AppConfigContextValue = {
    modelProvider: {
      ...systemStatus,
      providerRuntimeConfigs: runtimeConfig?.providerRuntimeConfigs ?? [],
      openRouter: runtimeConfig?.openRouter ?? null,
      auxiliaryModels: runtimeConfig?.auxiliaryModels ?? null,
      setAuxiliaryModelEnabled: appConfigActions.setAuxiliaryModelEnabled,
      setOpenRouterConfig: appConfigActions.setOpenRouterConfig,
      setProviderRuntimeConfig: appConfigActions.setProviderRuntimeConfig,
    },
    browser: {
      ...browserStatus,
      config: browserConfig,
      setConfig: appConfigActions.setBrowserConfig,
    },
    memory: {
      ...systemStatus,
      config: runtimeConfig?.memory ?? null,
      setConfig: appConfigActions.setMemoryConfig,
    },
    advancedRuntime: {
      ...systemStatus,
      config: runtimeConfig?.advancedRuntime ?? null,
      setConfig: appConfigActions.setAdvancedRuntimeConfig,
    },
  }

  return (
    <RendererPreferencesContext.Provider value={rendererPreferencesValue}>
      <AppConfigContext.Provider value={appConfigValue}>{children}</AppConfigContext.Provider>
    </RendererPreferencesContext.Provider>
  )
}

export { AppConfigProvider, useAppConfig, useRendererPreferences }
