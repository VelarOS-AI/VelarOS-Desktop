import {
  getModelProviderManifest,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@velaros/core/constants/chat'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '@velaros/core/constants/modelCatalog'
import { scoreTeamModelCandidate } from '@velaros/core/constants/teamModelScores'
import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterProviderRoutingPreferences,
  OpenRouterRoutingConfig,
  SystemConfig,
  TeamModelRouteCategory,
  TeamWorkerModelConfig,
} from '@velaros/core/types'

interface RankedModelSelection {
  model: string
  modelRequestOptions?: ModelRequestOptions
  allowedModels?: string[]
  score: number
  mode: 'explicit' | 'auto' | 'fallback' | 'openrouter-auto' | 'openrouter-free'
  reason: string
}

class TeamModelSelection {
  public pickModel(
    workerConfig: TeamWorkerModelConfig,
    category: TeamModelRouteCategory,
    strategy: SystemConfig['thinkingDepth'],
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

  private buildSupportedModels(
    provider: ChatProviderId,
    chatConfig: ChatConfig,
    runtimeConfig: AgentProviderRuntimeConfig
  ): string[] {
    const presetDefault = getResolvedProviderModel(
      provider,
      getModelProviderManifest(provider).modelSuggestions.first || undefined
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
      ...getModelProviderManifest(provider).modelSuggestions,
    ])
  }

  private pickOpenRouterRoutedModel(args: {
    workerConfig: TeamWorkerModelConfig
    category: TeamModelRouteCategory
    strategy: SystemConfig['thinkingDepth']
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
    const scoredModels = !allowedModels.isEmpty
      ? this.expandOpenRouterAllowedModelPatterns(allowedModels, args.supportedModels)
      : args.supportedModels
    const score = this.scoreBestModel(args.category, args.strategy, 'openrouter', scoredModels)

    return {
      model: OpenRouterAutoModelId,
      modelRequestOptions: {
          openRouter: {
            allowedModels,
            providerPreferences: providerPreferences || undefined,
          },
      },
      allowedModels,
      score,
      mode: 'openrouter-auto',
      reason: !allowedModels.isEmpty
        ? `OpenRouter auto-router constrained to ${allowedModels.length} allowed models`
        : 'OpenRouter auto-router can choose from its full model pool',
    }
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
    strategy: SystemConfig['thinkingDepth'],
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
        return !matches.isEmpty ? matches : [model]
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
    strategy: SystemConfig['thinkingDepth'],
    provider: ChatProviderId,
    models: string[]
  ): number {
    const scoredModels = models.filter((model) => !this.isOpenRouterRoutingModel(model))
    if (scoredModels.isEmpty) {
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
    strategy: SystemConfig['thinkingDepth']
    chatConfig: ChatConfig
    runtimeConfig: AgentProviderRuntimeConfig
    supportedModels: string[]
  }): RankedModelSelection {
    const presetDefault = getResolvedProviderModel(
      args.provider,
      getModelProviderManifest(args.provider).modelSuggestions.first || undefined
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
      reason: `auto-selected best scored model for ${args.strategy} thinking depth/${args.category}`,
    }
  }
}

export { TeamModelSelection }
export type { RankedModelSelection }
export { TeamModelSelection as TeamModelSelectionHelper }
