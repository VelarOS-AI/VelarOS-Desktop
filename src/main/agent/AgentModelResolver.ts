import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  resolveProviderModelSelection,
} from '@shared/constants/chat'
import {
  AirJellyAutoFallbackContextWindow,
  AirJellyAutoModelId,
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
  resolveAirJellyAutoContextWindow,
} from '@shared/constants/modelCatalog'
import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterRoutingConfig,
  SystemConfig,
} from '@shared/types'
import type { LanguageModelFactory } from '../model'
import { airJellyGatewayClient } from '../model/AirJellyGatewayClient'
import { modelAdapterRegistry } from '../model'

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

class AgentModelResolver {
  private readonly log = Log.tag('AgentModelResolver')

  async resolve(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>,
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): Promise<ResolvedAgentModelRuntime> {
    return await this.resolveSingleRuntime(
      chatConfig,
      systemConfig.providerRuntimeConfigs,
      systemConfig.openRouter
    )
  }

  private async resolveSingleRuntime(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    openRouterConfig: OpenRouterRoutingConfig
  ): Promise<ResolvedAgentModelRuntime> {
    const chatModelResolution = resolveProviderModelSelection(chatConfig.provider, chatConfig.model)

    if (
      this.isProviderAvailable(chatConfig.provider, chatConfig.apiKey, true, providerRuntimeConfigs)
    ) {
      return await this.createRuntime(
        chatConfig.provider,
        chatModelResolution.model,
        chatConfig.apiKey,
        chatConfig.baseURL,
        openRouterConfig,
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
      return await this.createRuntime(
        fallback.provider,
        fallbackModel,
        fallback.apiKey,
        fallback.baseURL,
        openRouterConfig,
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

    return await this.createRuntime(
      chatConfig.provider,
      chatModelResolution.model,
      chatConfig.apiKey,
      chatConfig.baseURL,
      openRouterConfig,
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
  ): AgentProviderRuntimeConfig | null {
    return (
      this.getNormalizedProviderRuntimeConfigs(providerRuntimeConfigs).find((config) =>
        this.isProviderAvailable(
          config.provider,
          config.apiKey,
          config.enabled,
          providerRuntimeConfigs
        )
      ) ?? null
    )
  }

  private getProviderRuntimeConfig(
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    providerId: ChatProviderId
  ): AgentProviderRuntimeConfig | null {
    return (
      this.getNormalizedProviderRuntimeConfigs(providerRuntimeConfigs).find(
        (config) => config.provider === providerId
      ) ?? null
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

    const preset = getChatProviderPreset(providerId)
    if (preset.apiKeyOptional) {
      return true
    }

    if (!apiKey.isBlank) {
      return true
    }

    const runtimeConfig = this.getProviderRuntimeConfig(providerRuntimeConfigs, providerId)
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
    openRouterConfig: OpenRouterRoutingConfig,
    resolutionSource: ResolvedAgentModelRuntime['resolutionSource'],
    resolutionTrace: ResolvedAgentModelRuntime['resolutionTrace'],
    fallbackReason?: string
  ): Promise<ResolvedAgentModelRuntime> {
    const resolvedModel = this.resolveRuntimeModel(providerId, model, openRouterConfig)
    const fallbackModel = !resolvedModel.model.isBlank
      ? resolvedModel.model
      : (getChatProviderPreset(providerId).modelSuggestions.first ?? '')
    const airJellyMetadata = await this.resolveAirJellyRuntimeMetadata(
      providerId,
      fallbackModel,
      baseURL
    )
    const runtimeModel = airJellyMetadata?.model ?? fallbackModel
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
      }),
      providerId,
      model: runtimeModel,
      contextWindow: airJellyMetadata?.contextWindow,
      modelRequestOptions: resolvedModel.requestOptions,
      resolutionSource,
      resolutionTrace: runtimeTrace,
      fallbackReason,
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
  ): Promise<AirJellyRuntimeMetadata | null> {
    if (providerId !== 'airjelly') {
      return null
    }

    try {
      const config = await airJellyGatewayClient.getAgentModelConfig(baseURL)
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

  private resolveAirJellyOpenRouterProviderPrefix(provider: string): string | null {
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
