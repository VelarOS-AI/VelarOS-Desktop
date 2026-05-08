import type { StorageMigration } from './MigrationTypes'

/** V1 初始存储：建立记忆主表、记忆 chunk 表和常用查询索引。 */
export const InitialStorageMigration: StorageMigration = {
  version: 1,
  name: 'initial_storage',
  upSql: `
    CREATE TABLE IF NOT EXISTS memories (
                                          id TEXT PRIMARY KEY,
                                          kind TEXT NOT NULL,
                                          title TEXT NOT NULL,
                                          summary TEXT NOT NULL DEFAULT '',
                                          content TEXT NOT NULL,
                                          source TEXT NOT NULL DEFAULT '',
                                          tags_json TEXT NOT NULL DEFAULT '[]',
                                          metadata_json TEXT NOT NULL DEFAULT '{}',
                                          index_status TEXT NOT NULL DEFAULT 'pending',
                                          index_error TEXT NOT NULL DEFAULT '',
                                          chunk_count INTEGER NOT NULL DEFAULT 0,
                                          archived INTEGER NOT NULL DEFAULT 0,
                                          created_at INTEGER NOT NULL,
                                          updated_at INTEGER NOT NULL,
                                          last_accessed_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS memory_chunks (
                                               id TEXT PRIMARY KEY,
                                               memory_id TEXT NOT NULL,
                                               chunk_index INTEGER NOT NULL,
                                               content TEXT NOT NULL,
                                               embedding_json TEXT NOT NULL DEFAULT '',
                                               embedding_model TEXT NOT NULL DEFAULT '',
                                               embedding_dimensions INTEGER NOT NULL DEFAULT 0,
                                               created_at INTEGER NOT NULL,
                                               updated_at INTEGER NOT NULL,
                                               FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE CASCADE
      ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories(kind);
    CREATE INDEX IF NOT EXISTS idx_memories_archived ON memories(archived);
    CREATE INDEX IF NOT EXISTS idx_memories_updated_at ON memories(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_accessed_at ON memories(last_accessed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_index_status ON memories(index_status);
    CREATE INDEX IF NOT EXISTS idx_memory_chunks_memory_id ON memory_chunks(memory_id);
    CREATE INDEX IF NOT EXISTS idx_memory_chunks_chunk_index ON memory_chunks(memory_id, chunk_index);
  `,
}
