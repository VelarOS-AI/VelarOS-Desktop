import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { knowledgeTools as rawKnowledgeTools } from './tools/knowledge'
import { memoryTools as rawMemoryTools } from './tools/memory'

export * from './knowledge/domain'
export * from './knowledge/ingestion'
export * from './knowledge/storage'
export { AgentKnowledgeHelper, KnowledgeContext } from './KnowledgeContext'
export * from './memory/storage'
export * from './memory-tree'
export { MemoryTreeDomain as MemoryDomain } from './memory-tree'
export type { KnowledgeRuntime, MemoryRuntime } from './runtime/Runtime'
export { createKnowledgeRuntime, createMemoryRuntime } from './runtime/Runtime'
export * from './shared'
export type {
  EmbeddingRequest,
  EmbeddingRequestConfig,
  EmbeddingRequestFactory,
  KnowledgeApi,
  MemoryApi,
  MemoryConfigStore,
  MemoryDatabaseProvider,
  MemoryHttpClient,
  MemoryRuntimeProviders,
  MemoryStoragePathProvider,
  MemorySystemApi,
  MemoryToolContext,
  ToolContext,
  VelaTool,
} from './Types'

export const knowledgeTools = structureToolDescriptionsForCategory(rawKnowledgeTools, 'knowledge')
export const memoryTools = structureToolDescriptionsForCategory(rawMemoryTools, 'memory')
