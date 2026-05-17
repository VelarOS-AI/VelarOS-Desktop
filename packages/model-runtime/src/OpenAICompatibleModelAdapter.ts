import { createOpenAI, type OpenAIProviderSettings } from '@ai-sdk/openai'

import type { ChatProviderId } from '@velaros/core/types'

import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

type OpenAIFetch = NonNullable<OpenAIProviderSettings['fetch']>
type OpenAIFetchInit = Parameters<OpenAIFetch>[1]

/**
 * OpenAI-compatible provider 适配器。
 *
 * 用于直连兼容 OpenAI Chat Completions 的 provider；
 * 某些本地/私有 provider API Key 可选，因此需要处理空 Authorization。
 */
class OpenAICompatibleModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  /** 创建兼容 provider 的 chat model 工厂。 */
  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const apiKey = this.requireApiKey(config)
    const compatible = createOpenAI({
      apiKey,
      baseURL: this.resolveBaseURL(config),
      name: config.provider,
      fetch: apiKey.isBlank ? this.createOptionalAuthFetch() : undefined,
    })

    return (modelId) => compatible.chat(modelId)
  }

  /** 兼容 OpenAI embeddings endpoint 的 embedding 请求。 */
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

  /** API Key 为空时，用自定义 fetch 清理掉 `Authorization: Bearer` 空头。 */
  private createOptionalAuthFetch(): OpenAIFetch {
    return async (input, init) =>
      globalThis.fetch(input, this.stripBlankAuthorization(init) || undefined)
  }

  /** 移除 AI SDK 自动生成的空 Bearer 头。 */
  private stripBlankAuthorization(init: OpenAIFetchInit | undefined): OpenAIFetchInit | undefined {
    if (!init?.headers) {
      return init
    }

    const headers = new Headers(init.headers)
    const authorization = headers.get('Authorization') ?? ''

    if (authorization.trim() === 'Bearer') {
      headers.delete('Authorization')
    }

    return {
      ...init,
      headers,
    }
  }
}

export { OpenAICompatibleModelAdapter }
