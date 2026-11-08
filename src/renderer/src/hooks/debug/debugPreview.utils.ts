import { isEmpty, isString, isUndefined, stringifyPretty } from '@velaros-ai/velaros/core'

export function serializeDebugPreview(value: unknown): {
  text: Nullable<string>
  truncated: boolean
} {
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

  return { text: rawText, truncated: false }
}

export function serializeDebugPreviewArgs(args: readonly unknown[]): {
  text: Nullable<string>
  truncated: boolean
} {
  if (isEmpty(args)) return { text: null, truncated: false }

  if (args.length === 1) return serializeDebugPreview(args[0])

  return serializeDebugPreview(args)
}
