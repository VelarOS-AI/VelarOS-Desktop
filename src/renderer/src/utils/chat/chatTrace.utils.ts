import type { AppLocale } from '@velaros/ipc/protocol'

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

export function formatTraceTimestamp(value: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}
