import {
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  resolveChatBaseURL,
} from '@shared/constants/chat'
import { AppError } from '@shared/error'
import type { ChatConfig, ChatProviderId, ModelRequestOptions } from '@shared/types'
import type { LanguageModel } from 'ai'

export interface ModelAdapterConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
}

export interface EmbeddingRequest {
  url: string
  headers: Record<string, string>
  body?: unknown
  execute?: () => Promise<unknown>
}

export type LanguageModelFactory = (modelId: string, options?: ModelRequestOptions) => LanguageModel

abstract class ModelAdapter {
  constructor(private readonly providerIds: readonly ChatProviderId[]) {}

  supports(provider: ChatProviderId): boolean {
    return this.providerIds.includes(provider)
  }

  abstract createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory

  createEmbeddingRequest(
    config: ModelAdapterConfig,
    model: string,
    texts: string[]
  ): EmbeddingRequest {
    throw new AppError(
      'VALIDATION',
      `${config.provider} 当前未接入 embedding 适配，记忆会回退为文本检索`
    )
  }

  protected resolveApiKey(config: ModelAdapterConfig): string {
    if (!config.apiKey.isBlank) {
      return config.apiKey
    }

    const envName = getChatProviderApiKeyEnv(config.provider)
    return envName ? process.env[envName] || '' : ''
  }

  protected requireApiKey(config: ModelAdapterConfig): string {
    const apiKey = this.resolveApiKey(config)
    if (!apiKey.isBlank) {
      return apiKey
    }

    const preset = getChatProviderPreset(config.provider)
    if (preset.apiKeyOptional) {
      return ''
    }

    throw new AppError(
      'VALIDATION',
      `${preset.label} 的 API Key 未配置，请到 Settings > AI Model 中补充。`
    )
  }

  protected resolveBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string {
    return resolveChatBaseURL(config)
  }
}

export type { ChatProviderId }
export { ModelAdapter }
