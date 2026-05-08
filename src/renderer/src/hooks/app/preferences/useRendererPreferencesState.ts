import { useCallback, useEffect, useRef, useState } from 'react'
import type { RendererPreferences } from '@shared/types'
import { loadRendererPreferences, saveRendererPreferences } from '@/hooks/app/preferences/rendererPreferences'
import type { RendererPreferencesUpdater } from '@/hooks/app/provider/appConfig.shared'

interface UseRendererPreferencesStateReturn {
  rendererPreferences: RendererPreferences
  updateRendererPreferences: (updater: RendererPreferencesUpdater) => Promise<void>
}

export function useRendererPreferencesState(): UseRendererPreferencesStateReturn {
  const [rendererPreferences, setRendererPreferences] = useState<RendererPreferences>(() =>
    loadRendererPreferences()
  )
  const rendererPreferencesRef = useRef(rendererPreferences)

  useEffect(() => {
    rendererPreferencesRef.current = rendererPreferences
  }, [rendererPreferences])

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
