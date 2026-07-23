import {
  createMemoryRuntime as createMemoryPackageRuntime,
  type MemoryRuntime,
} from '@velaros/memory'
import { modelAdapterRegistry } from '@velaros/model-runtime'

import type { ConfigStore } from '../config/Store'
import { databaseManager } from '../storage/core/Database'
import type { HttpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'

import { embeddingChatProviderContext } from './EmbeddingChatProviderContext'

/**
 * 创建记忆 runtime。
 *
 * 记忆运行时只暴露统一 MemoryTreeDomain：写入先进入 Evidence，再由 Dream 投影为
 * Concept / Episode / Claim / Relation 与版本化树。
 */
function createMemoryRuntime(configStore: ConfigStore, httpClient: HttpClient): MemoryRuntime {
  return createMemoryPackageRuntime({
    configStore: {
      get store() {
        return configStore.store
      },
      getEmbeddingChatProvider: () => embeddingChatProviderContext.getProvider(),
      isManualEmbeddingAllowed: () => embeddingChatProviderContext.isManualEmbeddingAllowed(),
      isAnswerEmbeddingAllowed: () => embeddingChatProviderContext.isAnswerEmbeddingAllowed(),
    },
    httpClient,
    databaseProvider: () => databaseManager.getInstance(),
    storagePathProvider: storagePathService,
    embeddingRequestFactory: modelAdapterRegistry,
  })
}

export { createMemoryRuntime }
