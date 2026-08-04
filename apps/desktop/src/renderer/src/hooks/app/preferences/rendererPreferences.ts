import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isBoolean, isObject, isString, Log } from '@velaros-ai/core'

import { type RendererPreferences } from '@velaros/ipc'

import { DefaultRendererPreferences } from '@shared/constants/config'
import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'
import { normalizePrimaryColor } from '@utils/style/primaryColorTheme'

export const RENDERER_PREFERENCES_STORAGE_KEY = 'renderer-preferences'
export const RENDERER_PREFERENCES_CHANGED_EVENT = 'velaros:renderer-preferences-changed'

const AppLocales = new Set<AppLocale>(['zh-CN', 'en-US'])
const log = Log.tag('renderer-preferences')
const rendererPreferencesStore = createLocalStorageJsonStore({
  key: RENDERER_PREFERENCES_STORAGE_KEY,
  fallback: DefaultRendererPreferences,
  normalize: (value): RendererPreferences =>
    normalizeRendererPreferences(
      isObject(value) ? (value as Partial<RendererPreferences>) : undefined
    ),
  log,
  readErrorMessage: '读取 renderer preferences 失败，使用默认偏好',
  writeErrorMessage: '写入 renderer preferences 失败',
})

export function normalizeRendererPreferences(
  preferences: Partial<RendererPreferences> | undefined
): RendererPreferences {
  return {
    locale:
      isString(preferences?.locale) && AppLocales.has(preferences.locale as AppLocale)
        ? (preferences.locale as AppLocale)
        : DefaultRendererPreferences.locale,
    debugFeaturesEnabled:
      isBoolean(preferences?.debugFeaturesEnabled)
        ? preferences.debugFeaturesEnabled
        : DefaultRendererPreferences.debugFeaturesEnabled,
    showTranslationKeys:
      isBoolean(preferences?.showTranslationKeys)
        ? preferences.showTranslationKeys
        : DefaultRendererPreferences.showTranslationKeys,
    primaryColor: normalizePrimaryColor(preferences?.primaryColor),
  }
}

export function loadRendererPreferences(storage?: StorageLike): RendererPreferences {
  return rendererPreferencesStore.read(storage)
}

export function saveRendererPreferences(
  preferences: RendererPreferences,
  storage?: StorageLike,
  target: Window = window
): void {
  const normalized = normalizeRendererPreferences(preferences)
  rendererPreferencesStore.write(normalized, storage)
  target.dispatchEvent(
    new CustomEvent(RENDERER_PREFERENCES_CHANGED_EVENT, {
      detail: normalized,
    })
  )
}
