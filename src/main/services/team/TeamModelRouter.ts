import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '@shared/constants/modelCatalog'
import { scoreTeamModelCandidate } from '@shared/constants/teamModelScores'
import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterProviderRoutingPreferences,
  OpenRouterRoutingConfig,
  SystemConfig,
  TeamModelRouteCategory,
  TeamModelSelectionTrace,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@shared/types'
import type { SubAgentRuntimeOverride } from '../../tools/ToolTypes'

interface TeamModelRouteResult {
  runtimeOverride: SubAgentRuntimeOverride
  trace: TeamModelSelectionTrace
}

interface ProviderHealthState {
  cooldownUntil: number
  lastError: string | null
}

interface RankedModelSelection {
  model: string
  modelRequestOptions?: ModelRequestOptions
  allowedModels?: string[]
  score: number
  mode: 'explicit' | 'auto' | 'fallback' | 'openrouter-auto' | 'openrouter-free'
  reason: string
}

interface EvaluatedRouteCandidate {
  runtimeConfig: AgentProviderRuntimeConfig
  model: string
  modelRequestOptions?: ModelRequestOptions
  allowedModels?: string[]
  modelScore: number
  score: number
  orderIndex: number
  reason: string
}

class TeamModelRouter {
  private readonly providerHealth = new Map<ChatProviderId, ProviderHealthState>()
  private readonly cooldownMs = 60_000

