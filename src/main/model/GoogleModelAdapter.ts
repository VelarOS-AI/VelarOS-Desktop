import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

/** Google Generative AI provider 适配器。 */
class GoogleModelAdapter extends ModelAdapter {
  constructor() {
    super(['google'])
  }

  /** 创建 Google AI SDK LanguageModel 工厂。 */
  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const google = createGoogleGenerativeAI({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) => google(modelId)
  }
}

export { GoogleModelAdapter }
