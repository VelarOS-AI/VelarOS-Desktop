import { DefaultRendererPreferences } from '@shared/constants/config'
import type { RendererPreferences } from '@shared/types'

const STORAGE_KEY = 'renderer-preferences'

export function loadRendererPreferences(): RendererPreferences {
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    return DefaultRendererPreferences
  }

  try {
    const parsed = JSON.parse(raw) as Partial<RendererPreferences>
    return {
      ...DefaultRendererPreferences,
      ...parsed,
    }
  } catch {
    return DefaultRendererPreferences
  }
}

export function saveRendererPreferences(preferences: RendererPreferences): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
}
