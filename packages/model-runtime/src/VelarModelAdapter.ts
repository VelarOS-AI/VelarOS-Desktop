import { createOpenAI } from '@ai-sdk/openai'

import type { ChatProviderId } from '@velaros/core/types'

import type {
  EmbeddingRequest,
  LanguageModelFactory,
  ModelAdapterConfig,
} from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'
import { applyPromptCacheProviderOptions } from './PromptCacheModelOptions'
import { velarCloudModelRuntime } from './VelarCloudModelRuntime'

export class VelarModelAdapter extends ModelAdapter {
  constructor() {
    super(['velar'] satisfies readonly ChatProviderId[])
  }

  public createLanguageModelFactory(_config: ModelAdapterConfig): LanguageModelFactory {
    const runtime = velarCloudModelRuntime.require()
    const provider = createOpenAI({
      apiKey: 'velar-managed',
      baseURL: runtime.baseURL,
      name: 'velar',
      fetch: runtime.fetch,
    })
    return (modelId) => applyPromptCacheProviderOptions(provider.chat(modelId || 'velar/auto'))
  }

  public createEmbeddingRequest(
    _config: ModelAdapterConfig,
    _model: string,
    texts: string[]
  ): EmbeddingRequest {
    const runtime = velarCloudModelRuntime.require()
    return {
      url: `${runtime.baseURL}/embeddings`,
      headers: { Authorization: 'Bearer velar-managed' },
      body: {
        model: 'velar/embedding',
        input: texts,
      },
    }
  }
}
