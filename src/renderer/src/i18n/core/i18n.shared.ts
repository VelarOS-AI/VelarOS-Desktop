import type { AppLocale } from '@shared/types'

import { type MessageKey,messages } from '../messages'

export interface TranslateParams {
  [key: string]: string | number
}

export interface I18nContextValue {
  locale: AppLocale
  setLocale: (locale: AppLocale) => Promise<void>
  t: (key: MessageKey, params?: TranslateParams) => string
}

let showTranslationKeys = false

export function setTranslationKeyDebugMode(enabled: boolean): void {
  showTranslationKeys = enabled
}

export function isTranslationKeyDebugModeEnabled(): boolean {
  return showTranslationKeys
}

export function readMessage(locale: AppLocale, key: MessageKey): string {
  if (typeof key !== 'string' || !key.length) {
    return ''
  }

  if (showTranslationKeys) {
    return key
  }

  const value = key
    .split('.')
    .reduce<unknown>((current, segment) => {
      if (!current || typeof current !== 'object') {
        return null
      }

      return (current as Record<string, unknown>)[segment]
    }, messages[locale])

  return typeof value === 'string' ? value : key
}

export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) {
    return template
  }

  return template.replace(/\{(\w+)\}/g, (_match, token: string) => String(params[token] ?? ''))
}

export function translateMessage(
  locale: AppLocale,
  key: MessageKey,
  params?: TranslateParams
): string {
  return interpolate(readMessage(locale, key), params)
}
