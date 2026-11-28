import { useEffect, useState } from 'react'
import type { WebSearchSettings, WebSearchSettingsUpdate } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface WebSearchSettingsState {
  settings: Nullable<WebSearchSettings>
  isSaving: boolean
  error: Nullable<AppError>
  clearError: () => void
  update: (update: WebSearchSettingsUpdate) => Promise<boolean>
}

/** 只把主进程已保存的搜索设置发布给界面。 */
export function useWebSearchSettings(): WebSearchSettingsState {
  const [settings, setSettings] = useState<Nullable<WebSearchSettings>>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)

  useEffect(() => {
    let active = true
    void rendererIpc.settings
      .getWebSearchSettings()
      .then(Result.unwrap)
      .then((settings) => {
        if (active) setSettings(settings)
      })
      .catch((error) => {
        if (active) setError(AppError.from(error))
      })
    return () => {
      active = false
    }
  }, [])

  const update = async (request: WebSearchSettingsUpdate): Promise<boolean> => {
    if (!settings || isSaving) return false
    setIsSaving(true)
    setError(null)
    try {
      setSettings(Result.unwrap(await rendererIpc.settings.updateWebSearchSettings(request)))
      return true
    } catch (error) {
      setError(AppError.from(error))
      return false
    } finally {
      setIsSaving(false)
    }
  }

  return {
    settings,
    isSaving,
    error,
    clearError: () => setError(null),
    update,
  }
}
