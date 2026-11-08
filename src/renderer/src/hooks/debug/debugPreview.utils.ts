import { isEmpty, isString, isUndefined } from '@velaros-ai/velaros/core'

const MaxDebugPreviewCharacters = 8_192

export function serializeDebugPreview(value: unknown): {
  text: Nullable<string>
  truncated: boolean
} {
  if (isUndefined(value)) return { text: null, truncated: false }

  let rawText: string
  let truncated = false
  const previewString = (text: string): string => {
    if (text.length <= MaxDebugPreviewCharacters) return text
    truncated = true
    return `${text.slice(0, MaxDebugPreviewCharacters - 1)}…`
  }

  try {
    if (isString(value)) {
      rawText = previewString(value)
    } else {
      // 先截断附件等大字符串，避免为预览再复制完整的 base64 正文。
      rawText =
        JSON.stringify(value, (_key, item: unknown) =>
          isString(item) ? previewString(item) : item
        ) ?? String(value)
    }
  } catch {
    // arch-guard:silent-catch-ok 不可序列化预览值退回 String 表示
    rawText = previewString(String(value))
  }

  return { text: previewString(rawText), truncated }
}

export function serializeDebugPreviewArgs(args: readonly unknown[]): {
  text: Nullable<string>
  truncated: boolean
} {
  if (isEmpty(args)) return { text: null, truncated: false }

  if (args.length === 1) return serializeDebugPreview(args[0])

  return serializeDebugPreview(args)
}
