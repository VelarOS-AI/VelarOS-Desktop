import {
  getModelProviderManifest,
  normalizeChatBaseURLValue,
} from '@velaros/core/constants/chat'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
} from '@velaros/core/types'
import { resolveDefaultEmbeddingModelForProvider } from '@velaros/core/utils/EmbeddingModelSelection'
import {
  findProviderRuntimeConfig,
  isProviderRuntimeConfigured,
} from '@velaros/core/utils/ProviderRuntimeAvailability'

import type { MemoryConfigStore, MemoryHttpClient } from '../../Types'

import type { EmbeddingApi } from './EmbeddingApi'

const log = logRuntime.tag('Embeddings')
const OfficialOpenAIEmbeddingBaseURL = 'https://api.openai.com/v1'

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

function looksLikeJwtToken(value: string): boolean {
  const token = value.trim()
  return token.startsWith('eyJ') || /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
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
    private readonly configStore: MemoryConfigStore,
    private readonly httpClient: MemoryHttpClient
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
    if (!this.isEmbeddingGenerationAllowed()) {
      throw new AppError('PERMISSION', 'Embedding 只能由用户动作或回答生成链路触发。')
    }

    // 每次生成前读取最新配置，用户切换 provider 后无需重启进程。
    const runtime = this.getEmbeddingRuntimeConfig({ requireConfigured: true })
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
  private getEmbeddingRuntimeConfig(
    options: { requireConfigured?: boolean } = {}
  ): EmbeddingRuntimeConfig {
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
    const providerRuntime = findProviderRuntimeConfig(
      systemConfig.providerRuntimeConfigs,
      provider
    )
    if (!providerRuntime) {
      throw new AppError('VALIDATION', `未找到 embedding provider 运行配置：${provider}`)
    }
    if (
      options.requireConfigured &&
      !isProviderRuntimeConfigured({
        runtimeConfig: providerRuntime,
        providerRuntimeConfigs: systemConfig.providerRuntimeConfigs,
        env: process.env,
      })
    ) {
      const providerLabel = getModelProviderManifest(provider).label
      throw new AppError('VALIDATION', `${providerLabel} 运行配置不可用，无法生成向量。`)
    }
    this.assertEmbeddingRuntimeCredentialMatchesProvider(providerRuntime)

    return {
      provider,
      model: this.resolveEmbeddingModel(provider, systemConfig.memoryEmbedding.model),
      apiKey: providerRuntime.apiKey,
      baseURL: providerRuntime.baseURL,
    }
  }

  private assertEmbeddingRuntimeCredentialMatchesProvider(
    runtimeConfig: AgentProviderRuntimeConfig
  ): void {
    if (runtimeConfig.provider !== 'openai') return
    if (
      normalizeChatBaseURLValue(runtimeConfig.baseURL) !== OfficialOpenAIEmbeddingBaseURL ||
      !looksLikeJwtToken(runtimeConfig.apiKey)
    ) return

    throw new AppError(
      'VALIDATION',
      'OpenAI embedding provider 配置了 JWT/Gateway token。请改用 OpenAI sk- key，或把向量供应商切到 AirJelly/OpenRouter。'
    )
  }

  /** 只有用户动作或回答生成链路进入的显式上下文才允许生成 embedding。 */
  private isEmbeddingGenerationAllowed(): boolean {
    return (
      isTrue(this.configStore.isManualEmbeddingAllowed?.()) ||
      isTrue(this.configStore.isAnswerEmbeddingAllowed?.())
    )
  }

  /**
   * 选择 embedding provider。
   *
   * auto / chat-config：跟随当前会话或聊天页供应商。
   */
  private resolveEmbeddingProvider(
    target: EmbeddingProviderTarget,
    _providerRuntimeConfigs: AgentProviderRuntimeConfig[],
    chatProvider: ChatProviderId,
    sessionChatProvider: Nullable<ChatProviderId>
  ): ChatProviderId {
    if (target === 'chat-config' || target === 'auto') return sessionChatProvider ?? chatProvider

    return target
  }

  /** 解析 embedding model；AirJelly 由 Gateway 决定模型，所以返回空字符串。 */
  private resolveEmbeddingModel(provider: ChatProviderId, requestedModel: string): string {
    if (provider === 'airjelly') return ''

    const model = requestedModel.trim() || resolveDefaultEmbeddingModelForProvider(provider)
    if (!model.isBlank) return model

    throw new AppError(
      'VALIDATION',
      '当前向量供应商没有可自动解析的默认模型，请在 Settings 中填写向量模型。'
    )
  }
}

export { Embeddings, Embeddings as EmbeddingService }
export type { EmbeddingRuntimeSelection }
