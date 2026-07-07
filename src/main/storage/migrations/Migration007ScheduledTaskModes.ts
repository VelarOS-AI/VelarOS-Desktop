import type { StorageMigration } from './MigrationTypes'

/** 定时任务运行模式：计划模式 prompt feature 与目标模式开关。 */
export const ScheduledTaskModesMigration: StorageMigration = {
  version: 7,
  name: 'scheduled_task_modes',
  upSql: `
    ALTER TABLE scheduled_tasks ADD COLUMN prompt_features_json TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN goal_mode INTEGER NOT NULL DEFAULT 0;

    UPDATE scheduled_tasks
       SET prompt_features_json = '[]'
     WHERE prompt_features_json IS NULL OR TRIM(prompt_features_json) = '';
  `,
}
