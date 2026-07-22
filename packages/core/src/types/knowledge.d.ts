import type { MemoryIndexStatuses, MemoryMatchTypes } from '@velaros/core/constants/storage';
import type { ChatProviderId } from './system';
export type KnowledgeIndexStatus = typeof MemoryIndexStatuses[keyof typeof MemoryIndexStatuses];
export type KnowledgeMatchType = typeof MemoryMatchTypes[keyof typeof MemoryMatchTypes];
export type KnowledgeSourceKind = 'markdown' | 'text' | 'json' | 'config' | 'code';
export interface KnowledgeRecord {
    id: string;
    workspaceRoot: string;
    path: string;
    title: string;
    summary: string;
    content: string;
    sourceKind: KnowledgeSourceKind;
    tags: string[];
    indexStatus: KnowledgeIndexStatus;
    indexError: string;
    chunkCount: number;
    indexTextHash: string;
    embeddingProvider: ChatProviderId | '';
    embeddingModel: string;
    createdAt: number;
    updatedAt: number;
    lastAccessedAt: number;
}
export interface KnowledgeUpsertInput {
    workspaceRoot: string;
    path: string;
    title: string;
    summary?: string;
    content: string;
    sourceKind: KnowledgeSourceKind;
    tags?: string[];
}
export interface KnowledgeSearchOptions {
    workspaceRoot: string;
    limit?: number;
    sourceKinds?: KnowledgeSourceKind[];
    pathHints?: string[];
    symbolHints?: string[];
    documentIds?: string[];
}
export interface KnowledgeSearchResult extends KnowledgeRecord {
    score: number;
    matchType: KnowledgeMatchType;
    snippet: string;
}
export interface KnowledgeWorkspaceSyncOptions {
    force?: boolean;
}
export interface KnowledgeWorkspaceSyncResult {
    workspaceRoot: string;
    scanned: number;
    upserted: number;
    reindexed: number;
    /** 自动同步中发现需要重建的旧索引，但产品策略禁止自动重建。 */
    reindexBlocked: number;
    removed: number;
    skipped: number;
    forced: boolean;
}
export interface KnowledgeReindexOptions {
    ids?: string[];
    statuses?: KnowledgeIndexStatus[];
    limit?: number;
    includeOutdated?: boolean;
    sourceKinds?: KnowledgeSourceKind[];
    workspaceRoot?: string;
}
export interface KnowledgeReindexFailure {
    documentId: string;
    message: string;
}
export interface KnowledgeReindexResult {
    requested: number;
    succeeded: number;
    failed: number;
    failures: KnowledgeReindexFailure[];
}
export interface KnowledgeVectorIndexInfo {
    name: string;
    type: string;
    columns: string[];
}
export type KnowledgeSourceKindCounts = Record<KnowledgeSourceKind, number>;
export interface KnowledgeFileIndexStats {
    trackedFiles: number;
    trackedBySourceKind: KnowledgeSourceKindCounts;
}
export interface KnowledgeVectorStoreStats {
    path: string;
    tableName: string;
    rowCount: number;
    dimensions: Nullable<number>;
    indices: KnowledgeVectorIndexInfo[];
}
export interface KnowledgeIndexRuntime {
    provider: ChatProviderId;
    model: string;
    indexRuntimeKey: string;
}
export interface KnowledgeDiagnostics {
    totalDocuments: number;
    pendingDocuments: number;
    readyDocuments: number;
    partialDocuments: number;
    failedDocuments: number;
    /** 只表示内容/分块策略过期，不把 embedding profile 切换算作过期。 */
    outdatedDocuments: number;
    activeProfileIndexedDocuments: number;
    activeProfileMissingDocuments: number;
    /** 所有 profile 与历史内容版本的保留索引数。 */
    preservedVectorIndexes: number;
    embeddingProfileCount: number;
    totalChunks: number;
    fileIndex: KnowledgeFileIndexStats;
    vectorStore: KnowledgeVectorStoreStats;
    runtime: KnowledgeIndexRuntime;
}
//# sourceMappingURL=knowledge.d.ts.map