  resolve(
    workerType: TeamWorkerType,
    category: TeamModelRouteCategory,
    chatConfig: ChatConfig,
    systemConfig: Pick<
      SystemConfig,
      'providerRuntimeConfigs' | 'teamStrategy' | 'teamModelMatrix' | 'openRouter'
    >
  ): TeamModelRouteResult {
    const workerConfig = systemConfig.teamModelMatrix[systemConfig.teamStrategy][workerType]
    const orderedProviders = this.buildOrderedProviders(
      workerConfig,
      category,
      chatConfig.provider,
      systemConfig.teamStrategy
    )
    const candidates = this.buildCandidates(
      chatConfig,
      systemConfig.providerRuntimeConfigs,
      orderedProviders
    )
    const evaluated = candidates.map((candidate, index) =>
      this.evaluateCandidate({
        workerConfig,
        category,
        strategy: systemConfig.teamStrategy,
        chatConfig,
        runtimeConfig: candidate,
        orderIndex: index,
        orderedProviders,
        openRouterConfig: systemConfig.openRouter,
      })
    )
    const now = Date.now()
    const available = evaluated.filter((candidate) =>
      this.isProviderConfigured(candidate.runtimeConfig)
    )
    const healthy = available.filter(
      (candidate) => this.getCooldownUntil(candidate.runtimeConfig.provider) <= now
    )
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
        apiKey: selected.runtimeConfig.apiKey,
        baseURL: selected.runtimeConfig.baseURL,
      },
      trace: {
        category,
        provider: selected.runtimeConfig.provider,
        model: selected.model,
        allowedModels: selected.allowedModels,
        reason: this.describeSelection(
          workerType,
          category,
          systemConfig.teamStrategy,
          workerConfig,
          selected
        ),
        timestamp: now,
      },
    }
  }

  markSuccess(provider: ChatProviderId): void {
    this.providerHealth.delete(provider)
  }

  markFailure(provider: ChatProviderId, reason: string): void {
    this.providerHealth.set(provider, {
      cooldownUntil: Date.now() + this.cooldownMs,
      lastError: reason,
    })
  }

  createRelaxedOpenRouterRoute(
    route: TeamModelRouteResult,
    reason: string
  ): TeamModelRouteResult | null {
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

  private evaluateCandidate(args: {
    workerConfig: TeamWorkerModelConfig
    category: TeamModelRouteCategory
    strategy: SystemConfig['teamStrategy']
    chatConfig: ChatConfig
    runtimeConfig: AgentProviderRuntimeConfig
    orderIndex: number
    orderedProviders: ChatProviderId[]
    openRouterConfig: OpenRouterRoutingConfig
  }): EvaluatedRouteCandidate {
    const modelSelection = this.pickModel(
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

  private buildOrderedProviders(
    workerConfig: TeamWorkerModelConfig,
    category: TeamModelRouteCategory,
    chatProvider: ChatProviderId,
    strategy: SystemConfig['teamStrategy']
  ): ChatProviderId[] {
    const others = ChatProviderPresets.map((preset) => preset.id).filter(
      (provider): provider is ChatProviderId => provider !== chatProvider
    )

    if (workerConfig.provider === 'chat-config') {
      return [chatProvider, ...others]
    }

    if (workerConfig.provider !== 'auto') {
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
      return [...others, chatProvider]
    }

    if (strategy === 'fast') {
      return [chatProvider, ...others]
    }

    return [chatProvider, ...others]
  }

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

      if (args.healthy.length) {
        return this.pickHighestScoredCandidate(args.healthy)
      }

      const primaryAvailable = args.available.find(
        (candidate) => candidate.runtimeConfig.provider === args.primaryProvider
      )
      if (primaryAvailable) {
        return primaryAvailable
      }

      if (args.available.length) {
        return this.pickHighestScoredCandidate(args.available)
      }

      return this.pickHighestScoredCandidate(args.fallback)
    }

    if (args.healthy.length) {
      return this.pickHighestScoredCandidate(args.healthy)
    }

    if (args.available.length) {
      return this.pickHighestScoredCandidate(args.available)
    }

    return this.pickHighestScoredCandidate(args.fallback)
  }

  private pickHighestScoredCandidate(
    candidates: EvaluatedRouteCandidate[]
  ): EvaluatedRouteCandidate {
    let selected = candidates[0]!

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

  private pickModel(
    workerConfig: TeamWorkerModelConfig,
    category: TeamModelRouteCategory,
    strategy: SystemConfig['teamStrategy'],
    provider: ChatProviderId,
    chatConfig: ChatConfig,
    runtimeConfig: AgentProviderRuntimeConfig,
    openRouterConfig: OpenRouterRoutingConfig
  ): RankedModelSelection {
    const supportedModels = this.buildSupportedModels(provider, chatConfig, runtimeConfig)
    const explicitModel = workerConfig.provider === 'auto' ? '' : workerConfig.model.trim()

    if (isOpenRouterCompatibleProvider(provider)) {
      return this.pickOpenRouterRoutedModel({
        workerConfig,
        category,
        strategy,
        supportedModels,
        explicitModel,
        defaultModel: runtimeConfig.defaultModel || chatConfig.model,
        chatModel: provider === chatConfig.provider ? chatConfig.model : '',
        openRouterConfig,
      })
    }

    if (!explicitModel.isBlank && supportedModels.includes(explicitModel)) {
      return {
        model: explicitModel,
        score: scoreTeamModelCandidate(provider, explicitModel, category, strategy) + 0.08,
        mode: 'explicit',
        reason: 'preserved explicit model selection',
      }
    }

    const rankedModel = this.pickBestSupportedModel({
      provider,
      category,
      strategy,
      chatConfig,
      runtimeConfig,
      supportedModels,
    })

    if (!explicitModel.isBlank) {
      return {
        ...rankedModel,
        mode: 'fallback',
        reason: `explicit model ${explicitModel} is unavailable on ${provider}; fell back to scored auto-selection`,
      }
    }

    return rankedModel
  }

  private pickOpenRouterRoutedModel(args: {
    workerConfig: TeamWorkerModelConfig
    category: TeamModelRouteCategory
    strategy: SystemConfig['teamStrategy']
    supportedModels: string[]
    explicitModel: string
    defaultModel: string
    chatModel: string
    openRouterConfig: OpenRouterRoutingConfig
  }): RankedModelSelection {
    if (
      args.openRouterConfig.useFreeModelsForDebug ||
      args.explicitModel === OpenRouterFreeModelId ||
      args.defaultModel.trim() === OpenRouterFreeModelId ||
      args.chatModel.trim() === OpenRouterFreeModelId
    ) {
      return {
        model: OpenRouterFreeModelId,
        modelRequestOptions: {
          openRouter: {
            useFreeModelsForDebug: true,
          },
        },
        allowedModels: [],
        score: 0.72,
        mode: 'openrouter-free',
        reason: 'OpenRouter free-model debug routing is enabled',
      }
    }

    const allowedModels = this.resolveOpenRouterAllowedModels(args.workerConfig, args.explicitModel)
    const providerPreferences = this.resolveOpenRouterProviderPreferences(
      args.strategy,
      args.category
    )
    const scoredModels = allowedModels.length
      ? this.expandOpenRouterAllowedModelPatterns(allowedModels, args.supportedModels)
      : args.supportedModels
    const score = this.scoreBestModel(args.category, args.strategy, 'openrouter', scoredModels)

    return {
      model: OpenRouterAutoModelId,
      modelRequestOptions: {
        openRouter: {
          allowedModels,
          providerPreferences,
        },
      },
      allowedModels,
      score,
      mode: 'openrouter-auto',
      reason: allowedModels.length
        ? `OpenRouter auto-router constrained to ${allowedModels.length} allowed models`
        : 'OpenRouter auto-router can choose from its full model pool',
    }
  }

  private isProviderConfigured(candidate: AgentProviderRuntimeConfig): boolean {
    if (!candidate.enabled) {
      return false
    }

    const preset = getChatProviderPreset(candidate.provider)
    if (preset.apiKeyOptional) {
      return true
    }

    if (!candidate.apiKey.isBlank) {
      return true
    }

    const envName = getChatProviderApiKeyEnv(candidate.provider)
    return !!envName && !String(process.env[envName] ?? '').isBlank
  }

  private buildSupportedModels(
    provider: ChatProviderId,
    chatConfig: ChatConfig,
    runtimeConfig: AgentProviderRuntimeConfig
  ): string[] {
    const presetDefault = getResolvedProviderModel(
      provider,
      getChatProviderPreset(provider).modelSuggestions.first
    )
    const runtimeDefault = getResolvedProviderModel(
      provider,
      runtimeConfig.defaultModel || presetDefault
    )
    const sharedModel =
      provider === chatConfig.provider ? getResolvedProviderModel(provider, chatConfig.model) : ''

    return getVisibleProviderModels(provider, [
      sharedModel,
      runtimeDefault,
      ...getChatProviderPreset(provider).modelSuggestions,
    ])
  }

  private resolveOpenRouterAllowedModels(
    workerConfig: TeamWorkerModelConfig,
    explicitModel: string
  ): string[] {
    return this.normalizeModelList([...(workerConfig.allowedModels ?? []), explicitModel]).filter(
      (model) => !this.isOpenRouterRoutingModel(model)
    )
  }

  private resolveOpenRouterProviderPreferences(
    strategy: SystemConfig['teamStrategy'],
    category: TeamModelRouteCategory
  ): OpenRouterProviderRoutingPreferences | undefined {
    if (strategy !== 'fast') {
      return undefined
    }

    return {
      sort: {
        by: this.resolveFastOpenRouterProviderSort(category),
        partition: 'none',
      },
    }
  }

  private resolveFastOpenRouterProviderSort(
    category: TeamModelRouteCategory
  ): 'latency' | 'throughput' {
    if (category === 'classifier' || category === 'scout' || category === 'browser') {
      return 'latency'
    }

    return 'throughput'
  }

  private expandOpenRouterAllowedModelPatterns(
    allowedModels: string[],
    supportedModels: string[]
  ): string[] {
    return this.normalizeModelList(
      allowedModels.flatMap((model) => {
        if (!model.includes('*')) {
          return [model]
        }

        const matches = supportedModels.filter((supportedModel) =>
          this.matchesOpenRouterPattern(supportedModel, model)
        )
        return matches.length ? matches : [model]
      })
    )
  }

  private matchesOpenRouterPattern(model: string, pattern: string): boolean {
    const escapedPattern = pattern
      .split('*')
      .map((part) => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&'))
      .join('.*')
    return new RegExp(`^${escapedPattern}$`).test(model)
  }

  private normalizeModelList(models: string[]): string[] {
    const seen = new Set<string>()
    const normalized: string[] = []

    models.forEach((model) => {
      const trimmed = model.trim()
      if (!trimmed || seen.has(trimmed)) {
        return
      }

      seen.add(trimmed)
      normalized.push(trimmed)
    })

    return normalized
  }

  private isOpenRouterRoutingModel(model: string): boolean {
    return model === OpenRouterAutoModelId || model === OpenRouterFreeModelId
  }

  private scoreBestModel(
    category: TeamModelRouteCategory,
    strategy: SystemConfig['teamStrategy'],
    provider: ChatProviderId,
    models: string[]
  ): number {
    const scoredModels = models.filter((model) => !this.isOpenRouterRoutingModel(model))
    if (!scoredModels.length) {
      return scoreTeamModelCandidate(provider, '', category, strategy)
    }

    return scoredModels.reduce(
      (bestScore, model) =>
        Math.max(bestScore, scoreTeamModelCandidate(provider, model, category, strategy)),
      Number.NEGATIVE_INFINITY
    )
  }

  private pickBestSupportedModel(args: {
    provider: ChatProviderId
    category: TeamModelRouteCategory
    strategy: SystemConfig['teamStrategy']
    chatConfig: ChatConfig
    runtimeConfig: AgentProviderRuntimeConfig
    supportedModels: string[]
  }): RankedModelSelection {
    const presetDefault = getResolvedProviderModel(
      args.provider,
      getChatProviderPreset(args.provider).modelSuggestions.first
    )
    const runtimeDefault = getResolvedProviderModel(
      args.provider,
      args.runtimeConfig.defaultModel || presetDefault
    )
    const sharedModel =
      args.provider === args.chatConfig.provider
        ? getResolvedProviderModel(args.provider, args.chatConfig.model)
        : ''
    let selectedModel = args.supportedModels[0] || runtimeDefault || sharedModel || presetDefault
    let selectedScore = Number.NEGATIVE_INFINITY

    args.supportedModels.forEach((model) => {
      let score = scoreTeamModelCandidate(args.provider, model, args.category, args.strategy)

      if (model === runtimeDefault) {
        score += 0.03
      }

      if (model === sharedModel) {
        score += args.strategy === 'fast' ? 0.08 : args.strategy === 'balanced' ? 0.04 : 0.01
      }

      if (model === presetDefault) {
        score += 0.01
      }

      if (score > selectedScore + 0.0001) {
        selectedModel = model
        selectedScore = score
      }
    })

    return {
      model: selectedModel,
      score: selectedScore === Number.NEGATIVE_INFINITY ? 0 : selectedScore,
      mode: 'auto',
      reason: `auto-selected best scored model for ${args.strategy}/${args.category}`,
    }
  }

  private getCooldownUntil(provider: ChatProviderId): number {
    return this.providerHealth.get(provider)?.cooldownUntil ?? 0
  }

  private getProviderPreferenceBonus(args: {
    workerConfig: TeamWorkerModelConfig
    strategy: SystemConfig['teamStrategy']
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

  private describeSelection(
    workerType: TeamWorkerType,
    category: TeamModelRouteCategory,
    strategy: SystemConfig['teamStrategy'],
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
    const allowedModelLabel = selection.allowedModels?.length
      ? `, allowed models: ${selection.allowedModels.slice(0, 5).join(', ')}${selection.allowedModels.length > 5 ? ', ...' : ''}`
      : ''
    return `${strategy} strategy ranked ${workerType}/${category} via ${targetLabel} and selected ${selection.runtimeConfig.provider} / ${selection.model} (route score ${selection.score.toFixed(2)}, model score ${selection.modelScore.toFixed(2)}, ${modelLabel}, ${cooldownState}${allowedModelLabel}).`
  }
}

export { TeamModelRouter }
export type { TeamModelRouteResult }
