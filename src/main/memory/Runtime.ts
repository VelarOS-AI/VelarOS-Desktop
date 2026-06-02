import {
  createMemoryRuntime as createMemoryKnowledgeRuntime,
  type MemoryRuntime,
} from '@velaros/memory-knowledge'
import { modelAdapterRegistry } from '@velaros/model-runtime'

import type { ConfigStore } from '../config/Store'
import { databaseManager } from '../storage/core/Database'
import type { HttpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'

import { embeddingChatProviderContext } from './EmbeddingChatProviderContext'

/**
 * 创建记忆 runtime。
 *
 * 记忆系统由两部分组成：Repository 保存原始记录，VectorStore 保存语义向量。
 * Mutation/Query/Maintenance 三个领域服务共享这两类存储和同一个 embedding 服务。
 */
function createMemoryRuntime(configStore: ConfigStore, httpClient: HttpClient): MemoryRuntime {
  return createMemoryKnowledgeRuntime({
    configStore: {
      get store() {
        return configStore.store
      },
      getEmbeddingChatProvider: () => embeddingChatProviderContext.getProvider(),
      isManualEmbeddingAllowed: () => embeddingChatProviderContext.isManualEmbeddingAllowed(),
      isAnswerEmbeddingAllowed: () => embeddingChatProviderContext.isAnswerEmbeddingAllowed(),
    },
    httpClient,
    databaseProvider: databaseManager,
    storagePathProvider: storagePathService,
    embeddingRequestFactory: modelAdapterRegistry,
  })
}

export { createMemoryRuntime }
