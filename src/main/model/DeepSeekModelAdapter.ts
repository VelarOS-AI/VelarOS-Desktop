import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

class DeepSeekModelAdapter extends ModelAdapter {
  constructor() {
    super(['deepseek'])
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const deepseek = createOpenAI({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
      name: 'deepseek',
    })

    return (modelId) => deepseek.chat(modelId)
  }
}

export { DeepSeekModelAdapter }
