import { isEmpty, isString, isUndefined, stringifyPretty } from '@velaros-ai/core'
const MAX_PREVIEW_CHARS = 8 * 1024

export function serializeDebugPreview(
  value: unknown,
  maxChars: number = MAX_PREVIEW_CHARS
): { text: Nullable<string>; truncated: boolean } {
  if (isUndefined(value)) return { text: null, truncated: false }

  let rawText: string

  try {
    if (isString(value)) {
      rawText = value
    } else {
      rawText = stringifyPretty(value)
    }
  } catch {
    // arch-guard:silent-catch-ok 不可序列化预览值退回 String 表示
    rawText = String(value)
  }

  if (rawText.length <= maxChars) return { text: rawText, truncated: false }

  return {
    text: `${rawText.slice(0, maxChars)}\n… [truncated ${rawText.length - maxChars} chars]`,
    truncated: true,
  }
}

export function serializeDebugPreviewArgs(args: unknown[]): {
  text: Nullable<string>
  truncated: boolean
} {
  if (isEmpty(args)) return { text: null, truncated: false }

  if (args.length === 1) return serializeDebugPreview(args[0])

  return serializeDebugPreview(args)
}
