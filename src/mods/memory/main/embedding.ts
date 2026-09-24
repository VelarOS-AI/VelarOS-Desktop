import { embeddingChatProviderContext } from './EmbeddingChatProviderContext'
import { isTrue } from '@velaros-ai/core'
import type {
  EmbeddingRequestFactory,
  KnowledgeEmbeddingRuntime,
} from '@velaros-ai/memory/knowledge'
import type {
  ChatProviderId,
  ModelAdapterRegistryApi,
  ModelProviderCollectionApi,
} from '@velaros-ai/model'
import type { ConfigStoreApi } from '@main/platform/application/state/ConfigStore'

interface MemoryEmbeddingAvailability {
  /** Velar 向量能力跟随 Cloud 的逐账号授权；未授权时按“未配置”处理。 */
  isManagedModelAvailable?: () => boolean
}

/**
 * 宿主唯一的**嵌入运行时解析**（provider / model / 凭据 / 是否可用）。
 *
 * 记忆的派生向量索引复用它而不是另开一份配置：BYOK 的钥匙、地址与向量模型只该有一处真相，
 * 两份配置面意味着用户改了一处、另一处悄悄用着旧模型——而向量空间不可混算。
 */
function resolveMemoryEmbeddingRuntime(
  configStore: ConfigStoreApi,
  providerCollection: ModelProviderCollectionApi,
  options: MemoryEmbeddingAvailability = {}
): KnowledgeEmbeddingRuntime {
  const store = configStore.store
  const target = store.system.memoryEmbedding.provider
  const provider =
    target === 'auto' || target === 'chat-config'
      ? (embeddingChatProviderContext.getProvider() ?? store.chat.provider)
      : target
  const runtime = providerCollection.findRuntimeConfig(
    store.system.providerRuntimeConfigs,
    provider
  )
  const requestedModel = store.system.memoryEmbedding.model.trim()
  const model = requestedModel || providerCollection.defaultEmbeddingModel(provider)

  return {
    provider,
    model,
    apiKey: runtime?.apiKey ?? '',
    baseURL: runtime?.baseURL ?? '',
    configured:
      !!runtime &&
      provider !== 'velar-dev' &&
      providerCollection.isRuntimeConfigured({
        runtimeConfig: runtime,
        providerRuntimeConfigs: store.system.providerRuntimeConfigs,
        env: process.env,
      }) &&
      credentialMatchesProvider(provider, runtime.apiKey, runtime.baseURL) &&
      (provider !== 'velaros' || isTrue(options.isManagedModelAvailable?.())),
    providerLabel: providerCollection.requireOperationalManifest(provider).label,
  }
}

function credentialMatchesProvider(
  provider: ChatProviderId,
  apiKey: string,
  baseURL: string
): boolean {
  if (provider !== 'openai') return true
  if (baseURL.trim().replace(/\/+$/u, '') !== 'https://api.openai.com/v1') return true
  const token = apiKey.trim()
  return !(
    token.startsWith('eyJ') || /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(token)
  )
}

function createMemoryEmbeddingRequestFactory(
  modelAdapterRegistry: ModelAdapterRegistryApi
): EmbeddingRequestFactory {
  return {
    createEmbeddingRequest: (config, model, texts) =>
      modelAdapterRegistry.createEmbeddingRequest(
        {
          ...config,
          provider: config.provider as ChatProviderId,
        },
        model,
        texts
      ),
  }
}

export { createMemoryEmbeddingRequestFactory, resolveMemoryEmbeddingRuntime }
