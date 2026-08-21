import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from '@velaros-ai/memory/knowledge'

/** 工具访问知识库的最小 API。 */
export interface ToolKnowledgeApi {
  /** 读取知识库索引健康状态。 */
  getDiagnostics: () => Promise<KnowledgeDiagnostics>
  /** 触发知识库重建或增量索引。 */
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<KnowledgeReindexResult>
  /** 确保某个工作区的 knowledge 快照已同步到索引。 */
  ensureWorkspaceSynced: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<KnowledgeWorkspaceSyncResult>
  /** 搜索知识库文档片段。 */
  searchKnowledge: (
    query: string,
    options: KnowledgeSearchOptions
  ) => Promise<KnowledgeSearchResult[]>
}
