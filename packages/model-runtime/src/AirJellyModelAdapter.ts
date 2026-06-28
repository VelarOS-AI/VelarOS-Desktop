import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'

import {
  type AirJellyModelTierId,
  isAirJellyModelTierId,
} from '@velaros/core/constants/modelCatalog'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { ChatProviderId } from '@velaros/core/types'

import { type AirJellyAgentModelConfig, airJellyGatewayClient } from './AirJellyGatewayClient'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'
import { applyPromptCacheProviderOptions } from './PromptCacheModelOptions'
import {
  isReasoningDisabledByLevel,
  mergeOpenRouterReasoning,
  resolveReasoningBudget,
  resolveReasoningEffort,
} from './ThinkingDepthModelOptions'

type GatewayFetch = typeof fetch
type GatewayFetchInit = Parameters<GatewayFetch>[1]
type ProviderOptions = NonNullable<LanguageModelV3CallOptions['providerOptions']>
type ProviderOptionValue = NonNullable<ProviderOptions[string]>

const openRouterReasoningMergeLog = logRuntime.tag('AirJellyOpenRouterReasoningMerge')
const airJellyReasoningLog = logRuntime.tag('AirJellyReasoning')
const AirJellyMaxOutputTokensHardLimit = 32_000

const CLAUDE_REASONING_MODEL_MATCHERS = [
  /claude-(?:opus|sonnet|haiku)-(?:latest|4(?:[.-]\d+)?)/i,
  /claude-(?:4(?:[.-]\d+)?)-(?:opus|sonnet|haiku)/i,
  /claude-(?:3[.-]7-sonnet|sonnet-3[.-]7)/i,
]

const CLAUDE_ADAPTIVE_THINKING_MATCHERS = [
  /claude-(?:opus|sonnet)-(?:latest|4[.-](?:6|7)(?:\D|$))/i,
  /claude-4[.-](?:6|7)(?:\D|$).*(?:opus|sonnet)/i,
]

const REASONING_MODEL_MATCHERS: Record<string, RegExp[]> = {
  anthropic: CLAUDE_REASONING_MODEL_MATCHERS,
  bedrock: CLAUDE_REASONING_MODEL_MATCHERS,
  google: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
  vertex: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
  deepseek: [/deepseek-reasoner/i],
  openrouter: [...CLAUDE_REASONING_MODEL_MATCHERS, /reasoner|reasoning|thinking/i],
}

/** Gateway 别名 provider；非具体底层 provider，不能直接用于创建模型。 */
const AirJellyGatewayProviderId = 'airjelly'

function resolveAirJellyGatewayTier(modelId: string): Nullable<AirJellyModelTierId> {
  const normalizedModelId = modelId.trim()
  return isAirJellyModelTierId(normalizedModelId) ? normalizedModelId : null
}

interface ResolvedAirJellyModel {
  model: LanguageModelV3
  config: AirJellyRuntimeModelConfig
}

type AirJellyRuntimeModelConfig = AirJellyAgentModelConfig &
  Pick<ModelAdapterConfig, 'thinkingDepth' | 'reasoningLevel'>

/**
 * AirJelly Gateway 模型适配器。
 *
 * Gateway 会在运行时返回实际 provider/model 配置；本适配器创建的是一个动态模型，
 * 每次调用前先从 Gateway 解析真实 provider，再代理到对应 AI SDK provider。
 */
class AirJellyModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  /** 创建动态 LanguageModel。 */
  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const gatewayUrl = airJellyGatewayClient.resolveGatewayUrl(this.resolveBaseURL(config))
    return (modelId) =>
      applyPromptCacheProviderOptions(
        new AirJellyDynamicLanguageModel(
          gatewayUrl,
          config.thinkingDepth,
          config.reasoningLevel,
          resolveAirJellyGatewayTier(modelId),
          toNullable(config.airJellyAgentModelConfig)
        )
      )
  }

  /** AirJelly embedding 走 Gateway 自定义接口，并可提供 execute 直接执行。 */
  public createEmbeddingRequest(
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

  constructor(
    private readonly gatewayUrl: string,
    private readonly thinkingDepth: ModelAdapterConfig['thinkingDepth'],
    private readonly reasoningLevel: ModelAdapterConfig['reasoningLevel'],
    private readonly gatewayTier: Nullable<AirJellyModelTierId>,
    private readonly resolvedConfig: Nullable<AirJellyAgentModelConfig>
  ) {}

  /** 非流式生成入口。 */
  public async doGenerate(
    options: LanguageModelV3CallOptions
  ): Promise<LanguageModelV3GenerateResult> {
    const { model, config } = await this.resolveModel()
    return model.doGenerate(this.applyRuntimeOptions(options, config))
  }

  /** 流式生成入口。 */
  public async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const { model, config } = await this.resolveModel()
    return model.doStream(this.applyRuntimeOptions(options, config))
  }

  /** 从 Gateway 读取实际 provider/model 配置并创建底层模型。 */
  private async resolveModel(): Promise<ResolvedAirJellyModel> {
    // resolvedConfig 可能是 Gateway 元数据不可用时的「兜底配置」，其 provider 仍是别名
    // 'airjelly'（仅用于上下文窗口估算，无法创建真实模型）。此时必须重新向 Gateway 解析
    // 出具体 provider；否则会以 'airjelly' 命中 createProviderModel 的 default，
    // 抛出「AirJelly Gateway 返回了未知 provider：airjelly」。Gateway 仍不可用时则抛出真实的
    // gateway 错误，而非误导性的 unknown-provider。
    const usableResolvedConfig =
      this.resolvedConfig && this.resolvedConfig.provider !== AirJellyGatewayProviderId
        ? this.resolvedConfig
        : null
    const config =
      usableResolvedConfig ??
      (await airJellyGatewayClient.getAgentModelConfig(this.gatewayUrl, this.gatewayTier))
    const runtimeConfig = {
      ...config,
      thinkingDepth: this.thinkingDepth,
      reasoningLevel: this.reasoningLevel,
    }
    return {
      model: this.createProviderModel(runtimeConfig),
      config: runtimeConfig,
    }
  }

  /**
   * 应用 Gateway 返回的运行时选项。
   *
   * Gateway 的 maxOutputTokens 会作为 maxOutputTokens 兜底；reasoning 模型会注入
   * providerOptions。
   */
  private applyRuntimeOptions(
    options: LanguageModelV3CallOptions,
    config: AirJellyRuntimeModelConfig
  ): LanguageModelV3CallOptions {
    const reasoningOptions = createAirJellyReasoningProviderOptions(config)
    // 可观测性：把 reasoning 注入决策记下来，便于排查"思考力度开关是否真生效"。
    // reasoningEnabled=true 但 injected=false 即"开关已开、却因 provider 未覆盖而落空"的死开关情况。
    airJellyReasoningLog.debug('reasoning 注入决策', {
      provider: config.provider,
      thinkingDepth: config.thinkingDepth,
      reasoningLevel: config.reasoningLevel,
      reasoningEnabled: shouldEnableAirJellyReasoning(config),
      injected: !!reasoningOptions,
      injectedProviders: reasoningOptions ? Object.keys(reasoningOptions) : [],
    })
    const gatewayMaxOutputTokens = resolveAirJellyMaxOutputTokens(config)
    const requestMaxOutputTokens = toPositiveInteger(options.maxOutputTokens)
    const maxOutputTokens =
      gatewayMaxOutputTokens && requestMaxOutputTokens
        ? Math.min(gatewayMaxOutputTokens, requestMaxOutputTokens)
        : (requestMaxOutputTokens ?? gatewayMaxOutputTokens)

    if (!reasoningOptions && !maxOutputTokens) return options

    return {
      ...options,
      maxOutputTokens,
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
        isPlainObject(current) && isPlainObject(value)
          ? { ...current, ...(value as Record<string, unknown>) }
          : value
    })

    return merged as ProviderOptions
  }

  /** 根据 Gateway provider 创建对应 AI SDK 模型。 */
  private createProviderModel(config: AirJellyRuntimeModelConfig): LanguageModelV3 {
    const gatewayFetch = this.createGatewayFetch(config)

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
        }).chat(config.model)

      case 'anthropic':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/anthropic/v1`,
          name: 'airjelly.anthropic',
          fetch: gatewayFetch,
        })(config.model)

      case 'bedrock':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/bridge/bedrock/v1`,
          name: 'airjelly.bedrock',
          fetch: gatewayFetch,
        })(config.model)

      case 'google':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/google/v1beta`,
          name: 'airjelly.google',
          fetch: gatewayFetch,
        })(config.model)

      case 'vertex':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/vertex/v1beta`,
          name: 'airjelly.vertex',
          fetch: gatewayFetch,
        })(config.model)

      default:
        throw new AppError('VALIDATION', `AirJelly Gateway 返回了未知 provider：${config.provider}`)
    }
  }

  /** 所有模型请求都通过 gateway client 签名代理。 */
  private createGatewayFetch(config: AirJellyRuntimeModelConfig): GatewayFetch {
    return (input, init) =>
      airJellyGatewayClient.fetch(
        this.gatewayUrl,
        input,
        applyAirJellyOpenRouterReasoningRequestBody(init, config)
      )
  }
}

/** AI SDK OpenAI provider 不会生成 OpenRouter reasoning 字段，这里在 Gateway 代理前补齐。 */
function applyAirJellyOpenRouterReasoningRequestBody(
  init: GatewayFetchInit,
  config: AirJellyAgentModelConfig & Pick<ModelAdapterConfig, 'thinkingDepth' | 'reasoningLevel'>
): GatewayFetchInit {
  if (config.provider !== 'openrouter' || !shouldEnableAirJellyReasoning(config)) return init

  const initRecord = init as GatewayFetchInit & { body?: unknown }
  const rawBody = initRecord?.body
  if (!isString(rawBody)) return init

  try {
    const body = JSON.parse(rawBody)
    if (!isPlainObject(body)) return init

    const mergedReasoning = mergeOpenRouterReasoning(
      body.reasoning,
      config.thinkingDepth,
      config.reasoningLevel
    )
    // 可观测性：这才是真机生效路径（auto→openrouter）。记下按 thinkingDepth 实际下发的 reasoning.effort。
    airJellyReasoningLog.debug('openrouter reasoning effort', {
      provider: config.provider,
      thinkingDepth: config.thinkingDepth,
      reasoning: mergedReasoning,
    })

    return {
      ...init,
      body: JSON.stringify({
        ...body,
        reasoning: mergedReasoning,
      }),
    }
  } catch (error) {
    openRouterReasoningMergeLog.debug('解析 Gateway OpenRouter body 失败，跳过 reasoning 合并', {
      error: String(error),
    })
    return init
  }
}

