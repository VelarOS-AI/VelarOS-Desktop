import { first, isBlank, optionalWhenLazy, toNullable, toOptional } from '@velaros/core'
import {
  getModelProviderManifest,
  getResolvedProviderModel,
  resolveModelContextWindow,
  resolveProviderModelSelection,
} from '@velaros/core/constants/chat'
import { OllamaProviderId, resolveOllamaContextWindow } from '@velaros/core/constants/localModelEnv'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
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
  ModelRequestPolicy,
  OpenRouterRoutingConfig,
  ReasoningLevel,
  RunProfileRuntimePolicy,
  RunProfileSelectionId,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'
import {
  findProviderRuntimeConfig,
  isProviderRuntimeConfigured,
} from '@velaros/core/utils/ProviderRuntimeAvailability'

import type { LanguageModelFactory } from './ModelAdapter'
import { modelAdapterRegistry } from './ModelAdapterRegistry'
import { resolveProviderScriptContextWindow } from './ProviderScriptContextWindow'
import {
  providerScriptRegistry,
  type ProviderScriptRuntimeMetadata,
} from './ProviderScriptRegistry'
import { createThinkingDepthProviderOptions } from './ThinkingDepthModelOptions'

interface ResolvedAgentModelRuntime {
  provider: LanguageModelFactory
  providerId: ChatProviderId
  model: string
  providerModel: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  runProfilePolicy?: RunProfileRuntimePolicy
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
    providerModel?: string
    status: 'selected' | 'skipped'
    reason?: string
  }>
  fallbackReason?: string
}

type ResolutionTraceEntry = ResolvedAgentModelRuntime['resolutionTrace'][number]

