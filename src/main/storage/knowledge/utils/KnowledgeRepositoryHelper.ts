import type { ChatProviderId } from '@shared/types'
import type {
  KnowledgeFileIndexStats,
  KnowledgeIndexStatus,
  KnowledgeRecord,
  KnowledgeSourceKind,
  KnowledgeSourceKindCounts,
} from '../../../domain/knowledge/KnowledgeTypes'

export interface KnowledgeDocumentRow {
  id: string
  workspace_root: string
  path: string
  title: string
  summary: string
  content: string
  source_kind: string
  tags_json: string
  index_status: string
  index_error: string
  chunk_count: number
  index_text_hash: string
  embedding_provider: string
  embedding_model: string
  created_at: number
  updated_at: number
  last_accessed_at: number
}

export interface KnowledgeChunkRecord {
  id: string
  documentId: string
  chunkIndex: number
  content: string
  embedding: number[]
  embeddingModel: string
  embeddingDimensions: number
  createdAt: number
  updatedAt: number
}

export interface KnowledgeFileIndexRow {
  knowledge_id: string
  workspace_root: string
  path: string
  source_kind: string
  file_size: number
  modified_at: number
  content_hash: string
  index_runtime_key: string
  created_at: number
  updated_at: number
  last_seen_at: number
}

export interface KnowledgeFileIndexRecord {
  knowledgeId: string
  workspaceRoot: string
  path: string
  sourceKind: KnowledgeSourceKind
  fileSize: number
  modifiedAt: number
  contentHash: string
  indexRuntimeKey: string
  createdAt: number
  updatedAt: number
  lastSeenAt: number
}

export interface KnowledgeTextSearchRow {
  document_id: string
  path: string
  title: string
  summary: string
  content: string
  tags: string
  rank: number
}

class KnowledgeRepositoryHelper {
  serializeJson(value: unknown): string {
    return JSON.stringify(value)
  }

  buildSearchTagsText(tags: string[]): string {
    return tags
      .map((tag) => tag.trim())
      .filter((tag) => !tag.isBlank)
      .join(' ')
  }

  mapKnowledgeRow(row: KnowledgeDocumentRow): KnowledgeRecord {
    return {
      id: row.id,
      workspaceRoot: row.workspace_root,
      path: row.path,
      title: row.title,
      summary: row.summary,
      content: row.content,
      sourceKind: row.source_kind as KnowledgeSourceKind,
      tags: this.parseJson<string[]>(row.tags_json, []),
      indexStatus: row.index_status as KnowledgeIndexStatus,
      indexError: row.index_error,
      chunkCount: row.chunk_count,
      indexTextHash: row.index_text_hash ?? '',
      embeddingProvider: (row.embedding_provider ?? '') as ChatProviderId | '',
      embeddingModel: row.embedding_model ?? '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastAccessedAt: row.last_accessed_at,
    }
  }

  mapKnowledgeFileIndexRow(row: KnowledgeFileIndexRow): KnowledgeFileIndexRecord {
    return {
      knowledgeId: row.knowledge_id,
      workspaceRoot: row.workspace_root,
      path: row.path,
      sourceKind: row.source_kind as KnowledgeSourceKind,
      fileSize: row.file_size,
      modifiedAt: row.modified_at,
      contentHash: row.content_hash ?? '',
      indexRuntimeKey: row.index_runtime_key ?? '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastSeenAt: row.last_seen_at,
    }
  }

  createEmptySourceKindCounts(): KnowledgeSourceKindCounts {
    return {
      markdown: 0,
      text: 0,
      json: 0,
      config: 0,
      code: 0,
    }
  }

  buildKnowledgeFileIndexStats(
    trackedBySourceKind: KnowledgeSourceKindCounts,
  ): KnowledgeFileIndexStats {
    return {
      trackedFiles: Object.values(trackedBySourceKind).reduce((sum, count) => sum + count, 0),
      trackedBySourceKind,
    }
  }

  sanitizeFtsQuery(query: string): string {
    const normalized = query
      .replace(/[^\p{L}\p{N}\s/_-]/gu, ' ')
      .trim()

    if (normalized.isBlank) {
      return ''
    }

    return normalized
      .split(/\s+/)
      .filter((term) => !term.isBlank)
      .map((term) => `"${term.replaceAll('"', '""')}"`)
      .join(' OR ')
  }

  private parseJson<T>(raw: string, fallback: T): T {
    if (raw.isBlank) {
      return fallback
    }

    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }
}

export { KnowledgeRepositoryHelper }
