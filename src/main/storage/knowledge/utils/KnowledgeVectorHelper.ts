import type { KnowledgeRecord } from '../../../domain/knowledge/KnowledgeTypes'
import type { KnowledgeChunkRecord } from './KnowledgeRepositoryHelper'

export interface KnowledgeVectorRow extends Record<string, unknown> {
  chunk_id: string
  document_id: string
  workspace_root: string
  path: string
  chunk_index: number
  content: string
  updated_at: number
  vector: number[]
}

export interface KnowledgeVectorMatch {
  documentId: string
  chunkId: string
  content: string
  distance: number
}

class KnowledgeVectorHelper {
  buildChunkRows(
    knowledge: KnowledgeRecord,
    chunks: KnowledgeChunkRecord[],
  ): KnowledgeVectorRow[] {
    return chunks
      .filter((chunk) => !chunk.embedding.isEmpty)
      .map((chunk) => ({
        chunk_id: chunk.id,
        document_id: chunk.documentId,
        workspace_root: knowledge.workspaceRoot,
        path: knowledge.path,
        chunk_index: chunk.chunkIndex,
        content: chunk.content,
        updated_at: knowledge.updatedAt,
        vector: chunk.embedding,
      }))
  }

  buildDeletePredicate(documentId: string): string {
    return `document_id = ${this.quoteSqlString(documentId)}`
  }

  buildSearchWhereClause(options: { workspaceRoot: string; documentIds?: string[] }): string {
    const filters = [
      `workspace_root = ${this.quoteSqlString(options.workspaceRoot)}`,
    ]

    if (options.documentIds && !options.documentIds.isEmpty) {
      const quotedIds = options.documentIds
        .map((documentId) => this.quoteSqlString(documentId))
        .join(', ')
      filters.push(`document_id IN (${quotedIds})`)
    }

    return filters.join(' AND ')
  }

  parseSearchRows(rows: Array<Record<string, unknown>>): KnowledgeVectorMatch[] {
    return rows
      .map((row) => {
        if (
          typeof row.document_id !== 'string' ||
          typeof row.chunk_id !== 'string' ||
          typeof row.content !== 'string' ||
          typeof row._distance !== 'number' ||
          !Number.isFinite(row._distance)
        ) {
          return null
        }

        return {
          documentId: row.document_id,
          chunkId: row.chunk_id,
          content: row.content,
          distance: row._distance,
        }
      })
      .compact()
  }

  private quoteSqlString(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
  }
}

export { KnowledgeVectorHelper }
