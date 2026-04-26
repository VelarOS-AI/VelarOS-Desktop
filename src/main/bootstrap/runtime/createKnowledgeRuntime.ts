import {
  KnowledgeDomainService,
  KnowledgeIngestionService,
  KnowledgeMaintenanceService,
  KnowledgeMutationService,
  KnowledgeQueryService,
} from '../../domain/knowledge'
import { EmbeddingService } from '../../storage/memory/EmbeddingService'
import { EmbeddingApiHelper } from '../../storage/memory/utils/EmbeddingApiHelper'
import { KnowledgeChunkBuilder } from '../../storage/knowledge/KnowledgeChunkBuilder'
import { KnowledgeRepository } from '../../storage/knowledge/KnowledgeRepository'
import { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import { KnowledgeWorkspaceStore } from '../../storage/knowledge/KnowledgeWorkspaceStore'
import { KnowledgeRepositoryHelper } from '../../storage/knowledge/utils/KnowledgeRepositoryHelper'
import { KnowledgeVectorHelper } from '../../storage/knowledge/utils/KnowledgeVectorHelper'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { HttpClient } from '../../storage/core/HttpClient'
import type { KnowledgeRuntime } from './MainProcessRuntimeTypes'

function createKnowledgeRuntime(configStore: ConfigStore, httpClient: HttpClient): KnowledgeRuntime {
  const repositoryHelper = new KnowledgeRepositoryHelper()
  const vectorHelper = new KnowledgeVectorHelper()
  const embeddingApiHelper = new EmbeddingApiHelper()
  const embeddingService = new EmbeddingService(embeddingApiHelper, configStore, httpClient)
  const repository = new KnowledgeRepository(repositoryHelper)
  const vectorStore = new KnowledgeVectorStore(vectorHelper)
  const mutationService = new KnowledgeMutationService(
    repository,
    embeddingService,
    vectorStore,
    new KnowledgeChunkBuilder()
  )
  const ingestionService = new KnowledgeIngestionService(
    repository,
    new KnowledgeWorkspaceStore(),
    mutationService
  )
  const maintenanceService = new KnowledgeMaintenanceService(
    repository,
    mutationService,
    vectorStore
  )

  return {
    knowledgeDomainService: new KnowledgeDomainService(
      ingestionService,
      new KnowledgeQueryService(repository, embeddingService, vectorStore),
      maintenanceService,
      vectorStore
    ),
    knowledgeVectorStore: vectorStore,
  }
}

export { createKnowledgeRuntime }
