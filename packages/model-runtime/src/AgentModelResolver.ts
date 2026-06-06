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
import {
  DefaultRunProfileSelectionId,
  resolveRunProfilePolicyForRuntime,
} from '@velaros/core/constants/runProfiles'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderAdapterConfig,
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterRoutingConfig,
  RunProfileRuntimePolicy,
  RunProfileSelectionId,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'

import { airJellyGatewayClient, type AirJellyAgentModelConfig } from './AirJellyGatewayClient'
import type { LanguageModelFactory } from './ModelAdapter'
import { modelAdapterRegistry } from './ModelAdapterRegistry'
import { createThinkingDepthProviderOptions } from './ThinkingDepthModelOptions'

interface ResolvedAgentModelRuntime {
  provider: LanguageModelFactory
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  runProfilePolicy?: RunProfileRuntimePolicy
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
  config: AirJellyAgentModelConfig
  model: string
  contextWindow: number
  fallbackReason?: string
}

type ResolutionTraceEntry = ResolvedAgentModelRuntime['resolutionTrace'][number]

/**
 * 把聊天配置和系统配置解析成一个具体的可调用语言模型。
 *
 * 它需要处理几条互相交叉的路径：
 *  1. 当前聊天配置所选服务商和模型是否可用：密钥、地址是否就绪，
 *     模型是否仍在服务商的可选列表里；不可用时走模型选择回退。
 *  2. AirJelly 网关：调用网关接口拿到具体可用模型和上下文窗口，必要时回退到内置常量。
 *  3. OpenRouter 自动/免费模型：填充路由参数，透传给模型适配层。
 *  4. 兜底：若聊天配置不可用，从服务商运行配置池中按顺序挑选第一个可用服务商。
 *
 * 解析过程会留下轨迹，标记每个候选服务商是选中还是跳过及原因，
 * 这条轨迹会随本轮消息一起发到界面用于调试面板。
 *
 * 注意：本解析器只做选择和元数据生成，真正的语言模型实例由模型适配器注册表创建。
 */
class AgentModelResolver {
  private readonly log = logRuntime.tag('AgentModelResolver')

