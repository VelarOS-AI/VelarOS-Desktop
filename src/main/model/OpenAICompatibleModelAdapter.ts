import { createOpenAI, type OpenAIProviderSettings } from '@ai-sdk/openai'
import type { ChatProviderId } from '@shared/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

type OpenAIFetch = NonNullable<OpenAIProviderSettings['fetch']>
type OpenAIFetchInit = Parameters<OpenAIFetch>[1]

class OpenAICompatibleModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const apiKey = this.requireApiKey(config)
    const compatible = createOpenAI({
      apiKey,
      baseURL: this.resolveBaseURL(config),
      name: config.provider,
      fetch: apiKey.isBlank ? this.createOptionalAuthFetch() : undefined,
    })

    return (modelId) => compatible.chat(modelId)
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

  private createOptionalAuthFetch(): OpenAIFetch {
    return async (input, init) => globalThis.fetch(input, this.stripBlankAuthorization(init))
  }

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
