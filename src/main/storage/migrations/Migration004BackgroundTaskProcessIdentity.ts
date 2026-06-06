import type { StorageMigration } from './MigrationTypes'

/**
 * 后台任务进程身份：记录 pid 对应的启动时间，避免 pid 复用时误判或误杀。
 */
export const BackgroundTaskProcessIdentityMigration: StorageMigration = {
  version: 4,
  name: 'background_task_process_identity',
  upSql: `
    ALTER TABLE background_tasks ADD COLUMN process_started_at TEXT;

    CREATE INDEX IF NOT EXISTS idx_background_tasks_pid_process_started_at
      ON background_tasks(pid, process_started_at);
  `,
}
