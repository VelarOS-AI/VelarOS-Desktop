import { createAnthropic } from '@ai-sdk/anthropic'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

/** Anthropic provider 适配器。 */
class AnthropicModelAdapter extends ModelAdapter {
  constructor() {
    super(['anthropic'])
  }

  /** 创建 Anthropic AI SDK LanguageModel 工厂。 */
  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const anthropic = createAnthropic({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) => anthropic(modelId)
  }
}

export { AnthropicModelAdapter }
