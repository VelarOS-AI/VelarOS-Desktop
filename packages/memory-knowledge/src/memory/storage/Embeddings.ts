import {
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
} from '@velaros/core/constants/chat'
import { MemoryConfig } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
} from '@velaros/core/types'

import type { MemoryKnowledgeConfigStore, MemoryKnowledgeHttpClient } from '../../Types'

import type { EmbeddingApi } from './EmbeddingApi'

const log = logRuntime.tag('Embeddings')
const EMBEDDING_PROVIDER_PRIORITY: ChatProviderId[] = ['openai', 'openrouter']

/** 实际用于生成 embedding 的 provider/model 组合。 */
interface EmbeddingRuntimeSelection {
  provider: ChatProviderId
  model: string
}

/** 带鉴权和地址信息的完整 embedding runtime 配置。 */
interface EmbeddingRuntimeConfig extends EmbeddingRuntimeSelection {
  apiKey: string
  baseURL: string
}

/**
 * Embedding 服务。
 *
 * 根据系统配置选择 embedding provider/model，构造 provider 适配请求，
 * 并解析不同 provider 返回的 embedding 响应。
 */
class Embeddings {
  constructor(
    private readonly embeddingApi: EmbeddingApi,
    private readonly configStore: MemoryKnowledgeConfigStore,
    private readonly httpClient: MemoryKnowledgeHttpClient
  ) {}

  /** 单文本 embedding 快捷入口。 */
  public async embedText(text: string): Promise<number[]> {
    const vectors = await this.embedTexts([text])
    const vector = vectors.first
    if (!vector) throw new AppError('NETWORK', 'Embedding 响应为空')
    return vector
  }

  /** 批量生成 embedding。 */
  public async embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.isEmpty) return []
    if (!this.isManualEmbeddingAllowed()) {
      throw new AppError('PERMISSION', 'Embedding 只能由用户手动动作触发。')
    }

    // 每次生成前读取最新配置，用户切换 provider 后无需重启进程。
    const runtime = this.getEmbeddingRuntimeConfig()
    const request = this.embeddingApi.buildEmbeddingRequest(runtime, texts)
    // AirJelly 等 provider 可以提供自定义 execute；普通 provider 走通用 HTTP JSON 客户端。
    const payload = request.execute
      ? await request.execute()
      : await this.httpClient.postJson<unknown>(request.url, {
          errorContext: 'Embedding',
          headers: request.headers,
          body: request.body,
        })
    const parsedPayload = this.embeddingApi.parseEmbeddingResponse(payload)
    const vectors = parsedPayload.data.map((item) => item.embedding)
    log.debug('embedding generated', {
      count: vectors.length,
      dimensions: vectors.first?.length ?? 0,
    })
    return vectors
  }

  /** 返回当前 embedding runtime，用于判断索引是否过期。 */
  public getRuntimeSelection(): EmbeddingRuntimeSelection {
    const runtime = this.getEmbeddingRuntimeConfig()
    return {
      provider: runtime.provider,
      model: runtime.model,
    }
  }

  /** 解析完整 embedding runtime 配置。 */
  private getEmbeddingRuntimeConfig(): EmbeddingRuntimeConfig {
    const store = this.configStore.store
    const systemConfig = store.system
    const sessionChatProvider = toNullable(this.configStore.getEmbeddingChatProvider?.())
    // provider 先按用户设置解析；auto 在模型执行上下文中跟随当前会话 provider。
    const provider = this.resolveEmbeddingProvider(
      systemConfig.memoryEmbedding.provider,
      systemConfig.providerRuntimeConfigs,
      store.chat.provider,
      sessionChatProvider
    )
    // 没有显式配置时使用 provider 默认配置，避免后续分支到处处理 undefined。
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

  /** 只有 renderer/user 手动动作进入的显式上下文才允许生成 embedding。 */
  private isManualEmbeddingAllowed(): boolean {
    return this.configStore.isManualEmbeddingAllowed?.() === true
  }

  /**
   * 选择 embedding provider。
   *
   * auto 模式在模型执行上下文中优先使用当前会话 provider；没有上下文时保留旧的全局兜底。
   */
  private resolveEmbeddingProvider(
    target: EmbeddingProviderTarget,
    providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    chatProvider: ChatProviderId,
    sessionChatProvider: Nullable<ChatProviderId>
  ): ChatProviderId {
    if (target === 'chat-config') {
      return sessionChatProvider ?? chatProvider
    }

    if (target !== 'auto') {
      return target
    }

    if (sessionChatProvider) {
      return sessionChatProvider
    }

    if (chatProvider === 'airjelly') {
      return 'airjelly'
    }

    // auto 模式偏向专门的 embedding provider；没有可用配置时才回到 chat provider。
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
      // 只选择已经启用且具备 key/baseURL 条件的 provider，降低运行时失败概率。
      return this.isEmbeddingRuntimeConfigured(runtime)
    })

    return configuredProvider ?? chatProvider
  }

  /** 判断某个 provider runtime 是否足以用于 embedding。 */
  private isEmbeddingRuntimeConfigured(runtime: AgentProviderRuntimeConfig): boolean {
    if (!runtime.enabled) {
      return false
    }

    const preset = getModelProviderManifest(runtime.provider)
    if (preset.apiKeyOptional || !runtime.apiKey.isBlank) {
      return true
    }

    // 自定义 baseURL 通常意味着本地服务或代理，即使没有 apiKey 也允许尝试。
    return !runtime.baseURL.isBlank && runtime.baseURL !== preset.defaultBaseURL
  }

  /** 解析 embedding model；AirJelly 由 Gateway 决定模型，所以返回空字符串。 */
  private resolveEmbeddingModel(provider: ChatProviderId, requestedModel: string): string {
    if (provider === 'airjelly') {
      return ''
    }

    const model = requestedModel.trim()
    if (!model.isBlank) {
      return model
    }

    return MemoryConfig.DEFAULT_EMBEDDING_MODEL
  }
}

export { Embeddings, Embeddings as EmbeddingService }
export type { EmbeddingRuntimeSelection }
