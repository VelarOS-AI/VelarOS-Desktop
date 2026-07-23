import { isString, stringifyPretty } from '@velaros/core'
const MAX_PREVIEW_CHARS = 8 * 1024

export function serializeDebugPreview(
  value: unknown,
  maxChars: number = MAX_PREVIEW_CHARS
): { text: Nullable<string>; truncated: boolean } {
  if (value === undefined) return { text: null, truncated: false }

  let rawText: string

  try {
    if (isString(value)) {
      rawText = value
    } else {
      rawText = stringifyPretty(value)
    }
  } catch {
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
  if (!args.length) return { text: null, truncated: false }

  if (args.length === 1) return serializeDebugPreview(args[0])

  return serializeDebugPreview(args)
}
