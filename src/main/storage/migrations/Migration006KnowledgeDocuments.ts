import type { StorageMigration } from './MigrationTypes'

/** V6 知识库文档：建立知识文档、知识 chunk 和知识全文搜索表。 */
export const KnowledgeDocumentsStorageMigration: StorageMigration = {
  version: 6,
  name: 'knowledge_documents',
  upSql: `
    CREATE TABLE IF NOT EXISTS knowledge_documents (
      id TEXT PRIMARY KEY,
      workspace_root TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      index_status TEXT NOT NULL DEFAULT 'pending',
      index_error TEXT NOT NULL DEFAULT '',
      chunk_count INTEGER NOT NULL DEFAULT 0,
      index_text_hash TEXT NOT NULL DEFAULT '',
      embedding_provider TEXT NOT NULL DEFAULT '',
      embedding_model TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_accessed_at INTEGER NOT NULL
    ) STRICT;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_documents_workspace_path
      ON knowledge_documents(workspace_root, path);
    CREATE INDEX IF NOT EXISTS idx_knowledge_documents_workspace_root
      ON knowledge_documents(workspace_root);
    CREATE INDEX IF NOT EXISTS idx_knowledge_documents_index_status
      ON knowledge_documents(index_status);
    CREATE INDEX IF NOT EXISTS idx_knowledge_documents_embedding_runtime
      ON knowledge_documents(embedding_provider, embedding_model, index_status);
    CREATE INDEX IF NOT EXISTS idx_knowledge_documents_accessed_at
      ON knowledge_documents(last_accessed_at DESC);

    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding_json TEXT NOT NULL DEFAULT '',
      embedding_model TEXT NOT NULL DEFAULT '',
      embedding_dimensions INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (document_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document_id
      ON knowledge_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_chunk_index
      ON knowledge_chunks(document_id, chunk_index);

    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_search_fts USING fts5(
      document_id UNINDEXED,
      path,
      title,
      summary,
      content,
      tags,
      tokenize = 'unicode61'
    );
  `,
}
