import { createContext, useContext } from 'react'

import type {
  AppConfigContextValue,
  RendererPreferencesContextValue,
} from '@/hooks/app/provider/appContext.shared'

const RendererPreferencesContext = createContext<Nullable<RendererPreferencesContextValue>>(null)
const AppConfigContext = createContext<Nullable<AppConfigContextValue>>(null)

function useRendererPreferences(): RendererPreferencesContextValue {
  const context = useContext(RendererPreferencesContext)

  if (!context) {
    throw new RendererError('useRendererPreferences must be used within AppConfigProvider')
  }

  return context
}

function useAppConfig(): AppConfigContextValue {
  const context = useContext(AppConfigContext)

  if (!context) {
    throw new RendererError('useAppConfig must be used within AppConfigProvider')
  }

  return context
}

export { AppConfigContext, RendererPreferencesContext, useAppConfig, useRendererPreferences }
