import { AppError } from '@shared/error'
import { getChatProviderPreset, getDefaultProviderRuntimeConfig } from '@shared/constants/chat'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { MemoryConfig } from '@shared/constants/storage'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
} from '@shared/types'
import type { ConfigStore } from '../config/ConfigStore'
import type { HttpClient } from '../core/HttpClient'
import type { EmbeddingApiHelper } from './utils/EmbeddingApiHelper'

const log = Log.tag('EmbeddingService')
const EMBEDDING_PROVIDER_PRIORITY: ChatProviderId[] = ['openai', 'openrouter']

interface EmbeddingRuntimeSelection {
  provider: ChatProviderId
  model: string
}

interface EmbeddingRuntimeConfig extends EmbeddingRuntimeSelection {
  apiKey: string
  baseURL: string
}

class EmbeddingService {
  constructor(
    private readonly embeddingApiHelper: EmbeddingApiHelper,
    private readonly configStore: ConfigStore,
    private readonly httpClient: HttpClient
  ) {}

  async embedText(text: string): Promise<number[]> {
    const vectors = await this.embedTexts([text])
    const vector = vectors.first
    if (!vector) throw new AppError('NETWORK', 'Embedding 响应为空')
    return vector
  }

  async embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.isEmpty) return []

    const runtime = this.getEmbeddingRuntimeConfig()
    const request = this.embeddingApiHelper.buildEmbeddingRequest(runtime, texts)
    const payload = request.execute
      ? await request.execute()
      : await this.httpClient.postJson<unknown>(request.url, {
          errorContext: 'Embedding',
          headers: request.headers,
          body: request.body,
        })
    const parsedPayload = this.embeddingApiHelper.parseEmbeddingResponse(payload)
    const vectors = parsedPayload.data.map((item) => item.embedding)
    log.debug('embedding generated', {
      count: vectors.length,
      dimensions: vectors.first?.length ?? 0,
    })
    return vectors
  }

  getRuntimeSelection(): EmbeddingRuntimeSelection {
    const runtime = this.getEmbeddingRuntimeConfig()
    return {
      provider: runtime.provider,
      model: runtime.model,
    }
  }

  private getEmbeddingRuntimeConfig(): EmbeddingRuntimeConfig {
    const systemConfig = this.configStore.getSystemConfig()
    const provider = this.resolveEmbeddingProvider(
      systemConfig.memoryEmbedding.provider,
      systemConfig.providerRuntimeConfigs,
      this.configStore.getChatConfig().provider
    )
    const providerRuntime =
      systemConfig.providerRuntimeConfigs.find((config) => config.provider === provider) ??
      getDefaultProviderRuntimeConfig(provider)

    return {
      provider,
      model: this.resolveEmbeddingModel(provider, systemConfig.memoryEmbedding.model),
      apiKey: providerRuntime.apiKey,
      baseURL: providerRuntime.baseURL,
    }
  }

  private resolveEmbeddingProvider(
    target: EmbeddingProviderTarget,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    chatProvider: ChatProviderId
  ): ChatProviderId {
    if (target === 'chat-config') {
      return chatProvider
    }

    if (target !== 'auto') {
      return target
    }

    if (DevOnlyGatewayProviderEnabled && chatProvider === 'airjelly') {
      return 'airjelly'
    }

    const preferredProviders = Array.from(
      new Set<ChatProviderId>([
        ...EMBEDDING_PROVIDER_PRIORITY,
        chatProvider,
        ...providerRuntimeConfigs.map((config) => config.provider),
      ])
    )
    const configuredProvider = preferredProviders.find((provider) => {
      const runtime =
        providerRuntimeConfigs.find((config) => config.provider === provider) ??
        getDefaultProviderRuntimeConfig(provider)
      return this.isEmbeddingRuntimeConfigured(runtime)
    })

    return configuredProvider ?? chatProvider
  }

  private isEmbeddingRuntimeConfigured(runtime: AgentProviderRuntimeConfig): boolean {
    if (!runtime.enabled) {
      return false
    }

    const preset = getChatProviderPreset(runtime.provider)
    if (preset.apiKeyOptional || !runtime.apiKey.isBlank) {
      return true
    }

    return !runtime.baseURL.isBlank && runtime.baseURL !== preset.defaultBaseURL
  }

  private resolveEmbeddingModel(provider: ChatProviderId, requestedModel: string): string {
    if (DevOnlyGatewayProviderEnabled && provider === 'airjelly') {
      return ''
    }

    const model = requestedModel.trim()
    if (!model.isBlank) {
      return model
    }

    return MemoryConfig.DEFAULT_EMBEDDING_MODEL
  }
}
export { EmbeddingService }
export type { EmbeddingRuntimeSelection }
