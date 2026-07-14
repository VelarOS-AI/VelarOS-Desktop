import type { ChatSuggestionItem } from '@velaros/core/types'

function normalizeCompletionText(value: string): string {
  return value.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase()
}

/**
 * 下一步建议不是默认抽屉：只有用户已经输入了非空前缀，且该前缀能命中提示词时才展示。
 */
export function matchNextStepSuggestionPrefix(
  suggestions: readonly ChatSuggestionItem[],
  input: string
): ChatSuggestionItem[] {
  if (input.includes('\n')) return []

  const normalizedPrefix = normalizeCompletionText(input)
  if (!normalizedPrefix) return []

  return suggestions.filter((suggestion) =>
    normalizeCompletionText(suggestion.prompt).startsWith(normalizedPrefix)
  )
}

export function isNextStepSuggestionExactMatch(
  suggestion: ChatSuggestionItem,
  input: string
): boolean {
  return normalizeCompletionText(suggestion.prompt) === normalizeCompletionText(input)
}
