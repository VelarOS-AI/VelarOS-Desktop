import { AppError } from '@shared/error'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { DirectOpenAICompatibleProviderIds } from '@shared/constants/modelCatalog'
import type { ChatProviderId } from '@shared/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import type { ModelAdapter } from './ModelAdapter'
import { AirJellyModelAdapter } from './AirJellyModelAdapter'
import { AnthropicModelAdapter } from './AnthropicModelAdapter'
import { DeepSeekModelAdapter } from './DeepSeekModelAdapter'
import { GoogleModelAdapter } from './GoogleModelAdapter'
import { OpenAICompatibleModelAdapter } from './OpenAICompatibleModelAdapter'
import { OpenAIModelAdapter } from './OpenAIModelAdapter'
import { Singleton } from '../storage/core/Singleton'

class ModelAdapterRegistry extends Singleton {
  constructor(private readonly adapters: readonly ModelAdapter[]) {
    super()
  }

  supportsProvider(provider: ChatProviderId): boolean {
    return this.adapters.some((adapter) => adapter.supports(provider))
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    return this.getAdapter(config.provider).createLanguageModelFactory(config)
  }

  createEmbeddingRequest(
    config: ModelAdapterConfig,
    model: string,
    texts: string[]
  ): EmbeddingRequest {
    return this.getAdapter(config.provider).createEmbeddingRequest(config, model, texts)
  }

  private getAdapter(provider: ChatProviderId): ModelAdapter {
    const adapter = this.adapters.find((candidate) => candidate.supports(provider))
    if (!adapter) {
      throw new AppError('VALIDATION', `未找到 provider 适配器：${provider}`)
    }

    return adapter
  }
}

function createDevOnlyModelAdapters(): ModelAdapter[] {
  if (!DevOnlyGatewayProviderEnabled) {
    return []
  }

  return [new AirJellyModelAdapter()]
}

export const modelAdapterRegistry = new ModelAdapterRegistry([
  ...createDevOnlyModelAdapters(),
  new AnthropicModelAdapter(),
  new GoogleModelAdapter(),
  new DeepSeekModelAdapter(),
  new OpenAICompatibleModelAdapter(DirectOpenAICompatibleProviderIds),
  new OpenAIModelAdapter(['openrouter', 'openai']),
])
export type { ModelAdapterRegistry }
