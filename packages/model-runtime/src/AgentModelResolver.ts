import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
  resolveProviderModelSelection,
} from '@velaros/core/constants/chat'
import { OllamaProviderId, resolveOllamaContextWindow } from '@velaros/core/constants/localModelEnv'
import {
  AirJellyAutoFallbackContextWindow,
  AirJellyAutoModelId,
  isAirJellyModelTierId,
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
  resolveAirJellyAutoContextWindow,
} from '@velaros/core/constants/modelCatalog'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderAdapterConfig,
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterRoutingConfig,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'

import { airJellyGatewayClient } from './AirJellyGatewayClient'
import type { LanguageModelFactory } from './ModelAdapter'
import { modelAdapterRegistry } from './ModelAdapterRegistry'
import { createThinkingDepthProviderOptions } from './ThinkingDepthModelOptions'

interface ResolvedAgentModelRuntime {
  provider: LanguageModelFactory
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
    status: 'selected' | 'skipped'
    reason?: string
  }>
  fallbackReason?: string
}

interface AirJellyRuntimeMetadata {
  model: string
  contextWindow: number
}

/**
 * AgentModelResolver — 把 ChatConfig + SystemConfig 解析成一个具体的可调用 LanguageModel。
 *
 * 它需要处理几条互相交叉的路径：
 *  1. 当前聊天配置（ChatConfig）所选 provider/model 是否可用：apiKey/baseURL 是否就绪、
 *     模型是否仍在 provider 的可选列表里（不在则走 resolveProviderModelSelection 的 fallback）。
 *  2. AirJelly 网关：调用网关接口拿到具体可用模型 + contextWindow，必要时回退到内置常量。
 *  3. OpenRouter “auto / free”模型：填充路由参数（OpenRouterRoutingConfig），透传给 SDK。
 *  4. 兜底：若 chatConfig 不可用，从 providerRuntimeConfigs 池中按顺序挑选第一个可用的 provider。
 *
 * 解析过程会留下 resolutionTrace，标记每个候选 provider 是 selected 还是 skipped（含 reason），
 * 这条 trace 会随 turn 一起发到 UI 用于 debug 面板。
 *
 * 注意：本 resolver 只做选择 + 元数据生成，真正的 LanguageModel 实例由 modelAdapterRegistry 创建。
 */
class AgentModelResolver {
  private readonly log = logRuntime.tag('AgentModelResolver')

