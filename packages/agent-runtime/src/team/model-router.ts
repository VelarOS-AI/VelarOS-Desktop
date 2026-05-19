import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
} from '@velaros/core/constants/modelCatalog'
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

/**
 * Team 模型路由器。
 *
 * 每个 worker 可以按思考深度、worker 类型和路由类别选择不同 provider/model。
 * 这里会综合用户配置、provider 健康状态、OpenRouter 限制和模型评分，输出 runtimeOverride。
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
    if (!isOpenRouterCompatibleProvider(chatConfig.provider)) {
      return this.resolveSharedChatModelRoute(workerType, category, chatConfig, systemConfig)
    }

    const workerConfig = this.createOpenRouterWorkerConfig(
      systemConfig.teamModelMatrix[systemConfig.thinkingDepth][workerType]
    )
    // 先按思考深度和 worker 配置得到 provider 优先级。
    const orderedProviders = this.buildOrderedProviders(
      workerConfig,
      category,
      chatConfig.provider,
      systemConfig.thinkingDepth
    )
    // 再把聊天配置和 providerRuntimeConfigs 合并成候选 runtime。
    const candidates = this.buildCandidates(
      chatConfig,
      systemConfig.providerRuntimeConfigs,
      orderedProviders
    )
    // 候选 provider/model 统一打分。
    const evaluated = candidates.map((candidate, index) =>
      this.evaluateCandidate({
        workerConfig,
        category,
        strategy: systemConfig.thinkingDepth,
        chatConfig,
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
      primaryProvider: orderedProviders[0] ?? chatConfig.provider,
    })

    return {
      runtimeOverride: {
        provider: selected.runtimeConfig.provider,
        model: selected.model,
        modelRequestOptions: selected.modelRequestOptions,
        thinkingDepth: systemConfig.thinkingDepth,
        apiKey: selected.runtimeConfig.apiKey,
        baseURL: selected.runtimeConfig.baseURL,
        adapter: (toNullable(selected.runtimeConfig.adapter)),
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

  /** 非 OpenRouter Team 模式固定复用当前聊天模型，所有 worker 只共享一个模型。 */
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
    const requestedModel = chatConfig.model.trim().isBlank
      ? runtimeConfig.defaultModel
      : chatConfig.model
    const model = getResolvedProviderModel(chatConfig.provider, requestedModel)
    const now = Date.now()

    return {
      runtimeOverride: {
        provider: chatConfig.provider,
        model,
        thinkingDepth: systemConfig.thinkingDepth,
        apiKey: runtimeConfig.apiKey,
        baseURL: runtimeConfig.baseURL,
        adapter: (toNullable(runtimeConfig.adapter)),
      },
      trace: {
        category,
        provider: chatConfig.provider,
        model,
        reason: `${systemConfig.thinkingDepth} thinking depth uses shared chat model for ${workerType}/${category}; provider-level Team configuration is only enabled for OpenRouter.`,
        timestamp: now,
      },
    }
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
    ) {
      return null
    }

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
      {
        provider: chatConfig.provider,
        enabled: true,
        apiKey: chatConfig.apiKey,
        baseURL: chatConfig.baseURL,
        defaultModel: chatConfig.model,
      },
      ...providerRuntimeConfigs,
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
      enabled: true,
      apiKey: chatConfig.apiKey.trim().isBlank
        ? (runtimeConfig?.apiKey ?? defaultConfig.apiKey)
        : chatConfig.apiKey,
      baseURL: chatConfig.baseURL.trim().isBlank
        ? (runtimeConfig?.baseURL ?? defaultConfig.baseURL)
        : chatConfig.baseURL,
      defaultModel: chatConfig.model.trim().isBlank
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
    const explicitModelBonus = args.workerConfig.model.trim().isBlank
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

  /** 构建 provider 优先级列表。 */
  private buildOrderedProviders(
    workerConfig: TeamWorkerModelConfig,
    category: TeamModelRouteCategory,
    chatProvider: ChatProviderId,
    strategy: SystemConfig['thinkingDepth']
  ): ChatProviderId[] {
    const others = ChatProviderPresets.map((preset) => preset.id).filter(
      (provider): provider is ChatProviderId => provider !== chatProvider
    )

    if (isOpenRouterCompatibleProvider(chatProvider)) {
      return [chatProvider]
    }

    if (workerConfig.provider === 'chat-config') {
      // 跟随聊天配置时，当前 chat provider 排第一。
      return [chatProvider, ...others]
    }

    if (workerConfig.provider !== 'auto') {
      // 固定 provider 时，固定项排第一，其余作为兜底。
      return [
        workerConfig.provider,
        ...[chatProvider, ...others].filter((provider) => provider !== workerConfig.provider),
      ]
    }

    if (
      strategy === 'deep' &&
      (category === 'planner' ||
        category === 'scout' ||
        category === 'browser' ||
        category === 'verifier' ||
        category === 'synthesizer')
    ) {
      // deep 策略倾向让规划/侦察/验证/汇总使用非主聊天 provider 分摊能力。
      return [...others, chatProvider]
    }

    if (strategy === 'fast') {
      // fast 策略优先复用 chat provider，减少路由开销和配置要求。
      return [chatProvider, ...others]
    }

    return [chatProvider, ...others]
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
      if (primaryHealthy) {
        return primaryHealthy
      }

      if (!args.healthy.isEmpty) {
        return this.pickHighestScoredCandidate(args.healthy)
      }

      const primaryAvailable = args.available.find(
        (candidate) => candidate.runtimeConfig.provider === args.primaryProvider
      )
      if (primaryAvailable) {
        return primaryAvailable
      }

      if (!args.available.isEmpty) {
        return this.pickHighestScoredCandidate(args.available)
      }

      return this.pickHighestScoredCandidate(args.fallback)
    }

    if (!args.healthy.isEmpty) {
      return this.pickHighestScoredCandidate(args.healthy)
    }

    if (!args.available.isEmpty) {
      return this.pickHighestScoredCandidate(args.available)
    }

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
    if (!candidate.enabled) {
      return false
    }

    const preset = getModelProviderManifest(candidate.provider)
    if (preset.apiKeyOptional) {
      return true
    }

    if (!candidate.apiKey.isBlank) {
      return true
    }

    const envName = getChatProviderApiKeyEnv(candidate.provider)
    return !!envName && !String(process.env[envName] ?? '').isBlank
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
    if (args.providerCount <= 1) {
      return 0
    }

    const normalizedOrder = 1 - args.orderIndex / Math.max(args.providerCount - 1, 1)

    if (args.workerConfig.provider !== 'auto') {
      return normalizedOrder * 0.08
    }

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
    const cooldownState = isHealthy ? 'provider healthy' : 'provider fallback after cooldown'
    const targetLabel =
      workerConfig.provider === 'auto'
        ? 'auto'
        : workerConfig.provider === 'chat-config'
          ? 'chat-config'
          : `pinned:${workerConfig.provider}`
    const modelLabel = workerConfig.model.isBlank
      ? selection.reason
      : `custom model ${workerConfig.model}`
    const allowedModelLabel =
      selection.allowedModels && !selection.allowedModels.isEmpty
      ? `, allowed models: ${selection.allowedModels.slice(0, 5).join(', ')}${selection.allowedModels.length > 5 ? ', ...' : ''}`
      : ''
    return `${strategy} thinking depth ranked ${workerType}/${category} via ${targetLabel} and selected ${selection.runtimeConfig.provider} / ${selection.model} (route score ${selection.score.toFixed(2)}, model score ${selection.modelScore.toFixed(2)}, ${modelLabel}, ${cooldownState}${allowedModelLabel}).`
  }
}

export { TeamRouter }
export { TeamRouter as TeamModelRouter }