  public async resolve(
    chatConfig: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'> & {
      thinkingDepth?: LooseOptional<ThinkingDepth>
      runProfile?: LooseOptional<RunProfileSelectionId>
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
      runProfile?: LooseOptional<RunProfileSelectionId>
    },
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    openRouterConfig: OpenRouterRoutingConfig
  ): Promise<ResolvedAgentModelRuntime> {
    const chatModelResolution = resolveProviderModelSelection(chatConfig.provider, chatConfig.model)
    const chatRuntimeConfig = this.getProviderRuntimeConfig(
      providerRuntimeConfigs,
      chatConfig.provider
    )
    const chatResolutionTrace = this.buildChatModelResolutionTrace(
      chatConfig.provider,
      chatConfig.model,
      chatModelResolution.model,
      chatModelResolution.didFallback
    )
    const chatModelFallbackReason = optionalWhenLazy(
      chatModelResolution.didFallback,
      () =>
        `当前聊天模型不可用，已按顺序回退到 ${chatConfig.provider} / ${chatModelResolution.model}`
    )

    const chatProviderEnabled = chatRuntimeConfig?.enabled ?? true

    if (
      this.isProviderAvailable(
        chatConfig.provider,
        chatConfig.apiKey,
        chatProviderEnabled,
        providerRuntimeConfigs
      )
    ) return this.createRuntime(
        chatConfig.provider,
        chatModelResolution.model,
        this.resolveRuntimeApiKey(chatConfig.apiKey, chatRuntimeConfig),
        this.resolveRuntimeBaseURL(chatConfig.baseURL, chatRuntimeConfig),
        chatConfig.thinkingDepth,
        chatConfig.runProfile,
        openRouterConfig,
        toNullable(chatRuntimeConfig?.adapter),
        'chat-config',
        chatResolutionTrace,
        chatModelFallbackReason
      )

    const fallback = this.getFirstAvailableProviderConfig(providerRuntimeConfigs)
    if (fallback) {
      const fallbackModel = getResolvedProviderModel(fallback.provider, fallback.defaultModel)
      const fallbackReason = '当前聊天 provider 不可用'
      return this.createRuntime(
        fallback.provider,
        fallbackModel,
        fallback.apiKey,
        fallback.baseURL,
        chatConfig.thinkingDepth,
        chatConfig.runProfile,
        openRouterConfig,
        toNullable(fallback.adapter),
        'provider-pool',
        this.buildProviderPoolFallbackTrace(
          chatConfig.provider,
          chatConfig.model,
          fallback.provider,
          fallbackModel,
          fallbackReason
        ),
        `${fallbackReason}，已从 provider-pool 回退到 ${fallback.provider} / ${fallbackModel}`
      )
    }

    throw new AppError(
      'VALIDATION',
      '当前聊天 provider 不可用，provider-pool 中没有可用 provider。请启用当前 provider，或在模型设置中启用至少一个可用 fallback provider。'
    )
  }

  private buildChatModelResolutionTrace(
    provider: ChatProviderId,
    requestedModel: string,
    selectedModel: string,
    didFallback: boolean
  ): ResolutionTraceEntry[] {
    if (!didFallback) return [this.buildSelectedTraceEntry(provider, selectedModel)]

    return [
      this.buildSkippedTraceEntry(provider, requestedModel, '当前聊天模型已不在可用列表中'),
      this.buildSelectedTraceEntry(provider, selectedModel),
    ]
  }

  private buildProviderPoolFallbackTrace(
    skippedProvider: ChatProviderId,
    skippedModel: string,
    selectedProvider: ChatProviderId,
    selectedModel: string,
    skippedReason: string
  ): ResolutionTraceEntry[] {
    return [
      this.buildSkippedTraceEntry(skippedProvider, skippedModel, skippedReason),
      this.buildSelectedTraceEntry(selectedProvider, selectedModel),
    ]
  }

  private buildSelectedTraceEntry(provider: ChatProviderId, model: string): ResolutionTraceEntry {
    return {
      provider,
      model,
      status: 'selected',
    }
  }

  private buildSkippedTraceEntry(
    provider: ChatProviderId,
    model: string,
    reason: string
  ): ResolutionTraceEntry {
    return {
      provider,
      model,
      status: 'skipped',
      reason,
    }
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

  private resolveRuntimeApiKey(
    chatApiKey: string,
    runtimeConfig: Nullable<AgentProviderRuntimeConfig>
  ): string {
    return chatApiKey.isBlank ? (runtimeConfig?.apiKey ?? '') : chatApiKey
  }

  private resolveRuntimeBaseURL(
    chatBaseURL: string,
    runtimeConfig: Nullable<AgentProviderRuntimeConfig>
  ): string {
    return chatBaseURL.isBlank ? (runtimeConfig?.baseURL ?? '') : chatBaseURL
  }

  private isProviderAvailable(
    providerId: ChatProviderId,
    apiKey: string,
    enabled: boolean,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): boolean {
    if (!enabled || !modelAdapterRegistry.supportsProvider(providerId)) return false

    const runtimeConfig = this.getProviderRuntimeConfig(providerRuntimeConfigs, providerId)
    if (getModelProviderManifest(providerId).adapterKind === 'custom-js') return !(runtimeConfig?.adapter?.source ?? '').isBlank

    const preset = getModelProviderManifest(providerId)
    if (preset.apiKeyOptional) return true

    if (!apiKey.isBlank) return true

    if (!!runtimeConfig?.apiKey && !runtimeConfig.apiKey.isBlank) return true

    const envName = getChatProviderApiKeyEnv(providerId)
    return !!envName && !String(process.env[envName] ?? '').isBlank
  }

  private async createRuntime(
    providerId: ChatProviderId,
    model: string,
    apiKey: string,
    baseURL: string,
    thinkingDepth: LooseOptional<ThinkingDepth>,
    runProfile: LooseOptional<RunProfileSelectionId>,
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
    const contextWindow = airJellyMetadata?.contextWindow ?? this.resolveContextWindow(providerId)
    const runProfilePolicy = resolveRunProfilePolicyForRuntime({
      requested: runProfile ?? DefaultRunProfileSelectionId,
      contextWindow,
      model: runtimeModel,
    })
    const explicitThinkingDepth = toNullable(thinkingDepth)
    const effectiveThinkingDepth = explicitThinkingDepth || runProfilePolicy.defaults.thinkingDepth
    const modelRequestOptions = this.mergeModelRequestOptions(
      resolvedModel.requestOptions,
      createThinkingDepthProviderOptions(providerId, runtimeModel, effectiveThinkingDepth)
    )
    const metadataFallbackReason = airJellyMetadata?.fallbackReason
    const runtimeTrace = resolutionTrace.map((entry) => {
      if (entry.status !== 'selected' || entry.provider !== providerId) return entry

      const traceReason = this.mergeFallbackReason(entry.reason, metadataFallbackReason)
      const selectedEntry: ResolutionTraceEntry = {
        ...entry,
        model: runtimeModel,
      }
      if (!traceReason.isBlank) selectedEntry.reason = traceReason
      return selectedEntry
    })

    return {
      provider: modelAdapterRegistry.createLanguageModelFactory({
        provider: providerId,
        apiKey,
        baseURL,
        adapter,
        thinkingDepth: effectiveThinkingDepth,
        airJellyAgentModelConfig: airJellyMetadata?.config,
      }),
      providerId,
      model: runtimeModel,
      contextWindow,
      modelRequestOptions,
      runProfilePolicy,
      resolutionSource,
      resolutionTrace: runtimeTrace,
      fallbackReason: toOptional(this.mergeFallbackReason(fallbackReason, metadataFallbackReason)),
    }
  }

  private mergeFallbackReason(
    primary: LooseOptional<string>,
    secondary: LooseOptional<string>
  ): string {
    return [primary, secondary]
      .map((reason) => reason?.trim() ?? '')
      .filter((reason) => !reason.isBlank)
      .join('；')
  }

  private resolveContextWindow(providerId: ChatProviderId): number | undefined {
    if (providerId !== OllamaProviderId) return undefined

    return toOptional(resolveOllamaContextWindow())
  }

  private mergeModelRequestOptions(
    requestOptions: ModelRequestOptions | undefined,
    providerOptions: Nullable<Record<string, unknown>>
  ): ModelRequestOptions | undefined {
    if (!providerOptions) return requestOptions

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
    if (!isOpenRouterCompatibleProvider(providerId)) return {
        model: getResolvedProviderModel(providerId, model),
      }

    const requestedModel = model.trim()
    if (
      requestedModel === OpenRouterFreeModelId ||
      (openRouterConfig.useFreeModelsForDebug &&
        (requestedModel.isBlank || requestedModel === OpenRouterAutoModelId))
    ) return {
        model: OpenRouterFreeModelId,
        requestOptions: {
          openRouter: {
            useFreeModelsForDebug: true,
          },
        },
      }

    if (requestedModel.isBlank || requestedModel === OpenRouterAutoModelId) return {
        model: OpenRouterAutoModelId,
        requestOptions: {
          openRouter: {
            allowedModels: [],
          },
        },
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
    if (providerId !== 'airjelly') return null

    try {
      const config = await airJellyGatewayClient.getAgentModelConfig(baseURL, model)
      const providerPrefix = this.resolveAirJellyOpenRouterProviderPrefix(config.provider)
      const contextModel = this.resolveAirJellyContextModel(config.provider, config.model)

      return {
        config,
        model: contextModel,
        contextWindow:
          this.resolveAirJellyConfigContextWindow(config) ??
          resolveAirJellyAutoContextWindow(contextModel, providerPrefix),
      }
    } catch (error) {
      const fallbackReason =
        `AirJelly Gateway metadata unavailable: ${AppError.getMessage(error)}`
      this.log.warn('airjelly agent model context fallback', {
        error: AppError.getMessage(error),
      })
      return {
        config: {
          provider: 'airjelly',
          model,
          contextWindow:
            model === AirJellyAutoModelId
              ? AirJellyAutoFallbackContextWindow
              : resolveAirJellyAutoContextWindow(model),
        },
        model,
        contextWindow:
          model === AirJellyAutoModelId
            ? AirJellyAutoFallbackContextWindow
            : resolveAirJellyAutoContextWindow(model),
        fallbackReason,
      }
    }
  }

  private resolveAirJellyConfigContextWindow(config: AirJellyAgentModelConfig): number | undefined {
    if (
      !Number.isFinite(config.contextWindow) ||
      !config.contextWindow ||
      config.contextWindow <= 0
    ) {
      return undefined
    }

    return Math.floor(config.contextWindow)
  }

  private resolveAirJellyContextModel(provider: string, model: string): string {
    const normalizedModel = model.trim()
    if (normalizedModel.isBlank) return AirJellyAutoModelId

    if (normalizedModel.includes('/')) return normalizedModel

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
