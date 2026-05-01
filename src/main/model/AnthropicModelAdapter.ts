import { createAnthropic } from '@ai-sdk/anthropic'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

class AnthropicModelAdapter extends ModelAdapter {
  constructor() {
    super(['anthropic'])
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const anthropic = createAnthropic({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) => anthropic(modelId)
  }
}

export { AnthropicModelAdapter }
