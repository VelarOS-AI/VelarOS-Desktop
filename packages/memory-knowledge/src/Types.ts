import type BetterSqlite3 from 'better-sqlite3'

import {
  defineToolRuntimeSpec,
  type DefineToolRuntimeSpecInput,
  type ToolContractRuntimeSpec,
} from '@velaros/core/tool-contract'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  SystemOverview,
  ToolPermission,
} from '@velaros/core/types'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

export interface MemoryKnowledgeDatabaseProvider {
  getInstance: () => SQLiteDatabase
}

export interface MemoryKnowledgeStoragePathProvider {
  getLanceDatabasePath: () => string
}

export interface MemoryKnowledgeConfigStore {
  getEmbeddingChatProvider?: () => Nullable<ChatProviderId>
  readonly store: {
    readonly system: {
      readonly memoryEmbedding: {
        readonly provider: EmbeddingProviderTarget
        readonly model: string
      }
      readonly providerRuntimeConfigs: AgentProviderRuntimeConfig[]
    }
    readonly chat: {
      readonly provider: ChatProviderId
    }
  }
}

export interface MemoryKnowledgeHttpClient {
  postJson: <TResponse>(
    url: string,
    options?: {
      headers?: Record<string, string>
      body?: unknown
      timeoutMs?: number
      errorContext?: string
    }
  ) => Promise<TResponse>
}

export interface EmbeddingRequest {
  url: string
  headers: Record<string, string>
  body?: unknown
  execute?: () => Promise<unknown>
}

export interface EmbeddingRequestConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
}

export interface EmbeddingRequestFactory {
  createEmbeddingRequest: (
    config: EmbeddingRequestConfig,
    model: string,
    texts: string[]
  ) => EmbeddingRequest
}

export interface MemoryKnowledgeRuntimeProviders {
  configStore: MemoryKnowledgeConfigStore
  httpClient: MemoryKnowledgeHttpClient
  databaseProvider: MemoryKnowledgeDatabaseProvider
  storagePathProvider: MemoryKnowledgeStoragePathProvider
  embeddingRequestFactory: EmbeddingRequestFactory
}

export interface MemoryKnowledgeMemoryApi {
  upsertMemory: (input: MemoryUpsertInput) => Promise<MemoryRecord>
  getMemory: (id: string) => Promise<MemoryRecord>
  listMemories: (options?: MemoryListOptions) => Promise<MemoryRecord[]>
  searchMemories: (query: string, options?: MemorySearchOptions) => Promise<MemorySearchResult[]>
  setMemoryArchived: (id: string, archived: boolean) => Promise<MemoryRecord>
}

export interface MemoryKnowledgeKnowledgeApi {
  getDiagnostics: () => Promise<KnowledgeDiagnostics>
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<KnowledgeReindexResult>
  ensureWorkspaceSynced: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<KnowledgeWorkspaceSyncResult>
  searchKnowledge: (
    query: string,
    options: KnowledgeSearchOptions
  ) => Promise<KnowledgeSearchResult[]>
}

export interface MemoryKnowledgeSystemApi {
  getOverview: () => SystemOverview
}

export interface MemoryKnowledgeToolContext {
  abortSignal: AbortSignal
  sessionId: string
  memory: MemoryKnowledgeMemoryApi
  knowledge: MemoryKnowledgeKnowledgeApi
  system: MemoryKnowledgeSystemApi
}

export type ToolContext = MemoryKnowledgeToolContext

export type VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> =
  ToolContractRuntimeSpec<TInput, MemoryKnowledgeToolContext, unknown, ToolPermission>

export type DefineMemoryKnowledgeToolInput<
  TInput extends Record<string, unknown> = Record<string, unknown>,
> = DefineToolRuntimeSpecInput<TInput, MemoryKnowledgeToolContext, unknown, ToolPermission> & {
  category: 'memory' | 'knowledge'
}

export function defineMemoryKnowledgeTool<TInput extends Record<string, unknown>>(
  input: DefineMemoryKnowledgeToolInput<TInput>
): VelaTool<TInput> {
  return defineToolRuntimeSpec(input)
}
