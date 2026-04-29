import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  resolveProviderModelSelection,
} from '@shared/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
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
import { modelAdapterRegistry } from '../model'

interface ResolvedAgentModelRuntime {
  provider: LanguageModelFactory
  providerId: ChatProviderId
  model: string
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

class AgentModelResolver {
  resolve(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>,
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): ResolvedAgentModelRuntime {
    return this.resolveSingleRuntime(
      chatConfig,
      systemConfig.providerRuntimeConfigs,
      systemConfig.openRouter
    )
  }

  private resolveSingleRuntime(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    openRouterConfig: OpenRouterRoutingConfig
  ): ResolvedAgentModelRuntime {
    const chatModelResolution = resolveProviderModelSelection(chatConfig.provider, chatConfig.model)

    if (
      this.isProviderAvailable(chatConfig.provider, chatConfig.apiKey, true, providerRuntimeConfigs)
    ) {
      return this.createRuntime(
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
      return this.createRuntime(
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

    return this.createRuntime(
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

  private createRuntime(
    providerId: ChatProviderId,
    model: string,
    apiKey: string,
    baseURL: string,
    openRouterConfig: OpenRouterRoutingConfig,
    resolutionSource: ResolvedAgentModelRuntime['resolutionSource'],
    resolutionTrace: ResolvedAgentModelRuntime['resolutionTrace'],
    fallbackReason?: string
  ): ResolvedAgentModelRuntime {
    const resolvedModel = this.resolveRuntimeModel(providerId, model, openRouterConfig)
    const runtimeTrace = resolutionTrace.map((entry) =>
      entry.status === 'selected' && entry.provider === providerId
        ? {
            ...entry,
            model: resolvedModel.model,
          }
        : entry
    )

    return {
      provider: modelAdapterRegistry.createLanguageModelFactory({
        provider: providerId,
        apiKey,
        baseURL,
      }),
      providerId,
      model: !resolvedModel.model.isBlank
        ? resolvedModel.model
        : (getChatProviderPreset(providerId).modelSuggestions.first ?? ''),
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
}

export { AgentModelResolver }
export type { ResolvedAgentModelRuntime }