/**
 * 把聊天配置和系统配置解析成一个具体的可调用语言模型。
 *
 * 它需要处理几条互相交叉的路径：
 *  1. 当前聊天配置所选服务商和模型是否可用：密钥、地址是否就绪，
 *     模型是否仍在服务商的可选列表里；不可用时走模型选择回退。
 *  2. 本地 provider script：调用脚本拿到具体可用模型和上下文窗口，必要时回退到内置常量。
 *  3. OpenRouter 自动/免费模型：填充路由参数，透传给模型适配层。
 *  4. 若聊天配置不可用，直接报错；运行时不会静默切换到其它 provider。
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
      reasoningLevel?: LooseOptional<ReasoningLevel>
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
      reasoningLevel?: LooseOptional<ReasoningLevel>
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
    )
      return this.createRuntime(
        chatConfig.provider,
        chatModelResolution.model,
        this.resolveRuntimeApiKey(chatConfig.apiKey, chatRuntimeConfig),
        this.resolveRuntimeBaseURL(chatConfig.baseURL, chatRuntimeConfig),
        chatConfig.thinkingDepth,
        chatConfig.reasoningLevel,
        chatConfig.runProfile,
        openRouterConfig,
        toNullable(chatRuntimeConfig?.adapter),
        'chat-config',
        chatResolutionTrace,
        chatModelFallbackReason
      )

    throw this.createUnavailableProviderError()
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

  private getProviderRuntimeConfig(
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    providerId: ChatProviderId
  ): Nullable<AgentProviderRuntimeConfig> {
    return findProviderRuntimeConfig(providerRuntimeConfigs, providerId)
  }

  private resolveRuntimeApiKey(
    chatApiKey: string,
    runtimeConfig: Nullable<AgentProviderRuntimeConfig>
  ): string {
    return isBlank(chatApiKey) ? (runtimeConfig?.apiKey ?? '') : chatApiKey
  }

  private resolveRuntimeBaseURL(
    chatBaseURL: string,
    runtimeConfig: Nullable<AgentProviderRuntimeConfig>
  ): string {
    return isBlank(chatBaseURL) ? (runtimeConfig?.baseURL ?? '') : chatBaseURL
  }

  private isProviderAvailable(
    providerId: ChatProviderId,
    apiKey: string,
    enabled: boolean,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): boolean {
    const runtimeConfig = this.getProviderRuntimeConfig(providerRuntimeConfigs, providerId)
    if (!runtimeConfig) return false

    return isProviderRuntimeConfigured({
      runtimeConfig: {
        ...runtimeConfig,
        enabled,
      },
      providerRuntimeConfigs,
      apiKeyOverride: apiKey,
      env: process.env,
      supportsProvider: (provider) => modelAdapterRegistry.supportsProvider(provider),
    })
  }

  private createUnavailableProviderError(): AppError {
    return new AppError(
      'VALIDATION',
      '当前聊天 provider 不可用。请检查当前 provider 是否启用，并确认 API Key、Base URL 或自定义 adapter 配置有效。系统不会自动切换到其它 provider。'
    )
  }

  private async createRuntime(
    providerId: ChatProviderId,
    model: string,
    apiKey: string,
    baseURL: string,
    thinkingDepth: LooseOptional<ThinkingDepth>,
    reasoningLevel: LooseOptional<ReasoningLevel>,
    runProfile: LooseOptional<RunProfileSelectionId>,
    openRouterConfig: OpenRouterRoutingConfig,
    adapter: LooseOptional<AgentProviderAdapterConfig>,
    resolutionSource: ResolvedAgentModelRuntime['resolutionSource'],
    resolutionTrace: ResolvedAgentModelRuntime['resolutionTrace'],
    fallbackReason?: string
  ): Promise<ResolvedAgentModelRuntime> {
    const resolvedModel = this.resolveRuntimeModel(providerId, model, openRouterConfig)
    const fallbackModel = !isBlank(resolvedModel.model)
      ? resolvedModel.model
      : (first(getModelProviderManifest(providerId).modelSuggestions) ?? '')
    const providerScriptMetadata = await this.resolveProviderScriptRuntimeMetadata({
      providerId,
      model: fallbackModel,
      apiKey,
      baseURL,
      adapter,
      thinkingDepth,
      reasoningLevel,
    })
    const runtimeModel =
      providerScriptMetadata?.providerModel ?? providerScriptMetadata?.model ?? fallbackModel
    const externalModel = providerScriptMetadata?.model ?? fallbackModel
    const contextWindow =
      resolveProviderScriptContextWindow({
        providerId,
        runtimeModel,
        metadata: providerScriptMetadata,
      }) ?? this.resolveContextWindow(providerId)
    const runProfilePolicy = resolveRunProfilePolicyForRuntime({
      requested: runProfile ?? DefaultRunProfileSelectionId,
      contextWindow,
      model: runtimeModel,
    })
    const explicitThinkingDepth = toNullable(thinkingDepth)
    const effectiveThinkingDepth = explicitThinkingDepth || runProfilePolicy.defaults.thinkingDepth
    const modelRequestOptions = this.mergeModelRequestOptions(
      this.mergeModelRequestOptionLayers(
        resolvedModel.requestOptions,
        providerScriptMetadata?.modelRequestOptions
      ),
      createThinkingDepthProviderOptions(providerId, runtimeModel, effectiveThinkingDepth),
      runProfilePolicy.defaults.modelRequestPolicy
    )
    const metadataFallbackReason = providerScriptMetadata?.fallbackReason
    const runtimeTrace = resolutionTrace.map((entry) => {
      if (entry.status !== 'selected' || entry.provider !== providerId) return entry

      const traceReason = this.mergeFallbackReason(entry.reason, metadataFallbackReason)
      const selectedEntry: ResolutionTraceEntry = {
        ...entry,
        model: externalModel,
        providerModel: runtimeModel,
      }
      if (!isBlank(traceReason)) selectedEntry.reason = traceReason
      return selectedEntry
    })

    return {
      provider: modelAdapterRegistry.createLanguageModelFactory({
        provider: providerId,
        apiKey,
        baseURL,
        adapter,
        thinkingDepth: effectiveThinkingDepth,
        reasoningLevel: toNullable(reasoningLevel) ?? undefined,
        providerScriptRuntimeMetadata: providerScriptMetadata,
      }),
      providerId,
      model: externalModel,
      providerModel: runtimeModel,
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
      .filter((reason) => !isBlank(reason))
      .join('；')
  }

  private resolveContextWindow(providerId: ChatProviderId): number | undefined {
    if (providerId !== OllamaProviderId) return undefined

    return toOptional(resolveOllamaContextWindow())
  }

  private mergeModelRequestOptions(
    requestOptions: ModelRequestOptions | undefined,
    providerOptions: Nullable<Record<string, unknown>>,
    requestPolicy?: LooseOptional<ModelRequestPolicy>
  ): ModelRequestOptions | undefined {
    if (!providerOptions && !requestPolicy) return requestOptions

    const resolvedRequestPolicy = requestOptions?.requestPolicy ?? toOptional(requestPolicy)
    return {
      ...(requestOptions ?? {}),
      requestPolicy: resolvedRequestPolicy,
      providerOptions: providerOptions
        ? {
            ...(requestOptions?.providerOptions ?? {}),
            ...providerOptions,
          }
        : requestOptions?.providerOptions,
    }
  }

  private mergeModelRequestOptionLayers(
    primary: ModelRequestOptions | undefined,
    secondary: LooseOptional<ModelRequestOptions>
  ): ModelRequestOptions | undefined {
    if (!secondary) return primary
    if (!primary) return secondary

    return {
      ...primary,
      ...secondary,
      openRouter: secondary.openRouter ?? primary.openRouter,
      requestPolicy: secondary.requestPolicy ?? primary.requestPolicy,
      providerOptions: secondary.providerOptions
        ? {
            ...(primary.providerOptions ?? {}),
            ...secondary.providerOptions,
          }
        : primary.providerOptions,
    }
  }

  private resolveRuntimeModel(
    providerId: ChatProviderId,
    model: string,
    openRouterConfig: OpenRouterRoutingConfig
  ): { model: string; requestOptions?: ModelRequestOptions } {
    if (!isOpenRouterCompatibleProvider(providerId))
      return {
        model: getResolvedProviderModel(providerId, model),
      }

    const requestedModel = model.trim()
    if (
      requestedModel === OpenRouterFreeModelId ||
      (openRouterConfig.useFreeModelsForDebug &&
        (isBlank(requestedModel) || requestedModel === OpenRouterAutoModelId))
    )
      return {
        model: OpenRouterFreeModelId,
        requestOptions: {
          openRouter: {
            useFreeModelsForDebug: true,
          },
        },
      }

    if (isBlank(requestedModel) || requestedModel === OpenRouterAutoModelId)
      return {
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

  private async resolveProviderScriptRuntimeMetadata(input: {
    providerId: ChatProviderId
    model: string
    apiKey: string
    baseURL: string
    adapter: LooseOptional<AgentProviderAdapterConfig>
    thinkingDepth: LooseOptional<ThinkingDepth>
    reasoningLevel: LooseOptional<ReasoningLevel>
  }): Promise<Nullable<ProviderScriptRuntimeMetadata>> {
    if (getModelProviderManifest(input.providerId).adapterKind !== 'provider-script') return null

    try {
      return await providerScriptRegistry.resolveRuntimeMetadata(
        {
          provider: input.providerId,
          apiKey: input.apiKey,
          baseURL: input.baseURL,
          adapter: input.adapter,
          thinkingDepth: input.thinkingDepth,
          reasoningLevel: toNullable(input.reasoningLevel) ?? undefined,
        },
        input.model
      )
    } catch (error) {
      const providerLabel = getModelProviderManifest(input.providerId).label
      const fallbackReason = `${providerLabel} provider script metadata unavailable: ${AppError.getMessage(error)}`
      this.log.warn('provider script model context fallback', {
        provider: input.providerId,
        error: AppError.getMessage(error),
      })
      return {
        model: input.model,
        providerModel: input.model,
        contextWindow: resolveModelContextWindow(input.model),
        fallbackReason,
      }
    }
  }
}

export { AgentModelResolver }
export type { ResolvedAgentModelRuntime }
