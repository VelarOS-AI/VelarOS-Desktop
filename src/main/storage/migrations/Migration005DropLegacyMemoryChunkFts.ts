import type { StorageMigration } from './MigrationTypes'

export const DropLegacyMemoryChunkFtsStorageMigration: StorageMigration = {
  version: 5,
  name: 'drop_legacy_memory_chunk_fts',
  upSql: `
    DROP TABLE IF EXISTS memory_chunks_fts;
  `,
}
