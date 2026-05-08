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
  httpClient: HttpClient
): KnowledgeRuntime {
  // Repository 保存知识元数据和片段，VectorStore 保存检索用向量。
  const repositoryHelper = new KnowledgeRepositoryHelper()
  const vectorHelper = new KnowledgeVectorHelper()
  const embeddingApiHelper = new EmbeddingApiHelper()
  const embeddingService = new EmbeddingService(embeddingApiHelper, configStore, httpClient)
  const repository = new KnowledgeRepository(repositoryHelper)
  const knowledgeVectorStore = new KnowledgeVectorStore(vectorHelper)
  const mutationService = new KnowledgeMutationService(
    repository,
    embeddingService,
    knowledgeVectorStore,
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
    knowledgeVectorStore
  )

  // DomainService 是外部唯一入口，避免 Service/Tool 绕开维护策略直接改索引。
  return {
    knowledgeDomainService: new KnowledgeDomainService(
      ingestionService,
      new KnowledgeQueryService(repository, embeddingService, knowledgeVectorStore),
      maintenanceService,
      knowledgeVectorStore
    ),
    knowledgeVectorStore,
  }
}

export { createKnowledgeRuntime }
