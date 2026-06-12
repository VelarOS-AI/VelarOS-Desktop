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
  SessionLineageContext,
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
  isManualEmbeddingAllowed?: () => boolean
  isAnswerEmbeddingAllowed?: () => boolean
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

import type {
  CodeFileNodeRequest,
  CodeNode,
  CodeNodeRequest,
  CodeNodeSearchRequest,
  CodeRelevantContextRequest,
  CodeSearchResult,
  CodeSubgraph,
} from '@velaros/core/types'

/** 由主进程注入的代码智能 API（包内不依赖 main）。 */
export interface MemoryKnowledgeCodeIntelligenceApi {
  readonly available: boolean
  /** 项目是否已被 Workbench 激活；未激活时知识库代码候选回退文件系统扫描。 */
  isProjectEnabled: (projectRoot: string) => boolean
  searchNodes: (input: CodeNodeSearchRequest) => Promise<CodeSearchResult[]>
  getNodesInFile: (input: CodeFileNodeRequest) => Promise<CodeNode[]>
  findRelevantContext: (input: CodeRelevantContextRequest) => Promise<CodeSubgraph>
  getCodeForNode: (input: CodeNodeRequest) => Promise<Nullable<string>>
}

export interface MemoryKnowledgeRuntimeProviders {
  configStore: MemoryKnowledgeConfigStore
  httpClient: MemoryKnowledgeHttpClient
  databaseProvider: MemoryKnowledgeDatabaseProvider
  storagePathProvider: MemoryKnowledgeStoragePathProvider
  embeddingRequestFactory: EmbeddingRequestFactory
  codeIntelligence?: MemoryKnowledgeCodeIntelligenceApi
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
  sessionLineage?: LooseOptional<SessionLineageContext>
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
