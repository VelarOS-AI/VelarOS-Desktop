import type { AppLocale } from '@shared/types'
import { normalizeInline } from '@utils/tool/toolCallSummary.utils'
import { translateMessage } from '@/i18n/core/i18n.shared'

const log = typeof Log === 'undefined' ? null : Log.tag('tool-display-utils')

/** Default max chars before truncation in command stdout/stderr and related debug views. */
export const DEFAULT_COMMAND_TOOL_DISPLAY_MAX_CHARS = 6000

/** Default max chars for generic JSON tool-arg/result dumps in default tool render. */
export const DEFAULT_TOOL_JSON_PREVIEW_MAX_CHARS = 8000

export function formatUnknownPayload(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch (error) {
    log?.debug('序列化工具展示 payload 失败，使用字符串兜底', {
      error: String(error),
    })
    return String(value)
  }
}

/**
 * Truncates long text for on-screen tool/debug views.
 * Preserves the slice + blank line + `... [<bracketInner>]` pattern.
 */
export function truncateForDisplay(text: string, maxChars: number, bracketInner: string): string {
  if (text.length <= maxChars) {
    return text
  }

  return `${text.slice(0, maxChars)}\n\n... [${bracketInner}]`
}

export function truncateLocalizedCommandOutput(
  text: string,
  locale: AppLocale,
  maxChars: number = DEFAULT_COMMAND_TOOL_DISPLAY_MAX_CHARS
): string {
  return truncateForDisplay(
    text,
    maxChars,
    translateMessage(locale, 'commandTool.truncated', {
      length: text.length,
    })
  )
}

export function formatCompactToolText(text: string): string {
  return normalizeInline(text)
}
