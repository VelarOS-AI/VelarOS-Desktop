import { MemoryConfig } from '@shared/constants/storage'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { AppError } from '@shared/error'
import type { ChatProviderId } from '@shared/types'
import type { EmbeddingRequest } from '../../../model'
import { modelAdapterRegistry } from '../../../model'

interface EmbeddingApiItem {
  embedding: number[]
}

interface EmbeddingApiResponse {
  data: EmbeddingApiItem[]
}

class EmbeddingApiHelper {
  buildEmbeddingRequest(
    config: {
      provider: ChatProviderId
      apiKey: string
      baseURL: string
      model?: string
    },
    texts: string[]
  ): EmbeddingRequest {
    return modelAdapterRegistry.createEmbeddingRequest(
      {
        provider: config.provider,
        apiKey: config.apiKey,
        baseURL: config.baseURL,
      },
      DevOnlyGatewayProviderEnabled && config.provider === 'airjelly'
        ? ''
        : config.model?.trim() || MemoryConfig.DEFAULT_EMBEDDING_MODEL,
      texts
    )
  }

  parseEmbeddingResponse(payload: unknown): EmbeddingApiResponse {
    if (typeof payload !== 'object' || payload === null) {
      throw new AppError('NETWORK', 'Embedding 响应格式不正确')
    }

    if ('embeddings' in payload) {
      const embeddings = (payload as { embeddings: unknown }).embeddings
      if (!Array.isArray(embeddings)) {
        throw new AppError('NETWORK', 'Embedding 响应缺少 embeddings 数组')
      }

      return {
        data: embeddings.map((embedding) => this.normalizeEmbedding(embedding)),
      }
    }

    if ('embedding' in payload) {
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

  private normalizeEmbedding(embedding: unknown): EmbeddingApiItem {
    if (!this.isNumberArray(embedding)) {
      throw new AppError('NETWORK', 'Embedding 向量格式不正确')
    }

    return { embedding }
  }

  private isNumberArray(value: unknown): value is number[] {
    return (
      Array.isArray(value) &&
      value.every((item) => typeof item === 'number' && Number.isFinite(item))
    )
  }
}

export { EmbeddingApiHelper }
