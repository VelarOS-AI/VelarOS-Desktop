import { isBlank, isEmpty,toNullable } from '@velaros/core'
import {
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
} from '@velaros/core/constants/modelCatalog'
import { AppError } from '@velaros/core/error'
import type {
  AgentProviderAdapterConfig,
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterRoutingConfig,
  SystemConfig,
  TeamModelRouteCategory,
  TeamModelSelectionTrace,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@velaros/core/types'
import { isProviderRuntimeConfigured } from '@velaros/core/utils/ProviderRuntimeAvailability'
import { modelAdapterRegistry } from '@velaros/model-runtime'

import { TeamModelSelection } from './model-selection'

export interface SubAgentRuntimeOverride {
  provider: ChatProviderId
  model: string
  modelRequestOptions?: ModelRequestOptions
  thinkingDepth?: SystemConfig['thinkingDepth']
  apiKey: string
  baseURL: string
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}

export interface TeamModelRouteResult {
  /** 子 Agent runtimeOverride，直接传给 AgentQueryLoop。 */
  runtimeOverride: SubAgentRuntimeOverride
  /** 模型选择 trace，供 UI/debug 和节点结果展示。 */
  trace: TeamModelSelectionTrace
}

interface ProviderHealthState {
  /** provider 冷却结束时间。 */
  cooldownUntil: number
  /** 最近失败原因。 */
  lastError: Nullable<string>
}

interface EvaluatedRouteCandidate {
  /** provider runtime 配置。 */
  runtimeConfig: AgentProviderRuntimeConfig
  /** 选中的模型 id。 */
  model: string
  /** 模型请求选项，例如 OpenRouter routing。 */
  modelRequestOptions?: ModelRequestOptions
  /** OpenRouter allowed_models 限制。 */
  allowedModels?: string[]
  /** 模型本身的匹配分。 */
  modelScore: number
  /** provider 偏好 + 模型分后的最终分。 */
  score: number
  /** provider 排序位置，用于同分稳定排序。 */
  orderIndex: number
  /** 模型选择原因。 */
  reason: string
}

interface EffectiveChatRouteConfig {
  chatConfig: ChatConfig
}

/**
 * 子 Agent 模型路由器。
 *
 * 非 OpenRouter provider 固定复用当前聊天模型。
 * OpenRouter provider 只在同一个 OpenRouter runtime 内收窄 allowed_models/providerPreferences，
 * 不做跨 provider 子 Agent 路由。
 */
class TeamRouter {
  /** provider 健康状态，失败后短时间冷却。 */
  private readonly providerHealth = new Map<ChatProviderId, ProviderHealthState>()
  /** provider 失败后的冷却时间。 */
  private readonly cooldownMs = 60_000
  /** 模型选择评分辅助。 */
  private readonly modelSelectionHelper = new TeamModelSelection()

  /** 为某个 worker 解析模型 runtime。 */
  public resolve(
    workerType: TeamWorkerType,
    category: TeamModelRouteCategory,
    chatConfig: ChatConfig,
    systemConfig: Pick<
      SystemConfig,
      'providerRuntimeConfigs' | 'thinkingDepth' | 'teamModelMatrix' | 'openRouter'
    >
  ): TeamModelRouteResult {
    const effectiveRoute = this.resolveEffectiveChatRouteConfig(
      chatConfig,
      systemConfig.providerRuntimeConfigs
    )
    const effectiveChatConfig = effectiveRoute.chatConfig

    if (!isOpenRouterCompatibleProvider(effectiveChatConfig.provider))
      return this.resolveSharedChatModelRoute(
        workerType,
        category,
        effectiveChatConfig,
        systemConfig
      )

    const workerConfig = this.createOpenRouterWorkerConfig(
      systemConfig.teamModelMatrix[systemConfig.thinkingDepth][workerType]
    )
    const orderedProviders = this.buildOpenRouterProviders(effectiveChatConfig.provider)
    // 再把聊天配置和 providerRuntimeConfigs 合并成候选 runtime。
    const candidates = this.buildCandidates(
      effectiveChatConfig,
      systemConfig.providerRuntimeConfigs,
      orderedProviders
    )
    // 候选 provider/model 统一打分。
    const evaluated = candidates.map((candidate, index) =>
      this.evaluateCandidate({
        workerConfig,
        category,
        strategy: systemConfig.thinkingDepth,
        chatConfig: effectiveChatConfig,
        runtimeConfig: candidate,
        orderIndex: index,
        orderedProviders,
        openRouterConfig: systemConfig.openRouter,
      })
    )
    const now = Date.now()
    // 未启用/缺 key 的 provider 不进入 available。
    const available = evaluated.filter((candidate) =>
      this.isProviderConfigured(candidate.runtimeConfig)
    )
    const healthy = available.filter(
      (candidate) => this.getCooldownUntil(candidate.runtimeConfig.provider) <= now
    )
    // healthy 优先，其次 available，最后 fallback 到全部候选以便报错更明确。
    const selected = this.selectCandidate({
      workerConfig,
      healthy,
      available,
      fallback: evaluated,
      primaryProvider: orderedProviders[0] ?? effectiveChatConfig.provider,
    })

    return {
      runtimeOverride: {
        provider: selected.runtimeConfig.provider,
        model: selected.model,
        modelRequestOptions: selected.modelRequestOptions,
        thinkingDepth: systemConfig.thinkingDepth,
        apiKey: selected.runtimeConfig.apiKey,
        baseURL: selected.runtimeConfig.baseURL,
        adapter: toNullable(selected.runtimeConfig.adapter),
      },
      trace: {
        category,
        provider: selected.runtimeConfig.provider,
        model: selected.model,
        allowedModels: selected.allowedModels,
        reason: this.describeSelection(
          workerType,
          category,
          systemConfig.thinkingDepth,
          workerConfig,
          selected
        ),
        timestamp: now,
      },
    }
  }

  /** 非 OpenRouter 子 Agent 路由固定复用当前聊天模型，所有 worker 只共享一个模型。 */
  private resolveSharedChatModelRoute(
    workerType: TeamWorkerType,
    category: TeamModelRouteCategory,
    chatConfig: ChatConfig,
    systemConfig: Pick<
      SystemConfig,
      'providerRuntimeConfigs' | 'thinkingDepth' | 'teamModelMatrix' | 'openRouter'
    >
  ): TeamModelRouteResult {
    const runtimeConfig = this.buildChatRuntimeConfig(
      chatConfig,
      systemConfig.providerRuntimeConfigs
    )
    const requestedModel = isBlank(chatConfig.model.trim())
      ? runtimeConfig.defaultModel
      : chatConfig.model
    const model =
      chatConfig.provider === 'velar'
        ? this.resolveVelarManagedModel(category)
        : getResolvedProviderModel(chatConfig.provider, requestedModel)
    const now = Date.now()

    return {
      runtimeOverride: {
        provider: chatConfig.provider,
        model,
        thinkingDepth: systemConfig.thinkingDepth,
        apiKey: runtimeConfig.apiKey,
        baseURL: runtimeConfig.baseURL,
        adapter: toNullable(runtimeConfig.adapter),
      },
      trace: {
        category,
        provider: chatConfig.provider,
        model,
        reason: `${systemConfig.thinkingDepth} run strategy uses shared chat model for ${workerType}/${category}; provider-level Team configuration is only enabled for OpenRouter.`,
        timestamp: now,
      },
    }
  }

  private resolveVelarManagedModel(category: TeamModelRouteCategory): string {
    if (category === 'browser') return 'velar/browser'
    if (category === 'writer') return 'velar/chat'
    if (category === 'classifier') return 'velar/fast'
    if (category === 'planner' || category === 'scout') return 'velar/background'
    if (category === 'verifier') return 'velar/coding'
    return 'velar/coding'
  }

  /** OpenRouter 团队配置只允许收窄 allowed_models，不再跨 provider 路由。 */
  private createOpenRouterWorkerConfig(workerConfig: TeamWorkerModelConfig): TeamWorkerModelConfig {
    return {
      ...workerConfig,
      provider: 'chat-config',
      model: '',
    }
  }

  /** provider 调用成功后清除冷却。 */
  public markSuccess(provider: ChatProviderId): void {
    this.providerHealth.delete(provider)
  }

  /** provider 调用失败后进入冷却。 */
  public markFailure(provider: ChatProviderId, reason: string): void {
    this.providerHealth.set(provider, {
      cooldownUntil: Date.now() + this.cooldownMs,
      lastError: reason,
    })
  }

  /** OpenRouter allowed_models 失败后可放宽 allowed_models 再试一次。 */
  public createRelaxedOpenRouterRoute(
    route: TeamModelRouteResult,
    reason: string
  ): Nullable<TeamModelRouteResult> {
    const allowedModels = route.runtimeOverride.modelRequestOptions?.openRouter?.allowedModels ?? []
    if (
      !isOpenRouterCompatibleProvider(route.runtimeOverride.provider) ||
      route.runtimeOverride.model !== OpenRouterAutoModelId ||
      !allowedModels.length
    )
      return null

    return {
      runtimeOverride: {
        ...route.runtimeOverride,
        modelRequestOptions: {
          ...route.runtimeOverride.modelRequestOptions,
          openRouter: {
            ...route.runtimeOverride.modelRequestOptions?.openRouter,
            allowedModels: [],
          },
        },
      },
      trace: {
        ...route.trace,
        allowedModels: [],
        reason: `${route.trace.reason} Relaxed OpenRouter allowed_models after failure: ${reason.slice(0, 120)}`,
        timestamp: Date.now(),
      },
    }
  }

  /** 合并 chatConfig 和系统 provider runtime 配置，并按 orderedProviders 输出候选。 */
  private buildCandidates(
    chatConfig: ChatConfig,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    orderedProviders: ChatProviderId[]
  ): AgentProviderRuntimeConfig[] {
    const byProvider = new Map<ChatProviderId, AgentProviderRuntimeConfig>()
    const allCandidates = [
      ...providerRuntimeConfigs,
      {
        provider: chatConfig.provider,
        enabled: true,
        apiKey: chatConfig.apiKey,
        baseURL: chatConfig.baseURL,
        defaultModel: chatConfig.model,
      },
    ]

    for (const candidate of allCandidates) {
      byProvider.set(candidate.provider, {
        ...getDefaultProviderRuntimeConfig(candidate.provider),
        ...candidate,
      })
    }

    return orderedProviders.map(
      (provider) => byProvider.get(provider) ?? getDefaultProviderRuntimeConfig(provider)
    )
  }

  /**
   * 子 Agent route 需要先和主 Agent 一样验证当前聊天 provider。
   * 当前 provider 不可用时直接报错，不允许子 Agent 静默切换到其它 provider。
   */
  private resolveEffectiveChatRouteConfig(
    chatConfig: ChatConfig,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): EffectiveChatRouteConfig {
    const chatRuntimeConfig = this.buildChatRuntimeConfig(chatConfig, providerRuntimeConfigs)
    if (this.isProviderConfigured(chatRuntimeConfig))
      return {
        chatConfig: this.createChatConfigFromRuntime(chatConfig, chatRuntimeConfig),
      }

    throw this.createUnavailableProviderError()
  }

  private createChatConfigFromRuntime(
    chatConfig: ChatConfig,
    runtimeConfig: AgentProviderRuntimeConfig
  ): ChatConfig {
    const requestedModel = chatConfig.provider === runtimeConfig.provider ? chatConfig.model : ''
    return {
      ...chatConfig,
      provider: runtimeConfig.provider,
      model: isBlank(requestedModel.trim())
        ? getResolvedProviderModel(runtimeConfig.provider, runtimeConfig.defaultModel)
        : requestedModel,
      apiKey: runtimeConfig.apiKey,
      baseURL: runtimeConfig.baseURL,
    }
  }

  /** 合并当前聊天配置与 provider runtime 缓存，优先保留用户正在使用的聊天模型。 */
  private buildChatRuntimeConfig(
    chatConfig: ChatConfig,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  ): AgentProviderRuntimeConfig {
    const defaultConfig = getDefaultProviderRuntimeConfig(chatConfig.provider)
    const runtimeConfig = providerRuntimeConfigs.find(
      (config) => config.provider === chatConfig.provider
    )

    return {
      ...defaultConfig,
      ...runtimeConfig,
      provider: chatConfig.provider,
      enabled: runtimeConfig?.enabled ?? defaultConfig.enabled,
      apiKey: isBlank(chatConfig.apiKey.trim())
        ? (runtimeConfig?.apiKey ?? defaultConfig.apiKey)
        : chatConfig.apiKey,
      baseURL: isBlank(chatConfig.baseURL.trim())
        ? (runtimeConfig?.baseURL ?? defaultConfig.baseURL)
        : chatConfig.baseURL,
      defaultModel: isBlank(chatConfig.model.trim())
        ? (runtimeConfig?.defaultModel ?? defaultConfig.defaultModel)
        : chatConfig.model,
    }
  }

  /** 评估单个 provider 候选。 */
  private evaluateCandidate(args: {
    workerConfig: TeamWorkerModelConfig
    category: TeamModelRouteCategory
    strategy: SystemConfig['thinkingDepth']
    chatConfig: ChatConfig
    runtimeConfig: AgentProviderRuntimeConfig
    orderIndex: number
    orderedProviders: ChatProviderId[]
    openRouterConfig: OpenRouterRoutingConfig
  }): EvaluatedRouteCandidate {
    // pickModel 负责 provider 内模型选择，router 再叠加 provider 偏好。
    const modelSelection = this.modelSelectionHelper.pickModel(
      args.workerConfig,
      args.category,
      args.strategy,
      args.runtimeConfig.provider,
      args.chatConfig,
      args.runtimeConfig,
      args.openRouterConfig
    )
    const providerBonus = this.getProviderPreferenceBonus({
      workerConfig: args.workerConfig,
      strategy: args.strategy,
      category: args.category,
      chatProvider: args.chatConfig.provider,
      provider: args.runtimeConfig.provider,
      orderIndex: args.orderIndex,
      providerCount: args.orderedProviders.length,
    })
    // 如果 worker 显式指定 model，命中时加分，没命中时轻微扣分。
    const explicitModelBonus = isBlank(args.workerConfig.model.trim())
      ? 0
      : modelSelection.mode === 'explicit'
        ? 0.18
        : -0.08

    return {
      runtimeConfig: args.runtimeConfig,
      model: modelSelection.model,
      modelRequestOptions: modelSelection.modelRequestOptions,
      allowedModels: modelSelection.allowedModels,
      modelScore: modelSelection.score,
      score: modelSelection.score + providerBonus + explicitModelBonus,
      orderIndex: args.orderIndex,
      reason: modelSelection.reason,
    }
  }

  /** OpenRouter 团队路由只在当前聊天 provider 内收窄模型池。 */
  private buildOpenRouterProviders(chatProvider: ChatProviderId): ChatProviderId[] {
    return [chatProvider]
  }

  /** 从候选列表里选择最终 provider/model。 */
  private selectCandidate(args: {
    workerConfig: TeamWorkerModelConfig
    healthy: EvaluatedRouteCandidate[]
    available: EvaluatedRouteCandidate[]
    fallback: EvaluatedRouteCandidate[]
    primaryProvider: ChatProviderId
  }): EvaluatedRouteCandidate {
    if (args.workerConfig.provider !== 'auto') {
      const primaryHealthy = args.healthy.find(
        (candidate) => candidate.runtimeConfig.provider === args.primaryProvider
      )
      if (primaryHealthy) return primaryHealthy

      if (!isEmpty(args.healthy)) return this.pickHighestScoredCandidate(args.healthy)

      const primaryAvailable = args.available.find(
        (candidate) => candidate.runtimeConfig.provider === args.primaryProvider
      )
      if (primaryAvailable) return primaryAvailable

      if (!isEmpty(args.available)) return this.pickHighestScoredCandidate(args.available)

      return this.pickHighestScoredCandidate(args.fallback)
    }

    if (!isEmpty(args.healthy)) return this.pickHighestScoredCandidate(args.healthy)

    if (!isEmpty(args.available)) return this.pickHighestScoredCandidate(args.available)

    return this.pickHighestScoredCandidate(args.fallback)
  }

  /** 按最终分选择，分数相同则保持 provider 顺序稳定。 */
  private pickHighestScoredCandidate(
    candidates: EvaluatedRouteCandidate[]
  ): EvaluatedRouteCandidate {
    let selected = candidates[0]

    candidates.slice(1).forEach((candidate) => {
      if (candidate.score > selected.score + 0.0001) {
        selected = candidate
        return
      }

      if (
        Math.abs(candidate.score - selected.score) <= 0.0001 &&
        candidate.orderIndex < selected.orderIndex
      ) {
        selected = candidate
      }
    })

    return selected
  }

  /** 判断 provider 是否启用且有可用 API key。 */
  private isProviderConfigured(candidate: AgentProviderRuntimeConfig): boolean {
    return isProviderRuntimeConfigured({
      runtimeConfig: candidate,
      env: process.env,
      supportsProvider: (provider) => modelAdapterRegistry.supportsProvider(provider),
    })
  }

  /** 读取 provider 冷却结束时间。 */
  private getCooldownUntil(provider: ChatProviderId): number {
    return this.providerHealth.get(provider)?.cooldownUntil ?? 0
  }

  /** provider 排序偏好加分。 */
  private getProviderPreferenceBonus(args: {
    workerConfig: TeamWorkerModelConfig
    strategy: SystemConfig['thinkingDepth']
    category: TeamModelRouteCategory
    chatProvider: ChatProviderId
    provider: ChatProviderId
    orderIndex: number
    providerCount: number
  }): number {
    if (args.providerCount <= 1) return 0

    const normalizedOrder = 1 - args.orderIndex / Math.max(args.providerCount - 1, 1)

    if (args.workerConfig.provider !== 'auto') return normalizedOrder * 0.08

    const baseBonus = args.strategy === 'fast' ? 0.12 : args.strategy === 'balanced' ? 0.08 : 0.05
    let bonus = normalizedOrder * baseBonus

    if (args.strategy === 'fast' && args.provider === args.chatProvider) {
      bonus += 0.04
    }

    if (
      args.strategy === 'deep' &&
      args.provider !== args.chatProvider &&
      (args.category === 'planner' ||
        args.category === 'scout' ||
        args.category === 'verifier' ||
        args.category === 'synthesizer')
    ) {
      bonus += 0.04
    }

    return bonus
  }

  /** 生成人类可读的模型选择原因。 */
  private describeSelection(
    workerType: TeamWorkerType,
    category: TeamModelRouteCategory,
    strategy: SystemConfig['thinkingDepth'],
    workerConfig: TeamWorkerModelConfig,
    selection: EvaluatedRouteCandidate
  ): string {
    const isHealthy = this.getCooldownUntil(selection.runtimeConfig.provider) <= Date.now()
    const cooldownState = isHealthy ? 'provider healthy' : 'provider cooling down'
    const targetLabel =
      workerConfig.provider === 'auto'
        ? 'auto'
        : workerConfig.provider === 'chat-config'
          ? 'chat-config'
          : `pinned:${workerConfig.provider}`
    const modelLabel = isBlank(workerConfig.model)
      ? selection.reason
      : `custom model ${workerConfig.model}`
    const allowedModelLabel =
      selection.allowedModels && !isEmpty(selection.allowedModels)
        ? `, allowed models: ${selection.allowedModels.slice(0, 5).join(', ')}${selection.allowedModels.length > 5 ? ', ...' : ''}`
        : ''
    return `${strategy} run strategy uses OpenRouter shared provider for ${workerType}/${category}; Team routing only narrows allowed_models/providerPreferences and does not switch providers (target ${targetLabel}, selected ${selection.runtimeConfig.provider} / ${selection.model}, route score ${selection.score.toFixed(2)}, model score ${selection.modelScore.toFixed(2)}, ${modelLabel}, ${cooldownState}${allowedModelLabel}).`
  }

  private createUnavailableProviderError(): AppError {
    return new AppError(
      'VALIDATION',
      '当前聊天 provider 不可用。请检查当前 provider 是否启用，并确认 API Key、Base URL 或自定义 adapter 配置有效。系统不会自动切换到其它 provider。'
    )
  }
}

export { TeamRouter }
export { TeamRouter as TeamModelRouter }
