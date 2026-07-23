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

/**
 * 知识/嵌入域配置端口。
 *
 * `knowledgeEmbedding` 与 `providerRuntimeConfigs` 形状是 embedding/knowledge 检索的需求
 * （解析 embedding provider 的模型与 apiKey/baseURL）；**记忆树本体不消费任何配置**，只认
 * databaseProvider。按域劈开后此契约归 knowledge 侧（本代际暂留原包），记忆树 runtime 不再被迫
 * 携带这层 embedding 配置。
 */
export interface KnowledgeEmbeddingConfigStore {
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

/**
 * 记忆树 runtime 的注入端口——**只需要数据库解析器**。
 *
 * 记忆树写入/召回全部落在宿主打开的共享 SQLite 上，不碰 embedding、http 或存储路径；这个窄契约
 * 把「记忆树本体不需要 knowledge 配置」写进类型面，宿主组装记忆树时不再被迫构造 embedding 配置。
 */
export interface MemoryTreeRuntimeProviders {
  databaseProvider: MemoryDatabaseProvider
}

/**
 * 知识 runtime 的注入端口——embedding 检索的完整依赖面。
 *
 * 知识域比记忆树多了 embedding 请求、http 出站、向量存储路径与工作区 ingestion，因此保留 fat 契约；
 * 与 {@link MemoryTreeRuntimeProviders} 按域分立，避免两域共用一个 god providers 包。
 */
export interface KnowledgeRuntimeProviders {
  configStore: KnowledgeEmbeddingConfigStore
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
