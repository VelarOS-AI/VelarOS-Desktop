import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { knowledgeTools as rawKnowledgeTools } from './KnowledgeTools'
import { memoryTools as rawMemoryTools } from './MemoryTools'
import { memoryRecallTools as rawMemoryRecallTools } from './RecallTools'

export * from './knowledge/domain'
export * from './knowledge/storage'
export { AgentKnowledgeHelper, KnowledgeContext } from './KnowledgeContext'
export * from './memory/domain'
export * from './memory/storage'
export type { KnowledgeRuntime, MemoryRuntime } from './Runtime'
export { createKnowledgeRuntime, createMemoryRuntime } from './Runtime'
export type {
  EmbeddingRequest,
  EmbeddingRequestConfig,
  EmbeddingRequestFactory,
  MemoryKnowledgeConfigStore,
  MemoryKnowledgeDatabaseProvider,
  MemoryKnowledgeHttpClient,
  MemoryKnowledgeKnowledgeApi,
  MemoryKnowledgeMemoryApi,
  MemoryKnowledgeRuntimeProviders,
  MemoryKnowledgeStoragePathProvider,
  MemoryKnowledgeSystemApi,
  MemoryKnowledgeToolContext,
  ToolContext,
  VelaTool,
} from './Types'

export const knowledgeTools = structureToolDescriptionsForCategory(rawKnowledgeTools, 'knowledge')
export const memoryTools = structureToolDescriptionsForCategory(rawMemoryTools, 'memory')
export const memoryRecallTools = structureToolDescriptionsForCategory(
  rawMemoryRecallTools,
  'memory'
)
