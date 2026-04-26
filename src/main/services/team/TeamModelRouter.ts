import {
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import { scoreTeamModelCandidate } from '@shared/constants/teamModelScores'
import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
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
  score: number
  mode: 'explicit' | 'auto' | 'fallback'
  reason: string
}

interface EvaluatedRouteCandidate {
  runtimeConfig: AgentProviderRuntimeConfig
  model: string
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
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'teamStrategy' | 'teamModelMatrix'>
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
      })
    )
    const now = Date.now()
    const available = evaluated.filter((candidate) => this.isProviderConfigured(candidate.runtimeConfig))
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
        apiKey: selected.runtimeConfig.apiKey,
        baseURL: selected.runtimeConfig.baseURL,
      },
      trace: {
        category,
        provider: selected.runtimeConfig.provider,
        model: selected.model,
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
  }): EvaluatedRouteCandidate {
    const modelSelection = this.pickModel(
      args.workerConfig,
      args.category,
      args.strategy,
      args.runtimeConfig.provider,
      args.chatConfig,
      args.runtimeConfig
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
    const explicitModelBonus =
      args.workerConfig.model.trim().isBlank
        ? 0
        : modelSelection.mode === 'explicit'
          ? 0.18
          : -0.08

    return {
      runtimeConfig: args.runtimeConfig,
      model: modelSelection.model,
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
    const others = (['openrouter', 'openai'] as ChatProviderId[]).filter(
      (provider) => provider !== chatProvider
    )

    if (workerConfig.provider === 'chat-config') {
      return [chatProvider, ...others]
    }

    if (workerConfig.provider !== 'auto') {
      return [
        workerConfig.provider,
        ...([chatProvider, ...others].filter((provider) => provider !== workerConfig.provider)),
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
    runtimeConfig: AgentProviderRuntimeConfig
  ): RankedModelSelection {
    const supportedModels = this.buildSupportedModels(provider, chatConfig, runtimeConfig)
    const explicitModel =
      workerConfig.provider === 'auto' ? '' : workerConfig.model.trim()

    if (!explicitModel.isBlank && supportedModels.includes(explicitModel)) {
      return {
        model: explicitModel,
        score:
          scoreTeamModelCandidate(provider, explicitModel, category, strategy) + 0.08,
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
        score +=
          args.strategy === 'fast' ? 0.08 : args.strategy === 'balanced' ? 0.04 : 0.01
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

    const baseBonus =
      args.strategy === 'fast' ? 0.12 : args.strategy === 'balanced' ? 0.08 : 0.05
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
    const modelLabel =
      workerConfig.model.isBlank ? selection.reason : `custom model ${workerConfig.model}`
    return `${strategy} strategy ranked ${workerType}/${category} via ${targetLabel} and selected ${selection.runtimeConfig.provider} / ${selection.model} (route score ${selection.score.toFixed(2)}, model score ${selection.modelScore.toFixed(2)}, ${modelLabel}, ${cooldownState}).`
  }
}

export { TeamModelRouter }
export type { TeamModelRouteResult }
