import type { AppLocale } from '@velaros/ipc/protocol'

import { isEmpty, isPlainObject, isString } from '@velaros-ai/velaros/core'

import { type MessageKey, messages } from '../messages'

export interface TranslateParams {
  [key: string]: string | number
}

export interface I18nContextValue {
  locale: AppLocale
  setLocale: (locale: AppLocale) => Promise<void>
  t: (key: MessageKey, params?: TranslateParams) => string
}

export function readMessage(locale: AppLocale, key: MessageKey): string {
  if (!isString(key) || isEmpty(key)) return ''

  const value = key.split('.').reduce<unknown>((current, segment) => {
    if (!current || !isPlainObject(current)) return null

    return current[segment]
  }, messages[locale])

  return isString(value) ? value : key
}

/**
 * 原样查目录：命中返回文案、**真正 miss 返回 `null`**（供带兜底的消费方用，如工具名回落
 * humanize）。与 `readMessage` 唯一区别是 miss 语义（null vs key）。
 */
export function readMessageOrNull(locale: AppLocale, key: MessageKey): Nullable<string> {
  if (!isString(key) || isEmpty(key)) return null

  const value = key.split('.').reduce<unknown>((current, segment) => {
    if (!current || !isPlainObject(current)) return null

    return current[segment]
  }, messages[locale])

  return isString(value) ? value : null
}

export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template

  return template.replace(/\{(\w+)\}/g, (_match, token: string) => String(params[token] ?? ''))
}

export function translateMessage(
  locale: AppLocale,
  key: MessageKey,
  params?: TranslateParams
): string {
  return interpolate(readMessage(locale, key), params)
}
