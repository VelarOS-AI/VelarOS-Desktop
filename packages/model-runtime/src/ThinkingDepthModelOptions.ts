import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'
import type { LanguageModel } from 'ai'

import type { ChatProviderId, ThinkingDepth } from '@velaros/core/types'
import { resolveThinkingDepth } from '@velaros/core/constants/typedFieldAsserts'

type ReasoningEffort = 'low' | 'medium' | 'high'
type ProviderOptions = NonNullable<LanguageModelV3CallOptions['providerOptions']>

const DefaultThinkingDepth: ThinkingDepth = 'balanced'

function requireThinkingDepth(depth?: LooseOptional<ThinkingDepth>): ThinkingDepth {
  return resolveThinkingDepth(depth, DefaultThinkingDepth, 'thinkingDepth')
}

function resolveThinkingDepthEffort(depth?: LooseOptional<ThinkingDepth>): ReasoningEffort {
  switch (requireThinkingDepth(depth)) {
    case 'fast':
      return 'low'
    case 'deep':
      return 'high'
    default:
      return 'medium'
  }
}

function resolveThinkingBudget(
  maxOutputTokens?: number,
  depth?: LooseOptional<ThinkingDepth>
): number {
  const normalizedDepth = requireThinkingDepth(depth)

  if (!maxOutputTokens || !Number.isFinite(maxOutputTokens)) {
    switch (normalizedDepth) {
      case 'fast':
        return 2048
      case 'deep':
        return 8192
      default:
        return 4096
    }
  }

  const multiplier =
    normalizedDepth === 'fast'
      ? 0.5
      : normalizedDepth === 'deep'
        ? 1.5
        : 1
  const maxBudget = normalizedDepth === 'deep' ? 12_000 : 8192

  return Math.max(1024, Math.min(maxBudget, Math.floor(maxOutputTokens * 0.35 * multiplier)))
}

function mergeOpenRouterReasoning(
  existing: unknown,
  depth?: LooseOptional<ThinkingDepth>
): Record<string, unknown> {
  const base = isPlainObject(existing) ? existing : {}

  return {
    ...base,
    effort: isString(base.effort) ? base.effort : resolveThinkingDepthEffort(depth),
  }
}

function createThinkingDepthProviderOptions(
  provider: ChatProviderId,
  model: string,
  depth?: LooseOptional<ThinkingDepth>
): Nullable<Record<string, unknown>> {
  if (!depth) {
    return null
  }

  switch (provider) {
    case 'openai':
      return matchesOpenAiReasoningModel(model)
        ? {
            openai: {
              reasoningEffort: resolveThinkingDepthEffort(depth),
              reasoningSummary: 'auto',
            },
          }
        : null
    case 'anthropic':
      return matchesClaudeReasoningModel(model)
        ? {
            anthropic: createAnthropicThinkingOptions(model, depth),
          }
        : null
    case 'google':
      return matchesGoogleReasoningModel(model)
        ? {
            google: {
              thinkingConfig: {
                includeThoughts: true,
                thinkingBudget: resolveThinkingBudget(undefined, depth),
              },
            },
          }
        : null
    default:
      return null
  }
}

function applyThinkingDepthProviderOptions(
  model: LanguageModel,
  provider: ChatProviderId,
  modelId: string,
  depth?: LooseOptional<ThinkingDepth>
): LanguageModel {
  const providerOptions = createThinkingDepthProviderOptions(provider, modelId, depth)
  if (!providerOptions || isString(model) || model.specificationVersion !== 'v3') {
    return model
  }

  return new ThinkingDepthLanguageModel(model, providerOptions as ProviderOptions)
}

class ThinkingDepthLanguageModel implements LanguageModelV3 {
  constructor(
    private readonly model: LanguageModelV3,
    private readonly providerOptions: ProviderOptions
  ) {}

  public get specificationVersion(): 'v3' {
    return this.model.specificationVersion
  }

  public get provider(): string {
    return this.model.provider
  }

  public get modelId(): string {
    return this.model.modelId
  }

  public get supportedUrls(): LanguageModelV3['supportedUrls'] {
    return this.model.supportedUrls
  }

  public doGenerate(
    options: LanguageModelV3CallOptions
  ): PromiseLike<LanguageModelV3GenerateResult> {
    return this.model.doGenerate(this.mergeOptions(options))
  }

  public doStream(options: LanguageModelV3CallOptions): PromiseLike<LanguageModelV3StreamResult> {
    return this.model.doStream(this.mergeOptions(options))
  }

  private mergeOptions(options: LanguageModelV3CallOptions): LanguageModelV3CallOptions {
    return {
      ...options,
      providerOptions: mergeProviderOptions(options.providerOptions, this.providerOptions),
    }
  }
}

function mergeProviderOptions(
  existing: LanguageModelV3CallOptions['providerOptions'],
  next: ProviderOptions
): ProviderOptions {
  const merged: Record<string, unknown> = { ...(existing ?? {}) }

  Object.entries(next).forEach(([key, value]) => {
    const current = merged[key]
    merged[key] =
      isPlainObject(current) && isPlainObject(value)
        ? { ...current, ...(value as Record<string, unknown>) }
        : value
  })

  return merged as ProviderOptions
}

function createAnthropicThinkingOptions(model: string, depth: ThinkingDepth): Record<string, unknown> {
  if (matchesAdaptiveClaudeThinkingModel(model)) {
    return {
      sendReasoning: true,
      thinking: {
        type: 'adaptive',
        display: 'summarized',
      },
      effort: resolveThinkingDepthEffort(depth),
    }
  }

  return {
    sendReasoning: true,
    thinking: {
      type: 'enabled',
      budgetTokens: resolveThinkingBudget(undefined, depth),
    },
  }
}

function matchesOpenAiReasoningModel(model: string): boolean {
  return /(?:^|\/)(?:o[34](?:-|$)|gpt-[45]|gpt-oss)/i.test(model)
}

function matchesClaudeReasoningModel(model: string): boolean {
  return [
    /claude-(?:opus|sonnet|haiku)-(?:latest|4(?:[.-]\d+)?)/i,
    /claude-(?:4(?:[.-]\d+)?)-(?:opus|sonnet|haiku)/i,
    /claude-(?:3[.-]7-sonnet|sonnet-3[.-]7)/i,
  ].some((matcher) => matcher.test(model))
}

function matchesAdaptiveClaudeThinkingModel(model: string): boolean {
  return [
    /claude-(?:opus|sonnet)-(?:latest|4[.-](?:6|7)(?:\D|$))/i,
    /claude-4[.-](?:6|7)(?:\D|$).*(?:opus|sonnet)/i,
  ].some((matcher) => matcher.test(model))
}

function matchesGoogleReasoningModel(model: string): boolean {
  return /gemini-(?:2\.5|3(?:[.-]|$))/i.test(model)
}

export {
  applyThinkingDepthProviderOptions,
  createThinkingDepthProviderOptions,
  mergeOpenRouterReasoning,
  requireThinkingDepth,
  resolveThinkingBudget,
  resolveThinkingDepthEffort,
}
export type { ReasoningEffort }
