import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'
import { AppError } from '@shared/error'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'
import { airJellyGatewayClient, type AirJellyAgentModelConfig } from './AirJellyGatewayClient'

type GatewayFetch = typeof fetch
type ProviderOptions = NonNullable<LanguageModelV3CallOptions['providerOptions']>

const REASONING_MODEL_MATCHERS: Record<string, RegExp[]> = {
  anthropic: [/claude-(?:opus|sonnet|haiku)-4/i, /claude-3[.-]7-sonnet/i],
  bedrock: [/claude-(?:opus|sonnet|haiku)-4/i, /claude-3[.-]7-sonnet/i],
  google: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
  vertex: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
  deepseek: [/deepseek-reasoner/i],
  openrouter: [/reasoner|reasoning|thinking/i],
}

interface ResolvedAirJellyModel {
  model: LanguageModelV3
  config: AirJellyAgentModelConfig
}

class AirJellyModelAdapter extends ModelAdapter {
  constructor() {
    super(['airjelly'])
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const gatewayUrl = airJellyGatewayClient.resolveGatewayUrl(this.resolveBaseURL(config))
    return () => new AirJellyDynamicLanguageModel(gatewayUrl)
  }

  createEmbeddingRequest(
    config: ModelAdapterConfig,
    _model: string,
    texts: string[]
  ): EmbeddingRequest {
    const gatewayUrl = airJellyGatewayClient.resolveGatewayUrl(this.resolveBaseURL(config))
    const url = `${gatewayUrl}/api/ai/embedding`

    return {
      url,
      headers: {},
      body: { texts },
      execute: async () => {
        await airJellyGatewayClient.getEmbeddingInfo(gatewayUrl)

        const response = await airJellyGatewayClient.fetch(gatewayUrl, url, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ texts }),
        })

        if (!response.ok) {
          const text = await response.text().catch(() => '')
          throw new AppError(
            'NETWORK',
            `AirJelly embedding 请求失败：${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`
          )
        }

        return response.json()
      },
    }
  }
}

class AirJellyDynamicLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = 'v3'
  readonly provider = 'airjelly'
  readonly modelId = 'airjelly/agent-model'
  readonly supportedUrls = {}

  constructor(private readonly gatewayUrl: string) {}

  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    const { model, config } = await this.resolveModel()
    return model.doGenerate(this.applyRuntimeOptions(options, config))
  }

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const { model, config } = await this.resolveModel()
    return model.doStream(this.applyRuntimeOptions(options, config))
  }

  private async resolveModel(): Promise<ResolvedAirJellyModel> {
    const config = await airJellyGatewayClient.getAgentModelConfig(this.gatewayUrl)
    return {
      model: this.createProviderModel(config),
      config,
    }
  }

  private applyRuntimeOptions(
    options: LanguageModelV3CallOptions,
    config: AirJellyAgentModelConfig
  ): LanguageModelV3CallOptions {
    const reasoningOptions = createAirJellyReasoningProviderOptions(config)

    if (!reasoningOptions && !config.maxTokens) {
      return options
    }

    return {
      ...options,
      maxOutputTokens: options.maxOutputTokens ?? config.maxTokens,
      providerOptions: reasoningOptions
        ? this.mergeProviderOptions(options.providerOptions, reasoningOptions)
        : options.providerOptions,
    }
  }

  private mergeProviderOptions(
    existing: LanguageModelV3CallOptions['providerOptions'],
    next: ProviderOptions
  ): ProviderOptions {
    const merged: Record<string, unknown> = { ...(existing ?? {}) }

    Object.entries(next).forEach(([key, value]) => {
      const current = merged[key]
      merged[key] =
        current &&
        typeof current === 'object' &&
        !Array.isArray(current) &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value)
          ? { ...(current as Record<string, unknown>), ...(value as Record<string, unknown>) }
          : value
    })

    return merged as ProviderOptions
  }

  private createProviderModel(config: AirJellyAgentModelConfig): LanguageModelV3 {
    const gatewayFetch = this.createGatewayFetch()

    switch (config.provider) {
      case 'openrouter':
      case 'openai':
      case 'deepseek':
      case 'local':
      case 'volc':
        return createOpenAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/${config.provider}`,
          name: `airjelly.${config.provider}`,
          fetch: gatewayFetch,
        }).chat(config.model) as LanguageModelV3

      case 'anthropic':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/anthropic/v1`,
          name: 'airjelly.anthropic',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'bedrock':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/bridge/bedrock/v1`,
          name: 'airjelly.bedrock',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'google':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/google/v1beta`,
          name: 'airjelly.google',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'vertex':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/vertex/v1beta`,
          name: 'airjelly.vertex',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      default:
        throw new AppError('VALIDATION', `AirJelly Gateway 返回了未知 provider：${config.provider}`)
    }
  }

  private createGatewayFetch(): GatewayFetch {
    return (input, init) => airJellyGatewayClient.fetch(this.gatewayUrl, input, init)
  }
}

function shouldEnableAirJellyReasoning(config: AirJellyAgentModelConfig): boolean {
  if (typeof config.reasoning === 'boolean') {
    return config.reasoning
  }

  const matchers = REASONING_MODEL_MATCHERS[config.provider]
  return Boolean(matchers?.some((matcher) => matcher.test(config.model)))
}

function createAirJellyReasoningProviderOptions(
  config: AirJellyAgentModelConfig
): ProviderOptions | null {
  if (!shouldEnableAirJellyReasoning(config)) {
    return null
  }

  switch (config.provider) {
    case 'anthropic':
    case 'bedrock': {
      const anthropicOptions = supportsAdaptiveAnthropicThinking(config.model)
        ? {
            sendReasoning: true,
            thinking: {
              type: 'adaptive',
              display: 'summarized',
            },
            effort: 'medium',
          }
        : {
            sendReasoning: true,
            thinking: {
              type: 'enabled',
              budgetTokens: resolveThinkingBudget(config.maxTokens),
            },
          }

      return {
        anthropic: anthropicOptions,
        airjelly: anthropicOptions,
      } as ProviderOptions
    }
    case 'google':
    case 'vertex': {
      const googleOptions = {
        thinkingConfig: {
          includeThoughts: true,
          thinkingBudget: resolveThinkingBudget(config.maxTokens),
        },
      }

      return {
        google: googleOptions,
        vertex: googleOptions,
      } as ProviderOptions
    }
    default:
      return null
  }
}

function supportsAdaptiveAnthropicThinking(model: string): boolean {
  return /claude-(?:opus|sonnet|haiku)-4[-.]6/i.test(model)
}

function resolveThinkingBudget(maxTokens?: number): number {
  if (!maxTokens || !Number.isFinite(maxTokens)) {
    return 4096
  }

  return Math.max(1024, Math.min(8192, Math.floor(maxTokens * 0.35)))
}

export {
  AirJellyModelAdapter,
  createAirJellyReasoningProviderOptions,
  shouldEnableAirJellyReasoning,
}
