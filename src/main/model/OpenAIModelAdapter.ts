import { createOpenAI, type OpenAIProviderSettings } from '@ai-sdk/openai'
import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '@shared/constants/modelCatalog'
import type {
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterProviderRoutingPreferences,
} from '@shared/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

type OpenAIFetch = NonNullable<OpenAIProviderSettings['fetch']>
type OpenAIFetchInit = Parameters<OpenAIFetch>[1]

interface NormalizedOpenRouterRouting {
  model: string
  allowedModels: string[]
  providerPreferences?: OpenRouterProviderRoutingPreferences
  useFreeModelsForDebug: boolean
}

class OpenAIModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const apiKey = this.requireApiKey(config)
    const baseURL = this.resolveBaseURL(config)

    return (modelId, options) => {
      if (!isOpenRouterCompatibleProvider(config.provider)) {
        const openai = createOpenAI({
          apiKey,
          baseURL,
        })

        return openai(modelId)
      }

      const routing = this.normalizeOpenRouterRouting(modelId, options)
      const openrouter = createOpenAI({
        apiKey,
        baseURL,
        name: config.provider,
        fetch: this.createOpenRouterFetch(routing),
      })

      return openrouter.chat(routing.model)
    }
  }

  createEmbeddingRequest(
    config: ModelAdapterConfig,
    model: string,
    texts: string[]
  ): EmbeddingRequest {
    const apiKey = this.requireApiKey(config)
    return {
      url: `${this.resolveBaseURL(config)}/embeddings`,
      headers: apiKey.isBlank ? {} : { Authorization: `Bearer ${apiKey}` },
      body: {
        model,
        input: texts,
      },
    }
  }

  private normalizeOpenRouterRouting(
    modelId: string,
    options?: ModelRequestOptions
  ): NormalizedOpenRouterRouting {
    const routing = options?.openRouter
    const useFreeModelsForDebug = routing?.useFreeModelsForDebug ?? false

    if (useFreeModelsForDebug) {
      return {
        model: OpenRouterFreeModelId,
        allowedModels: [],
        useFreeModelsForDebug,
      }
    }

    return {
      model: modelId.trim() || OpenRouterAutoModelId,
      allowedModels: this.normalizeAllowedModels(routing?.allowedModels ?? []),
      providerPreferences: routing?.providerPreferences,
      useFreeModelsForDebug,
    }
  }

  private createOpenRouterFetch(routing: NormalizedOpenRouterRouting): OpenAIFetch {
    return async (input, init) => {
      return globalThis.fetch(input, this.injectOpenRouterRouting(init, routing))
    }
  }

  private injectOpenRouterRouting(
    init: OpenAIFetchInit | undefined,
    routing: NormalizedOpenRouterRouting
  ): OpenAIFetchInit | undefined {
    const shouldInjectAutoRouterPlugin =
      routing.model === OpenRouterAutoModelId && routing.allowedModels.length > 0
    const shouldInjectProviderPreferences = !!routing.providerPreferences

    if (!shouldInjectAutoRouterPlugin && !shouldInjectProviderPreferences) {
      return init
    }

    const rawBody = init?.body
    if (typeof rawBody !== 'string') {
      return init
    }

    try {
      const body = JSON.parse(rawBody) as Record<string, unknown>
      const nextBody: Record<string, unknown> = { ...body }

      if (shouldInjectAutoRouterPlugin) {
        nextBody.plugins = this.mergeOpenRouterAutoRouterPlugin(body.plugins, routing.allowedModels)
      }

      if (routing.providerPreferences) {
        nextBody.provider = this.mergeOpenRouterProviderPreferences(
          body.provider,
          routing.providerPreferences
        )
      }

      return {
        ...init,
        body: JSON.stringify(nextBody),
      }
    } catch {
      return init
    }
  }

  private mergeOpenRouterAutoRouterPlugin(
    plugins: unknown,
    allowedModels: string[]
  ): Array<Record<string, unknown>> {
    const existingPlugins = Array.isArray(plugins)
      ? plugins.filter(
          (plugin): plugin is Record<string, unknown> =>
            !!plugin &&
            typeof plugin === 'object' &&
            !Array.isArray(plugin) &&
            plugin.id !== 'auto-router'
        )
      : []

    return [
      ...existingPlugins,
      {
        id: 'auto-router',
        allowed_models: allowedModels,
      },
    ]
  }

  private mergeOpenRouterProviderPreferences(
    provider: unknown,
    providerPreferences: OpenRouterProviderRoutingPreferences
  ): Record<string, unknown> {
    const existingProvider =
      !!provider && typeof provider === 'object' && !Array.isArray(provider)
        ? (provider as Record<string, unknown>)
        : {}

    return {
      ...existingProvider,
      ...providerPreferences,
    }
  }

  private normalizeAllowedModels(models: string[]): string[] {
    const seen = new Set<string>()
    const normalized: string[] = []

    models.forEach((model) => {
      const trimmed = model.trim()
      if (
        trimmed.isBlank ||
        trimmed === OpenRouterAutoModelId ||
        trimmed === OpenRouterFreeModelId ||
        seen.has(trimmed)
      ) {
        return
      }

      seen.add(trimmed)
      normalized.push(trimmed)
    })

    return normalized
  }
}

export { OpenAIModelAdapter }
