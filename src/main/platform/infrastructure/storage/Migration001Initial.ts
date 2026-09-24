import type { SqliteMigration } from '@velaros-ai/core/utils/SqliteMigrations'

import { LegacyMemoryTreeSchemaSql } from './Migration001MemoryTreeSchema'

/** 正式版 v1 完整存储基线。 */
export const InitialStorageMigration: SqliteMigration = {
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

    -- 记忆树
    ${LegacyMemoryTreeSchemaSql}
  `,
}
