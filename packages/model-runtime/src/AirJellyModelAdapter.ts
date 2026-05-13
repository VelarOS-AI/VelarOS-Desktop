import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'
import { AppError } from '@velaros/core/error'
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

/**
 * AirJelly Gateway 模型适配器。
 *
 * Gateway 会在运行时返回实际 provider/model 配置；本适配器创建的是一个动态模型，
 * 每次调用前先从 Gateway 解析真实 provider，再代理到对应 AI SDK provider。
 */
class AirJellyModelAdapter extends ModelAdapter {
  constructor() {
    super(['airjelly'])
  }

  /** 创建动态 LanguageModel。 */
  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const gatewayUrl = airJellyGatewayClient.resolveGatewayUrl(this.resolveBaseURL(config))
    return () => new AirJellyDynamicLanguageModel(gatewayUrl)
  }

  /** AirJelly embedding 走 Gateway 自定义接口，并可提供 execute 直接执行。 */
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
        // 先读取 embedding-info，确保登录/签名链路可用，也能提前发现 gateway 配置错误。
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

/**
 * AirJelly 动态语言模型。
 *
 * 它实现 AI SDK LanguageModelV3，但真正的底层模型由 Gateway 返回；
 * 这样开发/实验环境可以在不改桌面端配置的情况下切换后端 provider。
 */
class AirJellyDynamicLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = 'v3'
  readonly provider = 'airjelly'
  readonly modelId = 'airjelly/agent-model'
  readonly supportedUrls = {}

  constructor(private readonly gatewayUrl: string) {}

  /** 非流式生成入口。 */
  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    const { model, config } = await this.resolveModel()
    return model.doGenerate(this.applyRuntimeOptions(options, config))
  }

  /** 流式生成入口。 */
  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const { model, config } = await this.resolveModel()
    return model.doStream(this.applyRuntimeOptions(options, config))
  }

  /** 从 Gateway 读取实际 provider/model 配置并创建底层模型。 */
  private async resolveModel(): Promise<ResolvedAirJellyModel> {
    const config = await airJellyGatewayClient.getAgentModelConfig(this.gatewayUrl)
    return {
      model: this.createProviderModel(config),
      config,
    }
  }

  /**
   * 应用 Gateway 返回的运行时选项。
   *
   * maxTokens 会作为 maxOutputTokens 兜底；reasoning 模型会注入 providerOptions。
   */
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

  /** 深度合并 providerOptions 的第一层 provider 配置。 */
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

  /** 根据 Gateway provider 创建对应 AI SDK 模型。 */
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

  /** 所有模型请求都通过 gateway client 签名代理。 */
  private createGatewayFetch(): GatewayFetch {
    return (input, init) => airJellyGatewayClient.fetch(this.gatewayUrl, input, init)
  }
}

/** 根据显式 reasoning 开关或模型名判断是否开启推理参数。 */
function shouldEnableAirJellyReasoning(config: AirJellyAgentModelConfig): boolean {
  if (typeof config.reasoning === 'boolean') {
    return config.reasoning
  }

  const matchers = REASONING_MODEL_MATCHERS[config.provider]
  return Boolean(matchers?.some((matcher) => matcher.test(config.model)))
}

/** 为支持 reasoning 的 provider 构造对应 providerOptions。 */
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

/** Claude 4.6 系列支持 adaptive thinking。 */
function supportsAdaptiveAnthropicThinking(model: string): boolean {
  return /claude-(?:opus|sonnet|haiku)-4[-.]6/i.test(model)
}

/** 根据 maxTokens 推导 thinking budget，并限制在合理区间。 */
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
