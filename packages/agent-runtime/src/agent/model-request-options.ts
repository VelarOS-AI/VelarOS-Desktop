import type { ModelRequestOptions } from '@velaros/core/types'

const SessionPromptCacheKeyHashSeed = 0x811c9dc5
const SessionPromptCacheKeyHashPrime = 0x01000193
const SessionPromptCacheKeyPrefixMaxChars = 48

type ProviderOptions = ModelRequestOptions['providerOptions']

function resolveSessionPromptCacheKey(sessionId: LooseOptional<string>): LooseOptional<string> {
  const trimmed = sessionId?.trim()
  if (!trimmed || trimmed === 'unknown-session') return undefined

  const safePrefix = trimmed
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SessionPromptCacheKeyPrefixMaxChars)
  const prefix = safePrefix || 'session'
  return `session-${prefix}-${hashPromptCacheKey(trimmed)}`
}

function mergeSessionPromptCacheProviderOptions(
  modelRequestOptions: LooseOptional<ModelRequestOptions>,
  sessionId: LooseOptional<string>
): ProviderOptions {
  const providerOptions = modelRequestOptions?.providerOptions
  const promptCacheKey = resolveSessionPromptCacheKey(sessionId)
  if (!promptCacheKey) return providerOptions

  const existingOpenAiOptions = providerOptions?.openai
  if (isObject(existingOpenAiOptions)) {
    const existingPromptCacheKey = (existingOpenAiOptions as { promptCacheKey?: unknown }).promptCacheKey
    if (isString(existingPromptCacheKey) && !existingPromptCacheKey.trim().isEmpty) return providerOptions
  } else if (isPresent(existingOpenAiOptions)) {
    return providerOptions
  }

  return {
    ...(providerOptions ?? {}),
    openai: {
      ...((existingOpenAiOptions ?? {}) as Record<string, unknown>),
      promptCacheKey,
    },
  }
}

function hashPromptCacheKey(value: string): string {
  let hash = SessionPromptCacheKeyHashSeed
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, SessionPromptCacheKeyHashPrime) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export { mergeSessionPromptCacheProviderOptions, resolveSessionPromptCacheKey }
