import { createOpenAI } from '@ai-sdk/openai'
import type { ChatProviderId } from '@shared/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

class OpenAIModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const openai = createOpenAI({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) => openai(modelId)
  }

  createEmbeddingRequest(config: ModelAdapterConfig, model: string, texts: string[]): EmbeddingRequest {
    const apiKey = this.requireApiKey(config)
    return {
      url: `${this.resolveBaseURL(config)}/embeddings`,
      headers: apiKey.isBlank
        ? {}
        : { Authorization: `Bearer ${apiKey}` },
      body: {
        model,
        input: texts,
      },
    }
  }
}

export { OpenAIModelAdapter }
