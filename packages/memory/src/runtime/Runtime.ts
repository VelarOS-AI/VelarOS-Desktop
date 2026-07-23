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
import { EmbeddingApi, Embeddings } from '../memory/storage'
import { MemoryTreeDomain, MemoryTreeRepository } from '../memory-tree'
import type { KnowledgeRuntimeProviders, MemoryTreeRuntimeProviders } from '../Types'

interface MemoryRuntime {
  memoryDomainService: MemoryTreeDomain
}

interface KnowledgeRuntime {
  knowledgeDomainService: KnowledgeDomain
  knowledgeVectors: KnowledgeVectors
}

function createEmbeddingService(providers: KnowledgeRuntimeProviders): Embeddings {
  return new Embeddings(
    new EmbeddingApi(providers.embeddingRequestFactory),
    providers.configStore,
    providers.httpClient
  )
}

function createMemoryRuntime(providers: MemoryTreeRuntimeProviders): MemoryRuntime {
  return {
    memoryDomainService: new MemoryTreeDomain(new MemoryTreeRepository(providers.databaseProvider)),
  }
}

function createKnowledgeRuntime(providers: KnowledgeRuntimeProviders): KnowledgeRuntime {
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
