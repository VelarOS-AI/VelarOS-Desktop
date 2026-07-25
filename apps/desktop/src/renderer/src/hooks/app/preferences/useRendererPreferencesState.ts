import { useCallback, useEffect, useRef, useState } from 'react'
import type { RendererPreferences } from '@velaros-ai/core/types'

import {
  loadRendererPreferences,
  RENDERER_PREFERENCES_CHANGED_EVENT,
  RENDERER_PREFERENCES_STORAGE_KEY,
  saveRendererPreferences,
} from '@hooks/app/preferences/rendererPreferences'
import type { RendererPreferencesUpdater } from '@hooks/app/provider/appConfig.shared'

export interface UseRendererPreferencesStateReturn {
  rendererPreferences: RendererPreferences
  updateRendererPreferences: (updater: RendererPreferencesUpdater) => Promise<void>
}

export function useRendererPreferencesState(): UseRendererPreferencesStateReturn {
  const [rendererPreferences, setRendererPreferences] = useState<RendererPreferences>(() =>
    loadRendererPreferences()
  )
  const rendererPreferencesRef = useRef(rendererPreferences)

  const refreshRendererPreferences = useCallback((): void => {
    const nextPreferences = loadRendererPreferences()
    rendererPreferencesRef.current = nextPreferences
    setRendererPreferences(nextPreferences)
  }, [])

  useEffect(() => {
    const handleStorageChanged = (event: StorageEvent): void => {
      if (event.key === RENDERER_PREFERENCES_STORAGE_KEY) {
        refreshRendererPreferences()
      }
    }

    window.addEventListener(RENDERER_PREFERENCES_CHANGED_EVENT, refreshRendererPreferences)
    window.addEventListener('storage', handleStorageChanged)

    return () => {
      window.removeEventListener(RENDERER_PREFERENCES_CHANGED_EVENT, refreshRendererPreferences)
      window.removeEventListener('storage', handleStorageChanged)
    }
  }, [refreshRendererPreferences])

  const updateRendererPreferences = useCallback(
    async (updater: RendererPreferencesUpdater): Promise<void> => {
      const currentPreferences = rendererPreferencesRef.current
      const nextPreferences = updater(currentPreferences)

      rendererPreferencesRef.current = nextPreferences
      setRendererPreferences(nextPreferences)
      saveRendererPreferences(nextPreferences)
    },
    []
  )

  return {
    rendererPreferences,
    updateRendererPreferences,
  }
}
