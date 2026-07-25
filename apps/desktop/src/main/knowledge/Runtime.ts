import {
  createKnowledgeRuntime as createKnowledgePackageRuntime,
  type KnowledgeRuntime,
} from '@velaros-ai/knowledge'
import type { ModelAdapterRegistry } from '@velaros-ai/model-runtime'

import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import type { ConfigStore } from '../config/Store'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'
import { databaseManager } from '../storage/core/Database'
import type { HttpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'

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
  modelAdapterRegistry: ModelAdapterRegistry
): KnowledgeRuntime {
  return createKnowledgePackageRuntime({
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
    codeIntelligence: codeIntelligenceService,
  })
}

export { createKnowledgeRuntime }
