import { AppError } from '@shared/error'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import type { ChatProviderId } from '@shared/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import type { ModelAdapter } from './ModelAdapter'
import { OpenAIModelAdapter } from './OpenAIModelAdapter'
import { Singleton } from '../storage/core/Singleton'

type AirJellyModelAdapterModule = typeof import('./AirJellyModelAdapter')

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

  const { AirJellyModelAdapter } = require('./AirJellyModelAdapter') as AirJellyModelAdapterModule
  return [new AirJellyModelAdapter()]
}

export const modelAdapterRegistry = new ModelAdapterRegistry([
  ...createDevOnlyModelAdapters(),
  new OpenAIModelAdapter(['openrouter', 'openai']),
])
export type { ModelAdapterRegistry }
