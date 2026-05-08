import type { StorageMigration } from './MigrationTypes'

/** V8 自迭代账本：记录自迭代 run 和事件流水，支持恢复上下文。 */
export const SelfIterationLedgerStorageMigration: StorageMigration = {
  version: 8,
  name: 'self_iteration_ledger',
  upSql: `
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
