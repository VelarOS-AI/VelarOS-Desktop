import type { StorageMigration } from './MigrationTypes'

/**
 * 定时任务：持久化任务定义与运行历史。
 *
 * schedule_json 存 ScheduledTaskSchedule（interval / daily）；next_run_at 为预计下次触发时间，
 * 由调度服务在创建/启用/触发后维护。runs 表保留每次触发结果，供 UI 与排障查看。
 */
export const ScheduledTasksMigration: StorageMigration = {
  version: 5,
  name: 'scheduled_tasks',
  upSql: `
    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      schedule_json TEXT NOT NULL,
      workspace_root TEXT,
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
  `,
}
