import type { KnowledgeRecord } from '@velaros/core/types'

import type { KnowledgeChunkRecord } from './RepositoryRows'

/** LanceDB knowledge_chunks 表行。 */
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

/** 向量搜索命中的知识 chunk。 */
export interface KnowledgeVectorMatch {
  documentId: string
  chunkId: string
  content: string
  distance: number
}

/**
 * 知识向量库辅助方法。
 *
 * 负责把 chunk 元数据转换成 LanceDB 行，拼接 where/delete predicate，
 * 并把 LanceDB 返回的动态行解析成稳定结构。
 */
class KnowledgeVectorQuery {
  /** 将含 embedding 的 chunk 转成 LanceDB 行。 */
  public buildChunkRows(knowledge: KnowledgeRecord, chunks: KnowledgeChunkRecord[]): KnowledgeVectorRow[] {
    return (
      chunks
        // 没有 embedding 的 chunk 不进入向量搜索。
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
    )
  }

  /** 构造删除某个文档全部向量行的 predicate。 */
  public buildDeletePredicate(documentId: string): string {
    return `document_id = ${this.quoteSqlString(documentId)}`
  }

  /** 构造向量搜索过滤条件。 */
  public buildSearchWhereClause(options: { workspaceRoot: string; documentIds?: string[] }): string {
    const filters = [`workspace_root = ${this.quoteSqlString(options.workspaceRoot)}`]

    if (options.documentIds && !options.documentIds.isEmpty) {
      // documentIds 用于把代码搜索限定在本次同步出的候选文件。
      const quotedIds = options.documentIds
        .map((documentId) => this.quoteSqlString(documentId))
        .join(', ')
      filters.push(`document_id IN (${quotedIds})`)
    }

    return filters.join(' AND ')
  }

  /** 解析 LanceDB 搜索行，非法行丢弃。 */
  public parseSearchRows(rows: Array<Record<string, unknown>>): KnowledgeVectorMatch[] {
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

  /** SQL 风格字符串转义，用于 LanceDB where/delete predicate。 */
  private quoteSqlString(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
  }
}


export { KnowledgeVectorQuery as KnowledgeVectorHelper,KnowledgeVectorQuery }
