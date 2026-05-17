import { createOpenAI, type OpenAIProviderSettings } from '@ai-sdk/openai'

import {
  isOpenRouterCompatibleProvider,
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '@velaros/core/constants/modelCatalog'
import { logRuntime } from '@velaros/core/logger'
import type {
  ChatProviderId,
  ModelRequestOptions,
  OpenRouterProviderRoutingPreferences,
} from '@velaros/core/types'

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

/**
 * OpenAI / OpenRouter 模型适配器。
 *
 * 普通 OpenAI 直接创建 openai(modelId)；OpenRouter 需要额外在 fetch 中注入
 * auto-router 插件和 provider 偏好，因此单独做 routing 归一化。
 */
class OpenAIModelAdapter extends ModelAdapter {
  private readonly log = logRuntime.tag('OpenAIModelAdapter')

  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  /** 创建 AI SDK LanguageModel 工厂。 */
  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const apiKey = this.requireApiKey(config)
    const baseURL = this.resolveBaseURL(config)

    return (modelId, options) => {
      // TODO[主链路-37]: 以 OpenAI/OpenRouter 为例，LanguageModel factory 在这里把 modelId 转成 AI SDK model；非 OpenRouter 走标准 provider，真正请求由 streamText/generateText 触发。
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

  /** OpenAI/OpenRouter embedding 请求。 */
  public createEmbeddingRequest(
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

  /** 归一化 OpenRouter 路由配置。 */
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

  /** 创建带 OpenRouter routing 注入能力的 fetch。 */
  private createOpenRouterFetch(routing: NormalizedOpenRouterRouting): OpenAIFetch {
    return async (input, init) => globalThis.fetch(input, this.injectOpenRouterRouting(init, routing))
  }

  /**
   * 向 OpenRouter 请求体注入 routing 参数。
   *
   * auto 模型 + allowedModels 会注入 auto-router 插件；
   * providerPreferences 会合并进 body.provider。
   */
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
    } catch (error) {
      this.log.debug('failed to inject OpenRouter routing request body; keeping original init', {
        error,
      })
      return init
    }
  }

  /** 合并 OpenRouter auto-router 插件，并移除旧的 auto-router 避免重复。 */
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

  /** 合并 OpenRouter provider preferences。 */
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

  /** 过滤空模型、auto/free 特殊模型并去重。 */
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
