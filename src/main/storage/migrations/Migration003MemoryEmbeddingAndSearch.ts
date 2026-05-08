import type { StorageMigration } from './MigrationTypes'

/** V3 记忆索引增强：为记忆记录补充 hash、embedding runtime 和范围查询索引。 */
export const MemoryEmbeddingAndSearchStorageMigration: StorageMigration = {
  version: 3,
  name: 'memory_embedding_and_search',
  upSql: `
    ALTER TABLE memories ADD COLUMN index_text_hash TEXT NOT NULL DEFAULT '';
    ALTER TABLE memories ADD COLUMN embedding_provider TEXT NOT NULL DEFAULT '';
    ALTER TABLE memories ADD COLUMN embedding_model TEXT NOT NULL DEFAULT '';

    CREATE INDEX IF NOT EXISTS idx_memories_source
      ON memories(source);
    CREATE INDEX IF NOT EXISTS idx_memories_embedding_runtime
      ON memories(embedding_provider, embedding_model, index_status);
    CREATE INDEX IF NOT EXISTS idx_memories_workspace_root
      ON memories(json_extract(metadata_json, '$.workspaceRoot'));
    CREATE INDEX IF NOT EXISTS idx_memories_task_key
      ON memories(json_extract(metadata_json, '$.taskKey'));
  `,
}
