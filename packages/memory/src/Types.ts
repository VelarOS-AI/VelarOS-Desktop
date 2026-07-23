import type BetterSqlite3 from 'better-sqlite3'

import type { MemoryScopeId } from '@velaros/core/memory/memoryScope'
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
  SessionLineageContext,
  SystemOverview,
  ToolPermission,
} from '@velaros/core/types'

import type {
  MemoryCaptureResult,
  MemoryDreamRunOptions,
  MemoryDreamRunResult,
  MemoryEvidenceEligibilityResult,
  MemoryEvidenceEligibilityState,
  MemoryEvidenceInput,
  MemoryForgetResult,
  MemoryRecallItem,
  MemoryRecallOptions,
  MemorySourceEligibilityResult,
  MemoryTreeDiagnostics,
  MemoryTreeIntegrityReport,
  MemoryTreeState,
} from './memory-tree/Types'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/**
 * 数据库端口：返回宿主已打开的共享 SQLite 连接。
 *
 * 记忆库本代际不自开库——宿主（或将来 kernel-data）构造时注入连接解析器，包内不再
 * 持有 `getInstance` 静态单例脐带。窄到只有「拿到连接」一件事，惰性调用保留原开库时机。
 */
export type MemoryDatabaseProvider = () => SQLiteDatabase

export interface MemoryStoragePathProvider {
  getLanceDatabasePath: () => string
}

export interface MemoryConfigStore {
  getEmbeddingChatProvider?: () => Nullable<ChatProviderId>
  isManualEmbeddingAllowed?: () => boolean
  isAnswerEmbeddingAllowed?: () => boolean
  readonly store: {
    readonly system: {
      readonly knowledgeEmbedding: {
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

export interface MemoryHttpClient {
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
export interface KnowledgeCodeIntelligenceApi {
  readonly available: boolean
  /** 项目是否已被 Workbench 激活；未激活时知识库代码候选回退文件系统扫描。 */
  isProjectEnabled: (projectRoot: string) => boolean
  searchNodes: (input: CodeNodeSearchRequest) => Promise<CodeSearchResult[]>
  getNodesInFile: (input: CodeFileNodeRequest) => Promise<CodeNode[]>
  findRelevantContext: (input: CodeRelevantContextRequest) => Promise<CodeSubgraph>
  getCodeForNode: (input: CodeNodeRequest) => Promise<Nullable<string>>
}

export interface MemoryRuntimeProviders {
  configStore: MemoryConfigStore
  httpClient: MemoryHttpClient
  databaseProvider: MemoryDatabaseProvider
  storagePathProvider: MemoryStoragePathProvider
  embeddingRequestFactory: EmbeddingRequestFactory
  codeIntelligence?: KnowledgeCodeIntelligenceApi
}

export interface MemoryApi {
  captureEvidence: (input: MemoryEvidenceInput) => Promise<MemoryCaptureResult> | MemoryCaptureResult
  recall: (
    query: string,
    options?: MemoryRecallOptions
  ) => Promise<MemoryRecallItem[]> | MemoryRecallItem[]
  getClaim: (claimId: string) => Promise<Nullable<MemoryRecallItem>> | Nullable<MemoryRecallItem>
  getTreeState: () => Promise<MemoryTreeState> | MemoryTreeState
  getTreeStateAtVersion: (version: number) => Promise<MemoryTreeState> | MemoryTreeState
  verifyTreeIntegrity: () => Promise<MemoryTreeIntegrityReport> | MemoryTreeIntegrityReport
  getDiagnostics: () => Promise<MemoryTreeDiagnostics> | MemoryTreeDiagnostics
  runDream: (
    options: MemoryDreamRunOptions
  ) => Promise<MemoryDreamRunResult> | MemoryDreamRunResult
  forgetClaim: (claimId: string) => Promise<MemoryForgetResult> | MemoryForgetResult
  setEvidenceEligibility: (
    evidenceId: string,
    state: MemoryEvidenceEligibilityState
  ) => Promise<MemoryEvidenceEligibilityResult> | MemoryEvidenceEligibilityResult
  setSessionEvidenceEligibility: (
    sessionId: string,
    state: MemoryEvidenceEligibilityState
  ) => Promise<MemorySourceEligibilityResult> | MemorySourceEligibilityResult
}

export interface KnowledgeApi {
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

export interface MemorySystemApi {
  getOverview: () => Promise<SystemOverview> | SystemOverview
}

export interface MemoryToolContext {
  abortSignal: AbortSignal
  sessionId: string
  /** 当前空间派生的记忆作用域 id（project:<root> / site:<origin> / system）；缺省按 system 池处理。 */
  memoryScope?: LooseOptional<MemoryScopeId>
  sessionLineage?: LooseOptional<SessionLineageContext>
  memory: MemoryApi
  knowledge: KnowledgeApi
  system: MemorySystemApi
}

export type ToolContext = MemoryToolContext

export type VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> =
  ToolContractRuntimeSpec<TInput, MemoryToolContext, unknown, ToolPermission>

export type DefineMemoryToolInput<
  TInput extends Record<string, unknown> = Record<string, unknown>,
> = DefineToolRuntimeSpecInput<TInput, MemoryToolContext, unknown, ToolPermission> & {
  category: 'memory' | 'knowledge'
}

export function defineMemoryTool<TInput extends Record<string, unknown>>(
  input: DefineMemoryToolInput<TInput>
): VelaTool<TInput> {
  return defineToolRuntimeSpec(input)
}
