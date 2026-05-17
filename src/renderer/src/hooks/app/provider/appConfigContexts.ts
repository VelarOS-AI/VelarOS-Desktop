import { createContext, useContext } from 'react'

import type {
  RendererPreferencesContextValue,
  SystemConfigContextValue,
} from '@hooks/app/provider/appContext.shared'

const RendererPreferencesContext = createContext<Nullable<RendererPreferencesContextValue>>(null)
const SystemConfigContext = createContext<Nullable<SystemConfigContextValue>>(null)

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

export {
  RendererPreferencesContext,
  SystemConfigContext,
  useRendererPreferences,
  useSystemConfig,
}
