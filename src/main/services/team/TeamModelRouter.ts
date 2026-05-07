import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
} from '@shared/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
} from '@shared/constants/modelCatalog'
import type {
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
} from '@shared/types'
import type { SubAgentRuntimeOverride } from '../../tools/ToolTypes'
import { TeamModelSelectionHelper } from './TeamModelSelectionHelper'

interface TeamModelRouteResult {
  runtimeOverride: SubAgentRuntimeOverride
  trace: TeamModelSelectionTrace
}

interface ProviderHealthState {
  cooldownUntil: number
  lastError: string | null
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
  private readonly modelSelectionHelper = new TeamModelSelectionHelper()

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