  public async resolve(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'> & {
      thinkingDepth?: LooseOptional<ThinkingDepth>
    },
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): Promise<ResolvedAgentModelRuntime> {
    return this.resolveSingleRuntime(
      chatConfig,
      systemConfig.providerRuntimeConfigs,
      systemConfig.openRouter
    )
  }

  private async resolveSingleRuntime(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'> & {
      thinkingDepth?: LooseOptional<ThinkingDepth>
    },
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    openRouterConfig: OpenRouterRoutingConfig
  ): Promise<ResolvedAgentModelRuntime> {
    const chatModelResolution = resolveProviderModelSelection(chatConfig.provider, chatConfig.model)
    const chatRuntimeConfig = this.getProviderRuntimeConfig(
      providerRuntimeConfigs,
      chatConfig.provider
    )

    if (
      this.isProviderAvailable(chatConfig.provider, chatConfig.apiKey, true, providerRuntimeConfigs)
    ) {
      return this.createRuntime(
        chatConfig.provider,
        chatModelResolution.model,
        chatConfig.apiKey,
        chatConfig.baseURL,
        chatConfig.thinkingDepth,
        openRouterConfig,
        toNullable(chatRuntimeConfig?.adapter),
        'chat-config',
        chatModelResolution.didFallback
          ? [
              {
                provider: chatConfig.provider,
                model: chatConfig.model,
                status: 'skipped',
                reason: '当前聊天模型已不在可用列表中',
              },
              {
                provider: chatConfig.provider,
                model: chatModelResolution.model,
                status: 'selected',
              },
            ]
          : [
              {
                provider: chatConfig.provider,
                model: chatModelResolution.model,
                status: 'selected',
              },
            ],
        chatModelResolution.didFallback
          ? `当前聊天模型不可用，已按顺序回退到 ${chatConfig.provider} / ${chatModelResolution.model}`
          : undefined
      )
    }

    const fallback = this.getFirstAvailableProviderConfig(providerRuntimeConfigs)
    if (fallback) {
      const fallbackModel = getResolvedProviderModel(fallback.provider, fallback.defaultModel)
      return this.createRuntime(
        fallback.provider,
        fallbackModel,
        fallback.apiKey,
        fallback.baseURL,
        chatConfig.thinkingDepth,
        openRouterConfig,
        toNullable(fallback.adapter),
        'provider-pool',
        [
          {
            provider: chatConfig.provider,
            model: chatConfig.model,
            status: 'skipped',
            reason: '当前聊天模型不可用',
          },
          {
            provider: fallback.provider,
            model: fallbackModel,
            status: 'selected',
          },
        ],
        `当前聊天模型不可用，已回退到 ${fallback.provider} / ${fallbackModel}`
      )
    }

    return this.createRuntime(
      chatConfig.provider,
      chatModelResolution.model,
      chatConfig.apiKey,
      chatConfig.baseURL,
      chatConfig.thinkingDepth,
      openRouterConfig,
      toNullable(chatRuntimeConfig?.adapter),
      'chat-config',
      chatModelResolution.didFallback
        ? [
            {
              provider: chatConfig.provider,
              model: chatConfig.model,
              status: 'skipped',
              reason: '当前聊天模型已不在可用列表中',
            },
            {
              provider: chatConfig.provider,
              model: chatModelResolution.model,
              status: 'selected',
            },
          ]
        : [
            {
              provider: chatConfig.provider,
              model: chatModelResolution.model,
              status: 'selected',
            },
          ],
      chatModelResolution.didFallback
        ? `当前聊天模型不可用，已按顺序回退到 ${chatConfig.provider} / ${chatModelResolution.model}`
        : undefined
    )
  }

  private getFirstAvailableProviderConfig(
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): Nullable<AgentProviderRuntimeConfig> {
    return toNullable(
      this.getNormalizedProviderRuntimeConfigs(providerRuntimeConfigs).find((config) =>
        this.isProviderAvailable(
          config.provider,
          config.apiKey,
          config.enabled,
          providerRuntimeConfigs
        )
      )
    )
  }

  private getProviderRuntimeConfig(
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    providerId: ChatProviderId
  ): Nullable<AgentProviderRuntimeConfig> {
    return toNullable(
      this.getNormalizedProviderRuntimeConfigs(providerRuntimeConfigs).find(
        (config) => config.provider === providerId
      )
    )
  }

  private getNormalizedProviderRuntimeConfigs(
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): AgentProviderRuntimeConfig[] {
    const providerIds = new Set<ChatProviderId>(
      providerRuntimeConfigs.map((config) => config.provider)
    )
    const normalized = [...providerRuntimeConfigs]

    ChatProviderPresets.forEach(({ id: providerId }) => {
      if (!providerIds.has(providerId)) {
        normalized.push(getDefaultProviderRuntimeConfig(providerId))
      }
    })

    return normalized
  }

  private isProviderAvailable(
    providerId: ChatProviderId,
    apiKey: string,
    enabled: boolean,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): boolean {
    if (!enabled || !modelAdapterRegistry.supportsProvider(providerId)) {
      return false
    }

    const runtimeConfig = this.getProviderRuntimeConfig(providerRuntimeConfigs, providerId)
    if (getModelProviderManifest(providerId).adapterKind === 'custom-js') {
      return !(runtimeConfig?.adapter?.source ?? '').isBlank
    }

    const preset = getModelProviderManifest(providerId)
    if (preset.apiKeyOptional) {
      return true
    }

    if (!apiKey.isBlank) {
      return true
    }

    if (!!runtimeConfig?.apiKey && !runtimeConfig.apiKey.isBlank) {
      return true
    }

    const envName = getChatProviderApiKeyEnv(providerId)
    return !!envName && !String(process.env[envName] ?? '').isBlank
  }

  private async createRuntime(
    providerId: ChatProviderId,
    model: string,
    apiKey: string,
    baseURL: string,
    thinkingDepth: LooseOptional<ThinkingDepth>,
    openRouterConfig: OpenRouterRoutingConfig,
    adapter: LooseOptional<AgentProviderAdapterConfig>,
    resolutionSource: ResolvedAgentModelRuntime['resolutionSource'],
    resolutionTrace: ResolvedAgentModelRuntime['resolutionTrace'],
    fallbackReason?: string
  ): Promise<ResolvedAgentModelRuntime> {
    const resolvedModel = this.resolveRuntimeModel(providerId, model, openRouterConfig)
    const fallbackModel = !resolvedModel.model.isBlank
      ? resolvedModel.model
      : (getModelProviderManifest(providerId).modelSuggestions.first ?? '')
    const airJellyMetadata = await this.resolveAirJellyRuntimeMetadata(
      providerId,
      fallbackModel,
      baseURL
    )
    const runtimeModel =
      providerId === 'airjelly' && isAirJellyModelTierId(fallbackModel)
        ? fallbackModel
        : (airJellyMetadata?.model ?? fallbackModel)
    const modelRequestOptions = this.mergeModelRequestOptions(
      resolvedModel.requestOptions,
      createThinkingDepthProviderOptions(providerId, runtimeModel, thinkingDepth)
    )
    const runtimeTrace = resolutionTrace.map((entry) =>
      entry.status === 'selected' && entry.provider === providerId
        ? {
            ...entry,
            model: runtimeModel,
          }
        : entry
    )

    return {
      // TODO[主链路-35]: 这里把最终 provider/model 选择落到模型适配器；后续 streamText 调用的是这个 factory 生成的 LanguageModel。
      provider: modelAdapterRegistry.createLanguageModelFactory({
        provider: providerId,
        apiKey,
        baseURL,
        adapter,
        thinkingDepth,
      }),
      providerId,
      model: runtimeModel,
      contextWindow: airJellyMetadata?.contextWindow ?? this.resolveContextWindow(providerId),
      modelRequestOptions,
      resolutionSource,
      resolutionTrace: runtimeTrace,
      fallbackReason,
    }
  }

  private resolveContextWindow(providerId: ChatProviderId): number | undefined {
    if (providerId !== OllamaProviderId) {
      return undefined
    }

    return toOptional(resolveOllamaContextWindow())
  }

  private mergeModelRequestOptions(
    requestOptions: ModelRequestOptions | undefined,
    providerOptions: Nullable<Record<string, unknown>>
  ): ModelRequestOptions | undefined {
    if (!providerOptions) {
      return requestOptions
    }

    return {
      ...(requestOptions ?? {}),
      providerOptions: {
        ...(requestOptions?.providerOptions ?? {}),
        ...providerOptions,
      },
    }
  }

  private resolveRuntimeModel(
    providerId: ChatProviderId,
    model: string,
    openRouterConfig: OpenRouterRoutingConfig
  ): { model: string; requestOptions?: ModelRequestOptions } {
    if (!isOpenRouterCompatibleProvider(providerId)) {
      return {
        model: getResolvedProviderModel(providerId, model),
      }
    }

    const requestedModel = model.trim()
    if (
      requestedModel === OpenRouterFreeModelId ||
      (openRouterConfig.useFreeModelsForDebug &&
        (requestedModel.isBlank || requestedModel === OpenRouterAutoModelId))
    ) {
      return {
        model: OpenRouterFreeModelId,
        requestOptions: {
          openRouter: {
            useFreeModelsForDebug: true,
          },
        },
      }
    }

    if (requestedModel.isBlank || requestedModel === OpenRouterAutoModelId) {
      return {
        model: OpenRouterAutoModelId,
        requestOptions: {
          openRouter: {
            allowedModels: [],
          },
        },
      }
    }

    return {
      model: getResolvedProviderModel(providerId, requestedModel),
    }
  }

  private async resolveAirJellyRuntimeMetadata(
    providerId: ChatProviderId,
    model: string,
    baseURL: string
  ): Promise<Nullable<AirJellyRuntimeMetadata>> {
    if (providerId !== 'airjelly') {
      return null
    }

    try {
      const config = await airJellyGatewayClient.getAgentModelConfig(baseURL, model)
      const providerPrefix = this.resolveAirJellyOpenRouterProviderPrefix(config.provider)
      const contextModel = this.resolveAirJellyContextModel(config.provider, config.model)

      return {
        model: contextModel,
        contextWindow: resolveAirJellyAutoContextWindow(contextModel, providerPrefix),
      }
    } catch (error) {
      this.log.warn('airjelly agent model context fallback', {
        error: error instanceof Error ? error.message : String(error),
      })
      return {
        model,
        contextWindow:
          model === AirJellyAutoModelId
            ? AirJellyAutoFallbackContextWindow
            : resolveAirJellyAutoContextWindow(model),
      }
    }
  }

  private resolveAirJellyContextModel(provider: string, model: string): string {
    const normalizedModel = model.trim()
    if (normalizedModel.isBlank) {
      return AirJellyAutoModelId
    }

    if (normalizedModel.includes('/')) {
      return normalizedModel
    }

    const providerPrefix = this.resolveAirJellyOpenRouterProviderPrefix(provider)
    return providerPrefix ? `${providerPrefix}/${normalizedModel}` : normalizedModel
  }

  private resolveAirJellyOpenRouterProviderPrefix(provider: string): Nullable<string> {
    switch (provider.trim().toLowerCase()) {
      case 'anthropic':
      case 'bedrock':
        return 'anthropic'
      case 'deepseek':
        return 'deepseek'
      case 'google':
      case 'vertex':
        return 'google'
      case 'openai':
        return 'openai'
      default:
        return null
    }
  }
}

export { AgentModelResolver }
export type { ResolvedAgentModelRuntime }
