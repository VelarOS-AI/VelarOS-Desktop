import { MemoryConfig } from '@velaros/core/constants/storage'
import { DevOnlyGatewayProviderEnabled } from '@velaros/core/constants/features'
import { AppError } from '@velaros/core/error'
import type { ChatProviderId } from '@velaros/core/types'
import type { EmbeddingRequest, EmbeddingRequestFactory } from '../../Types'

/** 统一后的单条 embedding 响应。 */
interface EmbeddingApiItem {
  embedding: number[]
}

/** 统一后的 embedding 响应结构，兼容不同 provider 原始返回。 */
interface EmbeddingApiResponse {
  data: EmbeddingApiItem[]
}

/**
 * Embedding API 辅助方法。
 *
 * 构造 provider adapter 的 embedding 请求，并把 OpenAI/AirJelly/单向量等不同响应格式
 * 归一化成 { data: [{ embedding }] }，供上层服务统一处理。
 */
class EmbeddingApi {
  constructor(private readonly requestFactory: EmbeddingRequestFactory) {}

  /** 根据 provider 配置和文本列表创建 embedding 请求。 */
  buildEmbeddingRequest(
    config: {
      provider: ChatProviderId
      apiKey: string
      baseURL: string
      model?: string
    },
    texts: string[]
  ): EmbeddingRequest {
    return this.requestFactory.createEmbeddingRequest(
      {
        provider: config.provider,
        apiKey: config.apiKey,
        baseURL: config.baseURL,
      },
      // AirJelly Gateway 自己选择 embedding 模型，传空字符串避免覆盖网关策略。
      DevOnlyGatewayProviderEnabled && config.provider === 'airjelly'
        ? ''
        : config.model?.trim() || MemoryConfig.DEFAULT_EMBEDDING_MODEL,
      texts
    )
  }

  /** 解析并校验 provider embedding 响应。 */
  parseEmbeddingResponse(payload: unknown): EmbeddingApiResponse {
    if (typeof payload !== 'object' || payload === null) {
      throw new AppError('NETWORK', 'Embedding 响应格式不正确')
    }

    if ('embeddings' in payload) {
      // 部分 provider 返回 { embeddings: number[][] }。
      const embeddings = (payload as { embeddings: unknown }).embeddings
      if (!Array.isArray(embeddings)) {
        throw new AppError('NETWORK', 'Embedding 响应缺少 embeddings 数组')
      }

      return {
        data: embeddings.map((embedding) => this.normalizeEmbedding(embedding)),
      }
    }

    if ('embedding' in payload) {
      // 单条 embedding 响应可能直接返回 { embedding: number[] }。
      return {
        data: [this.normalizeEmbedding((payload as { embedding: unknown }).embedding)],
      }
    }

    if (!('data' in payload)) {
      throw new AppError('NETWORK', 'Embedding 响应格式不正确')
    }

    const data = (payload as { data: unknown }).data
    if (!Array.isArray(data)) {
      throw new AppError('NETWORK', 'Embedding 响应缺少 data 数组')
    }

    // OpenAI 兼容格式：{ data: [{ embedding: number[] }] }。
    const items = data.map((item) => {
      if (typeof item !== 'object' || item === null || !('embedding' in item)) {
        throw new AppError('NETWORK', 'Embedding 响应项格式不正确')
      }

      const embedding = (item as { embedding: unknown }).embedding
      if (!this.isNumberArray(embedding)) {
        throw new AppError('NETWORK', 'Embedding 向量格式不正确')
      }

      return { embedding }
    })

    return { data: items }
  }

  /** 校验单个向量并包装成统一结构。 */
  private normalizeEmbedding(embedding: unknown): EmbeddingApiItem {
    if (!this.isNumberArray(embedding)) {
      throw new AppError('NETWORK', 'Embedding 向量格式不正确')
    }

    return { embedding }
  }

  /** 确保向量是有限数字数组，避免 NaN/Infinity 写入 LanceDB。 */
  private isNumberArray(value: unknown): value is number[] {
    return (
      Array.isArray(value) &&
      value.every((item) => typeof item === 'number' && Number.isFinite(item))
    )
  }
}


export { EmbeddingApi, EmbeddingApi as EmbeddingApiHelper }
