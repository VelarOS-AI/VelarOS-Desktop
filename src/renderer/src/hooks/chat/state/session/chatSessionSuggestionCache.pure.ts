import type { AppLocale, ChatSuggestionItem } from '@velaros/ipc/protocol'

import { isArray, isFiniteNumber, isObject, isString } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import type { ChatSessionNextStepSuggestionCache } from '../../runtime/models/chatTypes'

interface NextStepSuggestionCacheKeyInput {
  sessionId: string
  personId: Nullable<string>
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
    input.personId,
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
  if (!value || !isObject(value)) return null

  const candidate = value as Partial<ChatSuggestionItem>
  if (
    !isString(candidate.id) ||
    !candidate.id.trim() ||
    !isString(candidate.title) ||
    !candidate.title.trim() ||
    !isString(candidate.prompt) ||
    !candidate.prompt.trim() ||
    !isString(candidate.reason) ||
    !candidate.reason.trim() ||
    !isFiniteNumber(candidate.confidence)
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
  if (!value || !isObject(value)) return null

  const candidate = value as Partial<ChatSessionNextStepSuggestionCache>
  if (
    !isString(candidate.cacheKey) ||
    !candidate.cacheKey.trim() ||
    !isArray(candidate.suggestions) ||
    candidate.suggestions.length > 3 ||
    !isFiniteNumber(candidate.generatedAt)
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
