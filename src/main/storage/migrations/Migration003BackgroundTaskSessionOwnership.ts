import type { StorageMigration } from './MigrationTypes'

/**
 * 后台任务会话归属：让模型启动的长期命令可以按会话展示和批量终止。
 */
export const BackgroundTaskSessionOwnershipMigration: StorageMigration = {
  version: 3,
  name: 'background_task_session_ownership',
  upSql: `
    ALTER TABLE command_runs ADD COLUMN session_id TEXT;
    ALTER TABLE background_tasks ADD COLUMN session_id TEXT;

    CREATE INDEX IF NOT EXISTS idx_command_runs_session_started_at
      ON command_runs(session_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_session_started_at
      ON background_tasks(session_id, started_at DESC);
  `,
}
