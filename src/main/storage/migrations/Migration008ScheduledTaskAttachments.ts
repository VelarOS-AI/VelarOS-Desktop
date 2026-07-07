import type { StorageMigration } from './MigrationTypes'

export const ScheduledTaskAttachmentsMigration: StorageMigration = {
  version: 8,
  name: 'scheduled_task_attachments',
  upSql: `
    ALTER TABLE scheduled_tasks ADD COLUMN attachments_json TEXT;
    ALTER TABLE scheduled_tasks ADD COLUMN image_attachments_json TEXT;

    UPDATE scheduled_tasks
       SET attachments_json = '[]'
     WHERE attachments_json IS NULL OR TRIM(attachments_json) = '';

    UPDATE scheduled_tasks
       SET image_attachments_json = '[]'
     WHERE image_attachments_json IS NULL OR TRIM(image_attachments_json) = '';
  `,
}
