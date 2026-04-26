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

function createMemoryRuntime(configStore: ConfigStore, httpClient: HttpClient): MemoryRuntime {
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