/** 根据显式 reasoning 开关或模型名判断是否开启推理参数。 */
function shouldEnableAirJellyReasoning(
  config: AirJellyAgentModelConfig & Pick<ModelAdapterConfig, 'reasoningLevel'>
): boolean {
  // off 档：用户显式要求本次请求完全不思考，优先级高于模型默认能力。
  if (isReasoningDisabledByLevel(config.reasoningLevel)) return false
  if (isBoolean(config.reasoning)) return config.reasoning

  const matchers = REASONING_MODEL_MATCHERS[config.provider]
  return Boolean(matchers?.some((matcher) => matcher.test(config.model)))
}

function toPositiveInteger(value?: number): number | undefined {
  if (!Number.isFinite(value) || !value || value <= 0) return undefined

  return Math.floor(value)
}

function clampAirJellyOutputTokens(value: number, contextWindow?: number): number {
  const contextLimit = toPositiveInteger(contextWindow)
  const contextBoundedValue = contextLimit ? Math.min(value, Math.max(1, contextLimit - 1)) : value
  return Math.min(contextBoundedValue, AirJellyMaxOutputTokensHardLimit)
}

function resolveAirJellyMaxOutputTokens(config: AirJellyAgentModelConfig): number | undefined {
  const explicitMaxOutputTokens = toPositiveInteger(config.maxOutputTokens)
  if (explicitMaxOutputTokens) return clampAirJellyOutputTokens(explicitMaxOutputTokens, config.contextWindow)

  return undefined
}

/** 为支持 reasoning 的 provider 构造对应 providerOptions。 */
function createAirJellyReasoningProviderOptions(
  config: AirJellyAgentModelConfig & Pick<ModelAdapterConfig, 'thinkingDepth' | 'reasoningLevel'>
): Nullable<ProviderOptions> {
  if (!shouldEnableAirJellyReasoning(config)) return null

  const maxOutputTokens = resolveAirJellyMaxOutputTokens(config)

  switch (config.provider) {
    case 'anthropic':
    case 'bedrock': {
      const anthropicOptions = createAirJellyAnthropicReasoningOptions(config, maxOutputTokens)

      return {
        anthropic: anthropicOptions,
        airjelly: anthropicOptions,
      }
    }
    case 'google':
    case 'vertex': {
      const googleOptions = {
        thinkingConfig: {
          includeThoughts: true,
          thinkingBudget: resolveReasoningBudget(
            maxOutputTokens,
            config.reasoningLevel,
            config.thinkingDepth
          ),
        },
      }

      return {
        google: googleOptions,
        vertex: googleOptions,
      }
    }
    case 'openai':
    case 'deepseek':
    case 'volc':
    case 'local': {
      // OpenAI-compatible reasoning 模型（如 deepseek-reasoner）用 reasoning_effort 控制思考力度，
      // 无对应 token budget 概念。未支持该字段的 endpoint 会忽略它，因此注入是安全的。
      const openAiCompatibleOptions = {
        reasoningEffort: resolveReasoningEffort(config.reasoningLevel, config.thinkingDepth),
      }

      return {
        openai: openAiCompatibleOptions,
        airjelly: openAiCompatibleOptions,
      }
    }
    default:
      return null
  }
}

function createAirJellyAnthropicReasoningOptions(
  config: AirJellyAgentModelConfig & Pick<ModelAdapterConfig, 'thinkingDepth' | 'reasoningLevel'>,
  maxOutputTokens?: number
): ProviderOptionValue {
  if (supportsAirJellyAdaptiveClaudeThinking(config.model)) return {
      sendReasoning: true,
      thinking: {
        type: 'adaptive',
        display: 'summarized',
      },
      effort: resolveReasoningEffort(config.reasoningLevel, config.thinkingDepth),
    }

  return {
    sendReasoning: true,
    thinking: {
      type: 'enabled',
      budgetTokens: resolveReasoningBudget(
        maxOutputTokens,
        config.reasoningLevel,
        config.thinkingDepth
      ),
    },
  }
}

function supportsAirJellyAdaptiveClaudeThinking(model: string): boolean {
  return CLAUDE_ADAPTIVE_THINKING_MATCHERS.some((matcher) => matcher.test(model))
}

export {
  AirJellyModelAdapter,
  applyAirJellyOpenRouterReasoningRequestBody,
  createAirJellyReasoningProviderOptions,
  resolveAirJellyGatewayTier,
  resolveAirJellyMaxOutputTokens,
  shouldEnableAirJellyReasoning,
}
