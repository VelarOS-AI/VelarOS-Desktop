import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { knowledgeTools as rawKnowledgeTools } from './tools/knowledge'
import { memoryTools as rawMemoryTools } from './tools/memory'

export * from './knowledge/domain'
export * from './knowledge/ingestion'
export * from './knowledge/storage'
export { AgentKnowledgeHelper, KnowledgeContext } from './KnowledgeContext'
export * from './memory/curation'
export * from './memory/domain'
export * from './memory/storage'
export * from './shared'
export type { KnowledgeRuntime, MemoryRuntime } from './runtime/Runtime'
export { createKnowledgeRuntime, createMemoryRuntime } from './runtime/Runtime'
export type {
  EmbeddingRequest,
  EmbeddingRequestConfig,
  EmbeddingRequestFactory,
  MemoryConfigStore,
  MemoryDatabaseProvider,
  MemoryHttpClient,
  KnowledgeApi,
  MemoryApi,
  MemoryRuntimeProviders,
  MemoryStoragePathProvider,
  MemorySystemApi,
  MemoryToolContext,
  ToolContext,
  VelaTool,
} from './Types'

export const knowledgeTools = structureToolDescriptionsForCategory(rawKnowledgeTools, 'knowledge')
export const memoryTools = structureToolDescriptionsForCategory(rawMemoryTools, 'memory')
