import type { AppLocale } from '@shared/types'

import { MAX_WIDGET_HEIGHT, MIN_WIDGET_HEIGHT } from './widgetToolConstants'

export function clampHeight(value: number): number {
  return Math.min(Math.max(Math.ceil(value), MIN_WIDGET_HEIGHT), MAX_WIDGET_HEIGHT)
}

export function readString(value: unknown): Nullable<string> {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function formatWidgetIdentifier(value: unknown): Nullable<string> {
  return (<T,>(value: T) => (isPresent(value) ? value : null))(readString(value)?.replaceAll('_', ' ').trim())
}

export function readLocalizedWidgetTitle(args: Record<string, unknown>, locale: AppLocale): Nullable<string> {
  const titleMap =
    readRecord(args.display_title) ?? readRecord(args.localized_title) ?? readRecord(args.title_i18n)

  if (!titleMap) {
    return null
  }

  const localeKeys = locale === 'zh-CN' ? ['zh-CN', 'zh', 'zhCN'] : ['en-US', 'en', 'enUS']
  for (const key of localeKeys) {
    const title = readString(titleMap[key])
    if (title) {
      return title
    }
  }

  return null
}

export function resolveWidgetTitle(args: Record<string, unknown>, locale: AppLocale, fallback: string): string {
  const localizedTitle = readLocalizedWidgetTitle(args, locale)
  if (localizedTitle) {
    return localizedTitle
  }

  const identifierTitle = formatWidgetIdentifier(args.title)
  if (!identifierTitle) {
    return fallback
  }

  const isAsciiTitle = [...identifierTitle].every((char) => {
    const codePoint = char.codePointAt(0)
    return typeof codePoint === 'number' && codePoint <= 0x7f
  })

  if (locale === 'zh-CN' && isAsciiTitle) {
    return fallback
  }

  return identifierTitle
}
