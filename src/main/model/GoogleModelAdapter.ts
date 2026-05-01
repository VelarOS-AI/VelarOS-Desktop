import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

class GoogleModelAdapter extends ModelAdapter {
  constructor() {
    super(['google'])
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const google = createGoogleGenerativeAI({
      apiKey: this.requireApiKey(config),
      baseURL: this.resolveBaseURL(config),
    })

    return (modelId) => google(modelId)
  }
}

export { GoogleModelAdapter }
