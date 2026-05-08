import type { StorageMigration } from './MigrationTypes'

/** V7 知识文件索引：记录工作区文件快照，用于判断是否需要重新摄取/重建索引。 */
export const KnowledgeFileIndexStorageMigration: StorageMigration = {
  version: 7,
  name: 'knowledge_file_index',
  upSql: `
    CREATE TABLE IF NOT EXISTS knowledge_file_index (
      knowledge_id TEXT PRIMARY KEY,
      workspace_root TEXT NOT NULL,
      path TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      modified_at INTEGER NOT NULL,
      content_hash TEXT NOT NULL DEFAULT '',
      index_runtime_key TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      FOREIGN KEY (knowledge_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE
    ) STRICT;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_file_index_workspace_path
      ON knowledge_file_index(workspace_root, path);
    CREATE INDEX IF NOT EXISTS idx_knowledge_file_index_workspace_root
      ON knowledge_file_index(workspace_root);
    CREATE INDEX IF NOT EXISTS idx_knowledge_file_index_runtime
      ON knowledge_file_index(index_runtime_key, source_kind);
    CREATE INDEX IF NOT EXISTS idx_knowledge_file_index_last_seen
      ON knowledge_file_index(last_seen_at DESC);
  `,
}
