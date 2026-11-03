import { isPresent, isString, stringifyPretty } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

/** JSON 按结构缩进，字符串里的换行按实际行展示；导出仍使用原始数据。 */
export function formatDebugContent(value: unknown): string {
  if (!isPresent(value)) return ''
  let structured: unknown = value
  if (isString(value)) {
    const parsed = Result.wrapSync<unknown>(() => JSON.parse(value))
    // 普通文本或尚未完整的 JSON 直接保留原文。
    if (!parsed.ok) return value
    structured = parsed.data
  }
  if (isString(structured)) return structured
  const serialized = Result.wrapSync(() => stringifyPretty(structured))
  if (!serialized.ok) return String(value)
  // 逐个处理 JSON 字符串里的转义，保留路径和字面量 \\n。
  return serialized.data.replace(/"(?:\\.|[^"\\])*"/g, (token) =>
    token.replace(/\\([\\nrt"])/g, (escape, character: string) => {
      switch (character) {
        case 'n':
          return '\n'
        case 'r':
          return '\r'
        case 't':
          return '\t'
        default:
          return escape
      }
    })
  )
}
