import { embeddingChatProviderContext } from '@mods/memory/main/EmbeddingChatProviderContext'
import { codeIntelligenceService } from '@mods/project/main/code/Runtime'
import {
  createKnowledgeRuntime as createKnowledgePackageRuntime,
  type EmbeddingRequestFactory,
  type KnowledgeEmbeddingRuntime,
  type KnowledgeRuntime,
} from '@velaros-ai/memory/knowledge'
import {
  type ChatProviderId,
  type ModelAdapterRegistryPort,
  type ModelProviderCollection,
  resolveDefaultEmbeddingModelForProvider,
} from '@velaros-ai/model'

import type { ConfigStore } from '../config/Store'
import { databaseManager } from '../storage/core/Database'
import type { HttpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'

import { loadOptionalLanceDb } from './LanceDbPlatformAdapter'

/**
 * 创建知识库 runtime。
 *
 * 知识和记忆都使用 embedding，但知识多了 workspace ingestion 和 chunk 切分：
 * - MutationService 写入知识片段和向量。
 * - IngestionService 从工作区读取文件并批量写入。
 * - QueryService 做语义检索。
 * - MaintenanceService 负责启动恢复和索引维护。
 */
function createKnowledgeRuntime(
  configStore: ConfigStore,
  httpClient: HttpClient,
  modelAdapterRegistry: ModelAdapterRegistryPort,
  providerCollection: ModelProviderCollection,
  options: KnowledgeEmbeddingAvailability = {}
): KnowledgeRuntime {
  return createKnowledgePackageRuntime({
    embeddingConfig: {
      resolveEmbeddingRuntime: () =>
        resolveKnowledgeEmbeddingRuntime(configStore, providerCollection, options),
      isManualEmbeddingAllowed: () => embeddingChatProviderContext.isManualEmbeddingAllowed(),
      isAnswerEmbeddingAllowed: () => embeddingChatProviderContext.isAnswerEmbeddingAllowed(),
    },
    httpClient,
    databaseProvider: () => databaseManager.getInstance(),
    storagePathProvider: storagePathService,
    loadLanceDb: loadOptionalLanceDb,
    embeddingRequestFactory: createKnowledgeEmbeddingRequestFactory(modelAdapterRegistry),
    codeIntelligence: codeIntelligenceService,
  } as Parameters<typeof createKnowledgePackageRuntime>[0] & {
    loadLanceDb: typeof loadOptionalLanceDb
  })
}

interface KnowledgeEmbeddingAvailability {
  /** Velar 向量能力跟随 Cloud 的逐账号授权；未授权时按“未配置”处理。 */
  isManagedModelAvailable?: () => boolean
}

/**
 * 宿主唯一的**嵌入运行时解析**（provider / model / 凭据 / 是否可用）。
 *
 * 记忆的派生向量索引复用它而不是另开一份配置：BYOK 的钥匙、地址与向量模型只该有一处真相，
 * 两份配置面意味着用户改了一处、另一处悄悄用着旧模型——而向量空间不可混算。
 */
function resolveKnowledgeEmbeddingRuntime(
  configStore: ConfigStore,
  providerCollection: ModelProviderCollection,
  options: KnowledgeEmbeddingAvailability = {}
): KnowledgeEmbeddingRuntime {
  const store = configStore.store
  const target = store.system.knowledgeEmbedding.provider
  const provider =
    target === 'auto' || target === 'chat-config'
      ? (embeddingChatProviderContext.getProvider() ?? store.chat.provider)
      : target
  const runtime = providerCollection.findRuntimeConfig(
    store.system.providerRuntimeConfigs,
    provider
  )
  const requestedModel = store.system.knowledgeEmbedding.model.trim()
  const model =
    requestedModel || resolveDefaultEmbeddingModelForProvider(providerCollection, provider)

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
      (provider !== 'velar' || options.isManagedModelAvailable?.() === true),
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

function createKnowledgeEmbeddingRequestFactory(
  modelAdapterRegistry: ModelAdapterRegistryPort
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

export {
  createKnowledgeEmbeddingRequestFactory,
  createKnowledgeRuntime,
  resolveKnowledgeEmbeddingRuntime,
}
