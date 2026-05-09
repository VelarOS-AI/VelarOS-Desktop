import type { StorageMigration } from './MigrationTypes'

/** V5 清理遗留 FTS 表：删除旧版 memory_chunks_fts 虚拟表（已被 V4 memory_search_fts 替代）。 */
export const DropLegacyMemoryChunkFtsStorageMigration: StorageMigration = {
  version: 5,
  name: 'drop_legacy_memory_chunk_fts',
  upSql: `
    DROP TABLE IF EXISTS memory_chunks_fts;
  `,
}
