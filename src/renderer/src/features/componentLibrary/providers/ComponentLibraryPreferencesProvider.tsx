import React, { useCallback } from 'react'

import { useRendererPreferencesState } from '@hooks/app/preferences/useRendererPreferencesState'
import { RendererPreferencesContext } from '@hooks/app/provider/appConfigContexts'
import type { RendererPreferencesContextValue } from '@hooks/app/provider/appContext.shared'
import { usePrimaryColorTheme } from '@hooks/style/usePrimaryColorTheme'

/** 组件库预览：仅 localStorage 偏好，不拉主进程 system config / IPC。 */
function ComponentLibraryPreferencesProvider({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  const { rendererPreferences, updateRendererPreferences } = useRendererPreferencesState()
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

  const value: RendererPreferencesContextValue = {
    locale: rendererPreferences.locale,
    debugFeaturesEnabled: rendererPreferences.debugFeaturesEnabled,
    showTranslationKeys: rendererPreferences.showTranslationKeys,
    primaryColor: rendererPreferences.primaryColor,
    setLocale,
    setDebugFeaturesEnabled,
    setShowTranslationKeys,
    setPrimaryColor,
  }

  return (
    <RendererPreferencesContext.Provider value={value}>
      {children}
    </RendererPreferencesContext.Provider>
  )
}

export { ComponentLibraryPreferencesProvider }
