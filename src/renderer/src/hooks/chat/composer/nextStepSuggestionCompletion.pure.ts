import type { ChatSuggestionItem } from '@velaros/core/types'

function normalizeCompletionText(value: string): string {
  return value.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase()
}

/**
 * 输入框为空时展示全部下一步建议；用户开始输入后只保留前缀命中项。
 */
export function matchNextStepSuggestionPrefix(
  suggestions: readonly ChatSuggestionItem[],
  input: string
): ChatSuggestionItem[] {
  if (input.includes('\n')) return []
  if (input.length === 0) return [...suggestions]

  const normalizedPrefix = normalizeCompletionText(input)
  if (!normalizedPrefix) return []

  return suggestions.filter((suggestion) =>
    normalizeCompletionText(suggestion.prompt).startsWith(normalizedPrefix)
  )
}

export function findHighestConfidenceNextStepSuggestion(
  suggestions: readonly ChatSuggestionItem[]
): ChatSuggestionItem | undefined {
  return suggestions.reduce<ChatSuggestionItem | undefined>(
    (best, suggestion) => (!best || suggestion.confidence > best.confidence ? suggestion : best),
    undefined
  )
}

export function isNextStepSuggestionExactMatch(
  suggestion: ChatSuggestionItem,
  input: string
): boolean {
  return normalizeCompletionText(suggestion.prompt) === normalizeCompletionText(input)
}
