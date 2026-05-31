import type { StorageMigration } from './MigrationTypes'

/**
 * 移除旧 SQLite 账本表（已由开发工作台文件态 run 记录取代）。
 *
 * 旧表 self_iteration_runs / self_iteration_events 不再写入或读取，
 * 开发工作台账本现完全落在 `.velaros/agent-runs/ledger/` 文件态存储中。
 */
export const DropDevWorkbenchLedgerMigration: StorageMigration = {
  version: 3,
  name: 'drop_dev_workbench_sqlite_ledger',
  upSql: `
    DROP INDEX IF EXISTS idx_self_iteration_events_run_created;
    DROP INDEX IF EXISTS idx_self_iteration_runs_status_updated;
    DROP INDEX IF EXISTS idx_self_iteration_runs_workspace_updated;
    DROP INDEX IF EXISTS idx_self_iteration_runs_session_updated;
    DROP TABLE IF EXISTS self_iteration_events;
    DROP TABLE IF EXISTS self_iteration_runs;
  `,
}
