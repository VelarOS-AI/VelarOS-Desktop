import type { MemoryKind, MemoryRecord } from '@velaros/core/types'

import type { MemoryChunkRecord } from './RepositoryRows'

/** LanceDB memory_chunks 表行结构。 */
export interface MemoryVectorRow extends Record<string, unknown> {
  chunk_id: string
  memory_id: string
  kind: MemoryKind
  archived: boolean
  chunk_index: number
  content: string
  updated_at: number
  vector: number[]
}

/** 向量搜索命中的 chunk。 */
export interface MemoryVectorMatch {
  memoryId: string
  chunkId: string
  content: string
  distance: number
}

/**
 * 记忆向量库辅助方法。
 *
 * 负责把领域 chunk 转成 LanceDB 行、拼接 LanceDB where/delete 条件，
 * 并把搜索结果中的动态字段解析回稳定结构。
 */
class MemoryVectorQuery {
  /** 将 chunk 元数据和 embedding 向量转换成 LanceDB 可写入行。 */
  public buildChunkRows(memory: MemoryRecord, chunks: MemoryChunkRecord[]): MemoryVectorRow[] {
    return (
      chunks
        // embedding 为空的 chunk 不能参与向量搜索，直接跳过。
        .filter((chunk) => !chunk.embedding.isEmpty)
        .map((chunk) => ({
          chunk_id: chunk.id,
          memory_id: chunk.memoryId,
          kind: memory.kind,
          archived: memory.archived,
          chunk_index: chunk.chunkIndex,
          content: chunk.content,
          updated_at: memory.updatedAt,
          vector: chunk.embedding,
        }))
    )
  }

  /** 构造删除同一 memoryId 所有向量行的 predicate。 */
  public buildDeletePredicate(memoryId: string): string {
    return `memory_id = ${this.quoteSqlString(memoryId)}`
  }

  /** 构造搜索过滤条件，默认排除已归档记忆。 */
  public buildSearchWhereClause(options: { kinds?: MemoryKind[]; memoryIds?: string[] }): string {
    const filters = ['archived = false']

    if (options.kinds && !options.kinds.isEmpty) {
      const quotedKinds = options.kinds.map((kind) => this.quoteSqlString(kind)).join(', ')
      filters.push(`kind IN (${quotedKinds})`)
    }

    if (options.memoryIds && !options.memoryIds.isEmpty) {
      const quotedIds = options.memoryIds
        .map((memoryId) => this.quoteSqlString(memoryId))
        .join(', ')
      filters.push(`memory_id IN (${quotedIds})`)
    }

    return filters.join(' AND ')
  }

  /** 解析 LanceDB 搜索结果；非法行直接丢弃。 */
  public parseSearchRows(rows: Array<Record<string, unknown>>): MemoryVectorMatch[] {
    return rows
      .map((row) => {
        if (
          typeof row.memory_id !== 'string' ||
          typeof row.chunk_id !== 'string' ||
          typeof row.content !== 'string' ||
          typeof row._distance !== 'number' ||
          !Number.isFinite(row._distance)
        ) {
          return null
        }

        return {
          memoryId: row.memory_id,
          chunkId: row.chunk_id,
          content: row.content,
          distance: row._distance,
        }
      })
      .compact()
  }

  /** LanceDB where/delete predicate 使用 SQL 风格字符串，需要转义单引号。 */
  public quoteSqlString(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
  }
}


export { MemoryVectorQuery as MemoryVectorHelper,MemoryVectorQuery }
