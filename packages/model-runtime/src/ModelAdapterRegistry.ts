import { AppError } from '@velaros/core/error'
import { DevOnlyGatewayProviderEnabled } from '@velaros/core/constants/features'
import { DirectOpenAICompatibleProviderIds } from '@velaros/core/constants/modelCatalog'
import type { ChatProviderId } from '@velaros/core/types'
import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import type { ModelAdapter } from './ModelAdapter'
import { AirJellyModelAdapter } from './AirJellyModelAdapter'
import { AnthropicModelAdapter } from './AnthropicModelAdapter'
import { DeepSeekModelAdapter } from './DeepSeekModelAdapter'
import { GoogleModelAdapter } from './GoogleModelAdapter'
import { OpenAICompatibleModelAdapter } from './OpenAICompatibleModelAdapter'
import { OpenAIModelAdapter } from './OpenAIModelAdapter'
import { Singleton } from './Singleton'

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
  supportsProvider(provider: ChatProviderId): boolean {
    return this.adapters.some((adapter) => adapter.supports(provider))
  }

  /** 创建 AI SDK LanguageModel factory。 */
  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    // TODO[主链路-36]: provider 差异在这里分发给具体 ModelAdapter；Agent 层只拿到统一的 LanguageModel factory。
    return this.getAdapter(config.provider).createLanguageModelFactory(config)
  }

  /** 创建 embedding 请求；不支持的 provider 会由具体 adapter 抛出可读错误。 */
  createEmbeddingRequest(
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
  if (!DevOnlyGatewayProviderEnabled) {
    return []
  }

  return [new AirJellyModelAdapter()]
}

/** 全局模型适配器注册表，顺序会影响 provider 匹配优先级。 */
export const modelAdapterRegistry = new ModelAdapterRegistry([
  ...createDevOnlyModelAdapters(),
  new AnthropicModelAdapter(),
  new GoogleModelAdapter(),
  new DeepSeekModelAdapter(),
  new OpenAICompatibleModelAdapter(DirectOpenAICompatibleProviderIds),
  new OpenAIModelAdapter(['openrouter', 'openai']),
])
export type { ModelAdapterRegistry }
