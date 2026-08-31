import { AppError } from '@velaros-ai/core/error'

import type { StorageMigration, StorageMigrationDatabase } from './MigrationTypes'

interface ColumnRow {
  name: string
}

/**
 * 把 beta 时期 scheduled_tasks.goal_mode 收敛到稳定版 execution_modes_json。
 *
 * v1 稳定基线已经直接创建新列，因此这里必须同时兼容两种来源：
 * - beta v1/v2/v3：只有 goal_mode；
 * - stable v1：只有 execution_modes_json。
 */
export const StableSchemaCompatibilityMigration: StorageMigration = {
  version: 4,
  name: 'stable_schema_compatibility',
  up(database: StorageMigrationDatabase): void {
    const columns = database
      .prepare("SELECT name FROM pragma_table_info('scheduled_tasks') ORDER BY cid")
      .all() as readonly ColumnRow[]
    const columnNames = new Set(columns.map((column) => column.name))
    const hasGoalMode = columnNames.has('goal_mode')
    const hasExecutionModes = columnNames.has('execution_modes_json')

    if (hasExecutionModes && !hasGoalMode) return
    if (!hasExecutionModes && !hasGoalMode) {
      throw new AppError(
        'STORAGE',
        'scheduled_tasks is missing both execution mode columns during v4 migration'
      )
    }

    if (!hasExecutionModes) {
      database.exec(
        "ALTER TABLE scheduled_tasks ADD COLUMN execution_modes_json TEXT NOT NULL DEFAULT '[]'"
      )
    }

    database.exec(`
      UPDATE scheduled_tasks
      SET execution_modes_json = '["goal"]'
      WHERE goal_mode = 1 AND execution_modes_json = '[]';
      ALTER TABLE scheduled_tasks DROP COLUMN goal_mode;
    `)
  },
}
