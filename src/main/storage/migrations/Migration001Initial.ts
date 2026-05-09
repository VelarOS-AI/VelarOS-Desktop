import type { StorageMigration } from './MigrationTypes'

/** V1 完整初始 schema：记忆、命令历史、知识库、自迭代账本。 */
export const InitialStorageMigration: StorageMigration = {
  version: 1,
  name: 'initial_storage',
  upSql: `
    -- ── 记忆 ──────────────────────────────────────────────────────────────────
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
      index_text_hash TEXT NOT NULL DEFAULT '',
      embedding_provider TEXT NOT NULL DEFAULT '',
      embedding_model TEXT NOT NULL DEFAULT '',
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

    CREATE VIRTUAL TABLE IF NOT EXISTS memory_search_fts USING fts5(
      memory_id UNINDEXED,
      title,
      summary,
      content,
      tags,
      tokenize = 'unicode61'
    );

    CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories(kind);
    CREATE INDEX IF NOT EXISTS idx_memories_archived ON memories(archived);
    CREATE INDEX IF NOT EXISTS idx_memories_updated_at ON memories(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_accessed_at ON memories(last_accessed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_index_status ON memories(index_status);
    CREATE INDEX IF NOT EXISTS idx_memories_source ON memories(source);
    CREATE INDEX IF NOT EXISTS idx_memories_embedding_runtime
      ON memories(embedding_provider, embedding_model, index_status);
    CREATE INDEX IF NOT EXISTS idx_memories_workspace_root
      ON memories(json_extract(metadata_json, '$.workspaceRoot'));
    CREATE INDEX IF NOT EXISTS idx_memories_task_key
      ON memories(json_extract(metadata_json, '$.taskKey'));
    CREATE INDEX IF NOT EXISTS idx_memory_chunks_memory_id ON memory_chunks(memory_id);
    CREATE INDEX IF NOT EXISTS idx_memory_chunks_chunk_index ON memory_chunks(memory_id, chunk_index);

    -- ── 命令历史 & 后台任务 ───────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS command_runs (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      duration_ms INTEGER,
      exit_code INTEGER,
      signal TEXT,
      timed_out INTEGER NOT NULL DEFAULT 0,
      success INTEGER NOT NULL DEFAULT 0,
      background INTEGER NOT NULL DEFAULT 0,
      pid INTEGER,
      log_path TEXT,
      stdout_preview TEXT NOT NULL DEFAULT '',
      stderr_preview TEXT NOT NULL DEFAULT '',
      truncated INTEGER NOT NULL DEFAULT 0,
      verification_kind TEXT NOT NULL DEFAULT 'unknown',
      verification_status TEXT NOT NULL DEFAULT 'unknown',
      verification_issues_json TEXT NOT NULL DEFAULT '[]'
    ) STRICT;

    CREATE TABLE IF NOT EXISTS background_tasks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE,
      scope TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      pid INTEGER NOT NULL,
      log_path TEXT,
      ports_json TEXT NOT NULL DEFAULT '[]',
      reason TEXT,
      terminate_command TEXT,
      force_terminate_command TEXT,
      fallback_terminate_command TEXT,
      requested INTEGER NOT NULL DEFAULT 1,
      auto_started INTEGER NOT NULL DEFAULT 0,
      output_preview TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES command_runs(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_command_runs_started_at
      ON command_runs(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_command_runs_scope_started_at
      ON command_runs(scope, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_command_runs_background_started_at
      ON command_runs(background, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_command_runs_success_started_at
      ON command_runs(success, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_started_at
      ON background_tasks(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_pid
      ON background_tasks(pid);

    -- ── 知识库 ────────────────────────────────────────────────────────────────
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

    -- ── 自迭代账本 ────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS self_iteration_runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      workspace_root TEXT NOT NULL,
      objective TEXT NOT NULL,
      status TEXT NOT NULL,
      phase TEXT NOT NULL,
      current_step TEXT NOT NULL DEFAULT '',
      continuation_brief TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER
    ) STRICT;

    CREATE TABLE IF NOT EXISTS self_iteration_events (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES self_iteration_runs(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_self_iteration_runs_session_updated
      ON self_iteration_runs(session_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_self_iteration_runs_workspace_updated
      ON self_iteration_runs(workspace_root, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_self_iteration_runs_status_updated
      ON self_iteration_runs(status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_self_iteration_events_run_created
      ON self_iteration_events(run_id, created_at DESC);
  `,
}
