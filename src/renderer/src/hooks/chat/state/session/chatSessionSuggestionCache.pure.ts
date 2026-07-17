import type { AppLocale, ChatProviderId, ChatSuggestionItem } from '@velaros/core/types'

import type { ChatSessionNextStepSuggestionCache } from '../../runtime/models/chatTypes'

export interface NextStepSuggestionCacheKeyInput {
  sessionId: string
  finishedAt: number
  locale: AppLocale
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  modelConfigKey: string
}

/** JSON tuple avoids delimiter collisions in provider/model ids while keeping the key deterministic. */
export function buildNextStepSuggestionCacheKey(input: NextStepSuggestionCacheKeyInput): string {
  return JSON.stringify([
    'next-turn',
    input.sessionId,
    input.finishedAt,
    input.locale,
    input.selectedProvider ?? '',
    input.selectedModel,
    input.modelConfigKey,
  ])
}

export function createNextStepSuggestionCache(
  cacheKey: string,
  suggestions: readonly ChatSuggestionItem[],
  generatedAt: number
): ChatSessionNextStepSuggestionCache {
  return {
    cacheKey,
    suggestions: suggestions.map((suggestion) => ({ ...suggestion })),
    generatedAt,
  }
}

export function resolveNextStepSuggestionCache(
  cache: Nullable<ChatSessionNextStepSuggestionCache>,
  cacheKey: string
): Nullable<ChatSuggestionItem[]> {
  return cache?.cacheKey === cacheKey ? cache.suggestions : null
}

function normalizeSuggestion(value: unknown): Nullable<ChatSuggestionItem> {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Partial<ChatSuggestionItem>
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id.trim() ||
    typeof candidate.title !== 'string' ||
    !candidate.title.trim() ||
    typeof candidate.prompt !== 'string' ||
    !candidate.prompt.trim() ||
    typeof candidate.reason !== 'string' ||
    !candidate.reason.trim() ||
    typeof candidate.confidence !== 'number' ||
    !Number.isFinite(candidate.confidence)
  )
    return null

  return {
    id: candidate.id,
    title: candidate.title,
    prompt: candidate.prompt,
    reason: candidate.reason,
    confidence: candidate.confidence,
  }
}

/** Restore boundary: reject partial/corrupt cache data so it cannot suppress a fresh generation. */
export function normalizeStoredNextStepSuggestionCache(
  value: unknown
): Nullable<ChatSessionNextStepSuggestionCache> {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Partial<ChatSessionNextStepSuggestionCache>
  if (
    typeof candidate.cacheKey !== 'string' ||
    !candidate.cacheKey.trim() ||
    !Array.isArray(candidate.suggestions) ||
    candidate.suggestions.length > 3 ||
    typeof candidate.generatedAt !== 'number' ||
    !Number.isFinite(candidate.generatedAt)
  )
    return null

  const suggestions = candidate.suggestions.map(normalizeSuggestion)
  if (suggestions.some((suggestion) => !suggestion)) return null

  return {
    cacheKey: candidate.cacheKey,
    suggestions: suggestions as ChatSuggestionItem[],
    generatedAt: candidate.generatedAt,
  }
}
