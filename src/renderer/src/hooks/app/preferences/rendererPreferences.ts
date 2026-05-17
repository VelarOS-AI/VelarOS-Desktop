import { DefaultRendererPreferences } from '@shared/constants/config'
import type { RendererPreferences } from '@shared/types'

const STORAGE_KEY = 'renderer-preferences'
const log = Log.tag('renderer-preferences')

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
  } catch (error) {
    log.debug('读取 renderer preferences 失败，使用默认偏好', {
      error: String(error),
    })
    return DefaultRendererPreferences
  }
}

export function saveRendererPreferences(preferences: RendererPreferences): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
}
