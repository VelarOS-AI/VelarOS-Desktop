import type { StorageMigration } from './MigrationTypes'

/**
 * 定时任务执行元数据：记录任务自己的工作区空间、浏览器入口和模型选择。
 */
export const ScheduledTaskExecutionMetadataMigration: StorageMigration = {
  version: 6,
  name: 'scheduled_task_execution_metadata',
  upSql: `
    ALTER TABLE scheduled_tasks ADD COLUMN space TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN browser_url TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN provider TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN model TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN reasoning_level TEXT;

    UPDATE scheduled_tasks
       SET space = CASE
         WHEN browser_url IS NOT NULL AND TRIM(browser_url) != '' THEN 'browser'
         WHEN workspace_root IS NOT NULL AND TRIM(workspace_root) != '' THEN 'project'
         ELSE 'system'
       END
     WHERE space IS NULL OR TRIM(space) = '';
  `,
}
