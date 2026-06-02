import { DefaultRendererPreferences } from '@shared/constants/config'
import type { AppLocale, RendererPreferences } from '@shared/types'

export const RENDERER_PREFERENCES_STORAGE_KEY = 'renderer-preferences'
export const RENDERER_PREFERENCES_CHANGED_EVENT = 'velaros:renderer-preferences-changed'

const AppLocales = new Set<AppLocale>(['zh-CN', 'en-US'])
const log = Log.tag('renderer-preferences')

export function normalizeRendererPreferences(
  preferences: Partial<RendererPreferences> | undefined
): RendererPreferences {
  return {
    locale:
      typeof preferences?.locale === 'string' && AppLocales.has(preferences.locale as AppLocale)
        ? (preferences.locale as AppLocale)
        : DefaultRendererPreferences.locale,
    debugFeaturesEnabled:
      typeof preferences?.debugFeaturesEnabled === 'boolean'
        ? preferences.debugFeaturesEnabled
        : DefaultRendererPreferences.debugFeaturesEnabled,
    showTranslationKeys:
      typeof preferences?.showTranslationKeys === 'boolean'
        ? preferences.showTranslationKeys
        : DefaultRendererPreferences.showTranslationKeys,
  }
}

export function loadRendererPreferences(
  storage: Storage = window.localStorage
): RendererPreferences {
  try {
    const raw = storage.getItem(RENDERER_PREFERENCES_STORAGE_KEY)
    if (!raw) {
      return DefaultRendererPreferences
    }

    const parsed = JSON.parse(raw) as Partial<RendererPreferences>
    return normalizeRendererPreferences(parsed)
  } catch (error) {
    log.debug('读取 renderer preferences 失败，使用默认偏好', {
      error: String(error),
    })
    return DefaultRendererPreferences
  }
}

export function saveRendererPreferences(
  preferences: RendererPreferences,
  storage: Storage = window.localStorage,
  target: Window = window
): void {
  const normalized = normalizeRendererPreferences(preferences)
  storage.setItem(RENDERER_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized))
  target.dispatchEvent(
    new CustomEvent(RENDERER_PREFERENCES_CHANGED_EVENT, {
      detail: normalized,
    })
  )
}
