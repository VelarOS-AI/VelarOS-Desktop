import { MemoryTreeSchemaSql } from '@velaros-ai/memory'

import type { StorageMigration } from './MigrationTypes'

/** 正式版 v1 完整存储基线。 */
export const InitialStorageMigration: StorageMigration = {
  version: 1,
  name: 'stable_storage_baseline',
  upSql: `
    -- 命令历史与后台任务
    CREATE TABLE IF NOT EXISTS command_runs (
      id TEXT PRIMARY KEY,
      session_id TEXT,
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
      session_id TEXT,
      scope TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      pid INTEGER NOT NULL,
      process_started_at TEXT,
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
    CREATE INDEX IF NOT EXISTS idx_command_runs_session_started_at
      ON command_runs(session_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_started_at
      ON background_tasks(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_pid
      ON background_tasks(pid);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_session_started_at
      ON background_tasks(session_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_pid_process_started_at
      ON background_tasks(pid, process_started_at);

    -- 定时任务
    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      schedule_json TEXT NOT NULL,
      space TEXT NOT NULL DEFAULT 'system',
      workspace_root TEXT,
      browser_url TEXT,
      provider TEXT,
      model TEXT,
      reasoning_level TEXT,
      prompt_features_json TEXT NOT NULL DEFAULT '[]',
      execution_modes_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      image_attachments_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      last_run_status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due
      ON scheduled_tasks(enabled, next_run_at);

    CREATE TABLE IF NOT EXISTS scheduled_task_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      status TEXT NOT NULL,
      detail TEXT,
      FOREIGN KEY (task_id) REFERENCES scheduled_tasks(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_scheduled_task_runs_task
      ON scheduled_task_runs(task_id, started_at DESC);

    -- 建议任务
    CREATE TABLE IF NOT EXISTS flagged_tasks (
      id TEXT PRIMARY KEY,
      workspace_root TEXT,
      space TEXT,
      title TEXT NOT NULL,
      tldr TEXT NOT NULL,
      prompt TEXT NOT NULL,
      files_json TEXT NOT NULL DEFAULT '[]',
      fingerprint TEXT NOT NULL,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      summary TEXT,
      transcript_json TEXT,
      source_session_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_flagged_tasks_root
      ON flagged_tasks(workspace_root, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flagged_tasks_fingerprint
      ON flagged_tasks(fingerprint);

    -- 工作区知识库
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
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (document_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document_id
      ON knowledge_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_chunk_index
      ON knowledge_chunks(document_id, chunk_index);

    CREATE TABLE IF NOT EXISTS knowledge_vector_indexes (
      document_id TEXT NOT NULL,
      index_text_hash TEXT NOT NULL,
      embedding_provider TEXT NOT NULL,
      embedding_model TEXT NOT NULL,
      embedding_dimensions INTEGER NOT NULL,
      profile_key TEXT NOT NULL,
      vector_table TEXT NOT NULL,
      chunk_count INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (
        document_id,
        index_text_hash,
        embedding_provider,
        embedding_model,
        embedding_dimensions,
        vector_table
      ),
      FOREIGN KEY (document_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_knowledge_vector_indexes_active_profile
      ON knowledge_vector_indexes(
        embedding_provider,
        embedding_model,
        embedding_dimensions,
        index_text_hash
      );
    CREATE INDEX IF NOT EXISTS idx_knowledge_vector_indexes_document
      ON knowledge_vector_indexes(document_id, index_text_hash);
    CREATE INDEX IF NOT EXISTS idx_knowledge_vector_indexes_profile_key
      ON knowledge_vector_indexes(profile_key);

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

    -- 记忆树
    ${MemoryTreeSchemaSql}
  `,
}
