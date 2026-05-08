import {
  MemoryDomainService,
  MemoryMaintenanceService,
  MemoryMutationService,
  MemoryQueryService,
} from '../../domain/memory'
import { EmbeddingService } from '../../storage/memory/EmbeddingService'
import { MemoryRepository } from '../../storage/memory/MemoryRepository'
import { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import { EmbeddingApiHelper } from '../../storage/memory/utils/EmbeddingApiHelper'
import { MemoryRepositoryHelper } from '../../storage/memory/utils/MemoryRepositoryHelper'
import { MemoryVectorHelper } from '../../storage/memory/utils/MemoryVectorHelper'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { HttpClient } from '../../storage/core/HttpClient'
import type { MemoryRuntime } from './MainProcessRuntimeTypes'

/**
 * 创建记忆 runtime。
 *
 * 记忆系统由两部分组成：Repository 保存原始记录，VectorStore 保存语义向量。
 * Mutation/Query/Maintenance 三个领域服务共享这两类存储和同一个 embedding 服务。
 */
function createMemoryRuntime(configStore: ConfigStore, httpClient: HttpClient): MemoryRuntime {
  // Helper 保持无状态，便于 Repository/VectorStore 复用解析、schema 和向量工具逻辑。
  const memoryRepositoryHelper = new MemoryRepositoryHelper()
  const memoryVectorHelper = new MemoryVectorHelper()
  const embeddingApiHelper = new EmbeddingApiHelper()
  const memoryRepository = new MemoryRepository(memoryRepositoryHelper)
  const memoryVectorStore = new MemoryVectorStore(memoryVectorHelper)
  const embeddingService = new EmbeddingService(embeddingApiHelper, configStore, httpClient)
  const memoryMutationService = new MemoryMutationService(
    memoryRepository,
    embeddingService,
    memoryVectorStore
  )
  const memoryQueryService = new MemoryQueryService(
    memoryRepository,
    embeddingService,
    memoryVectorStore
  )
  const memoryMaintenanceService = new MemoryMaintenanceService(
    memoryRepository,
    memoryMutationService,
    memoryVectorStore,
    embeddingService
  )

  // 返回 vectorStore 是为了让需要直接释放/检查索引的上层可以访问它。
  return {
    memoryDomainService: new MemoryDomainService(
      memoryMutationService,
      memoryQueryService,
      memoryMaintenanceService
    ),
    memoryVectorStore,
  }
}

export { createMemoryRuntime }
