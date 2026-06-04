import { getModelProviderIdsByAdapterKind } from '@velaros/core/constants/chat'
import { AppError } from '@velaros/core/error'
import type { ChatProviderId } from '@velaros/core/types'

import { AirJellyModelAdapter } from './AirJellyModelAdapter'
import { AnthropicModelAdapter } from './AnthropicModelAdapter'
import { DeepSeekModelAdapter } from './DeepSeekModelAdapter'
import { GoogleModelAdapter } from './GoogleModelAdapter'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import type { ModelAdapter } from './ModelAdapter'
import { OpenAICompatibleModelAdapter } from './OpenAICompatibleModelAdapter'
import { OpenAIModelAdapter } from './OpenAIModelAdapter'
import { Singleton } from '@velaros/core/utils/Singleton'
import { UserJsModelAdapter } from './UserJsModelAdapter'

/**
 * 模型适配器注册表。
 *
 * 不同 provider 的 SDK/API 差异都封装在 ModelAdapter 里；Agent 只通过
 * Registry 按 provider 找到适配器，再创建 language model 或 embedding 请求。
 */
class ModelAdapterRegistry extends Singleton {
  constructor(private readonly adapters: readonly ModelAdapter[]) {
    super()
  }

  /** 判断当前 provider 是否有适配器。 */
  public supportsProvider(provider: ChatProviderId): boolean {
    return this.adapters.some((adapter) => adapter.supports(provider))
  }

  /** 创建 AI SDK LanguageModel factory。 */
  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    // TODO[主链路-36]: provider 差异在这里分发给具体 ModelAdapter；Agent 层只拿到统一的 LanguageModel factory。
    return this.getAdapter(config.provider).createLanguageModelFactory(config)
  }

  /** 创建 embedding 请求；不支持的 provider 会由具体 adapter 抛出可读错误。 */
  public createEmbeddingRequest(
    config: ModelAdapterConfig,
    model: string,
    texts: string[]
  ): EmbeddingRequest {
    return this.getAdapter(config.provider).createEmbeddingRequest(config, model, texts)
  }

  /** 按 provider 查找第一个匹配适配器。 */
  private getAdapter(provider: ChatProviderId): ModelAdapter {
    const adapter = this.adapters.find((candidate) => candidate.supports(provider))
    if (!adapter) {
      throw new AppError('VALIDATION', `未找到 provider 适配器：${provider}`)
    }

    return adapter
  }
}

/** 开发开关开启时才注册 AirJelly gateway adapter。 */
function createDevOnlyModelAdapters(): ModelAdapter[] {
  const providerIds = getModelProviderIdsByAdapterKind('airjelly-gateway')
  if (!providerIds.length) {
    return []
  }

  return [new AirJellyModelAdapter(providerIds)]
}

/** 全局模型适配器注册表，顺序会影响 provider 匹配优先级。 */
export const modelAdapterRegistry = new ModelAdapterRegistry([
  ...createDevOnlyModelAdapters(),
  new AnthropicModelAdapter(getModelProviderIdsByAdapterKind('anthropic-sdk')),
  new GoogleModelAdapter(getModelProviderIdsByAdapterKind('google-sdk')),
  new DeepSeekModelAdapter(getModelProviderIdsByAdapterKind('deepseek-sdk')),
  new OpenAICompatibleModelAdapter(getModelProviderIdsByAdapterKind('openai-compatible')),
  new OpenAIModelAdapter(getModelProviderIdsByAdapterKind('openai-sdk')),
  new UserJsModelAdapter(getModelProviderIdsByAdapterKind('custom-js')),
])
export type { ModelAdapterRegistry }
