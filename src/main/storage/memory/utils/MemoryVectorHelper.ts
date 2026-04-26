import type {
  MemoryKind,
  MemoryRecord,
} from '@shared/types'
import type { MemoryChunkRecord } from './MemoryRepositoryHelper'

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

export interface MemoryVectorMatch {
  memoryId: string
  chunkId: string
  content: string
  distance: number
}

class MemoryVectorHelper {
  buildChunkRows(memory: MemoryRecord, chunks: MemoryChunkRecord[]): MemoryVectorRow[] {
    return chunks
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
  }

  buildDeletePredicate(memoryId: string): string {
    return `memory_id = ${this.quoteSqlString(memoryId)}`
  }

  buildSearchWhereClause(options: { kinds?: MemoryKind[]; memoryIds?: string[] }): string {
    const filters = ['archived = false']

    if (options.kinds && !options.kinds.isEmpty) {
      const quotedKinds = options.kinds
        .map((kind) => this.quoteSqlString(kind))
        .join(', ')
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

  parseSearchRows(rows: Array<Record<string, unknown>>): MemoryVectorMatch[] {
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

  quoteSqlString(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
  }
}

export { MemoryVectorHelper }
