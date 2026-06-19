import type { ModelMessage } from 'ai'
import type { ModelRequestOptions } from '@velaros/core/types'

const SessionPromptCacheKeyHashSeed = 0x811c9dc5
const SessionPromptCacheKeyHashPrime = 0x01000193
const SessionPromptCacheKeyPrefixMaxChars = 48

type ProviderOptions = ModelRequestOptions['providerOptions']
type ModelMessageProviderOptions = NonNullable<ModelMessage['providerOptions']>

function markLatestUserMessagePromptCacheBreakpoint(
  messages: readonly ModelMessage[]
): ModelMessage[] {
  const latestUserIndex = messages.findLastIndex((message) => message.role === 'user')
  if (latestUserIndex < 0) return [...messages]

  const next = messages.map((message, index) =>
    index === latestUserIndex ? message : removeStaleUserPromptCacheBoundary(message)
  )

  const target = next[latestUserIndex]
  if (!target) return next

  const providerOptions = target.providerOptions
  const anthropicOptions = providerOptions?.anthropic
  if (isPresent(anthropicOptions) && !isObject(anthropicOptions)) return next
  if (
    isObject(anthropicOptions) &&
    isPresent((anthropicOptions as { cacheControl?: unknown }).cacheControl)
  ) {
    return next
  }

  next[latestUserIndex] = {
    ...target,
    providerOptions: {
      ...(providerOptions ?? {}),
      anthropic: {
        ...((anthropicOptions ?? {}) as Record<string, unknown>),
        cacheControl: { type: 'ephemeral' },
      },
    },
  }
  return next
}

function removeStaleUserPromptCacheBoundary(message: ModelMessage): ModelMessage {
  if (message.role !== 'user') return message

  const providerOptions = message.providerOptions
  const anthropicOptions = providerOptions?.anthropic
  if (!isObject(providerOptions) || !isObject(anthropicOptions)) return message
  if (!isPresent((anthropicOptions as { cacheControl?: unknown }).cacheControl)) return message

  const nextAnthropicOptions = omitRecordKey(anthropicOptions as Record<string, unknown>, 'cacheControl')
  const nextProviderOptions: ModelMessageProviderOptions = {
    ...(providerOptions as ModelMessageProviderOptions),
  }

  if (Object.keys(nextAnthropicOptions).isEmpty) {
    delete nextProviderOptions.anthropic
  } else {
    nextProviderOptions.anthropic = nextAnthropicOptions as ModelMessageProviderOptions[string]
  }

  const nextMessage = { ...message } as ModelMessage
  nextMessage.providerOptions = nextProviderOptions
  return nextMessage
}

function omitRecordKey(record: Record<string, unknown>, omittedKey: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== omittedKey)
  )
}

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

export {
  markLatestUserMessagePromptCacheBreakpoint,
  mergeSessionPromptCacheProviderOptions,
  resolveSessionPromptCacheKey,
}
