import { createGoogleGenerativeAI } from '@ai-sdk/google'

import type { ChatProviderId } from '@velaros/core/types'

import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'
import { applyPromptCacheProviderOptions } from './PromptCacheModelOptions'
import { applyThinkingDepthProviderOptions } from './ThinkingDepthModelOptions'

/** Google Generative AI provider 适配器。 */
class GoogleModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  /** 创建 Google AI SDK LanguageModel 工厂。 */
  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const google = createGoogleGenerativeAI({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) =>
      applyPromptCacheProviderOptions(
        applyThinkingDepthProviderOptions(
          google(modelId),
          config.provider,
          modelId,
          config.thinkingDepth
        )
      )
  }
}

export { GoogleModelAdapter }
