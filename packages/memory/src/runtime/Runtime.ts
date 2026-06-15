import {
  KnowledgeChunkBuilder,
  KnowledgeDomain,
  KnowledgeIngestion,
  KnowledgeMaintenance,
  KnowledgeMutation,
  KnowledgeQuery,
} from '../knowledge/domain'
import { KnowledgeWorkspace } from '../knowledge/ingestion'
import {
  KnowledgeRepo,
  KnowledgeRows,
  KnowledgeVectorQuery,
  KnowledgeVectors,
} from '../knowledge/storage'
import {
  MemoryDomain,
  MemoryMaintenance,
  MemoryMutation,
  MemoryQuery,
} from '../memory/domain'
import {
  EmbeddingApi,
  Embeddings,
  MemoryRepo,
  MemoryRows,
  MemoryVectorQuery,
  MemoryVectors,
} from '../memory/storage'
import type { MemoryRuntimeProviders } from '../Types'

interface MemoryRuntime {
  memoryDomainService: MemoryDomain
  memoryVectors: MemoryVectors
  embeddingService: Embeddings
}

interface KnowledgeRuntime {
  knowledgeDomainService: KnowledgeDomain
  knowledgeVectors: KnowledgeVectors
}

function createEmbeddingService(providers: MemoryRuntimeProviders): Embeddings {
  return new Embeddings(
    new EmbeddingApi(providers.embeddingRequestFactory),
    providers.configStore,
    providers.httpClient
  )
}

function createMemoryRuntime(providers: MemoryRuntimeProviders): MemoryRuntime {
  const memoryRows = new MemoryRows()
  const memoryVectorQuery = new MemoryVectorQuery()
  const memoryRepo = new MemoryRepo(memoryRows, providers.databaseProvider)
  const memoryVectors = new MemoryVectors(memoryVectorQuery, providers.storagePathProvider)
  const embeddingService = createEmbeddingService(providers)
  const memoryMutationService = new MemoryMutation(memoryRepo, embeddingService, memoryVectors)
  const memoryQueryService = new MemoryQuery(memoryRepo, embeddingService, memoryVectors)
  const memoryMaintenanceService = new MemoryMaintenance(
    memoryRepo,
    memoryMutationService,
    memoryVectors,
    embeddingService
  )

  return {
    memoryDomainService: new MemoryDomain(
      memoryMutationService,
      memoryQueryService,
      memoryMaintenanceService
    ),
    memoryVectors,
    embeddingService,
  }
}

function createKnowledgeRuntime(providers: MemoryRuntimeProviders): KnowledgeRuntime {
  const repositoryHelper = new KnowledgeRows()
  const vectorHelper = new KnowledgeVectorQuery()
  const embeddingService = createEmbeddingService(providers)
  const repository = new KnowledgeRepo(repositoryHelper, providers.databaseProvider)
  const knowledgeVectors = new KnowledgeVectors(vectorHelper, providers.storagePathProvider)
  const mutationService = new KnowledgeMutation(
    repository,
    embeddingService,
    knowledgeVectors,
    new KnowledgeChunkBuilder()
  )
  const ingestionService = new KnowledgeIngestion(
    repository,
    new KnowledgeWorkspace(providers.codeIntelligence),
    mutationService
  )
  const maintenanceService = new KnowledgeMaintenance(
    repository,
    mutationService,
    knowledgeVectors
  )

  return {
    knowledgeDomainService: new KnowledgeDomain(
      ingestionService,
      new KnowledgeQuery(repository, embeddingService, knowledgeVectors),
      maintenanceService,
      knowledgeVectors
    ),
    knowledgeVectors,
  }
}

export { createKnowledgeRuntime, createMemoryRuntime }
export type { KnowledgeRuntime, MemoryRuntime }
