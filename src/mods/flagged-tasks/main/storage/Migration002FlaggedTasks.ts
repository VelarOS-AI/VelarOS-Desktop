import type { StorageMigration } from '../../../../main/storage/migrations/MigrationTypes'

/** 保留已发布的 v2 身份；新基线已含这些表，旧 beta 数据库则按原迁移补齐。 */
export const FlaggedTasksMigration: StorageMigration = {
  version: 2,
  name: 'flagged_tasks',
  upSql: `
    CREATE TABLE IF NOT EXISTS flagged_tasks (
      id TEXT PRIMARY KEY,
      workspace_root TEXT,
      space TEXT,
      title TEXT NOT NULL,
      tldr TEXT NOT NULL,
      prompt TEXT NOT NULL,
      files_json TEXT NOT NULL DEFAULT '[]',
      fingerprint TEXT NOT NULL,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      summary TEXT,
      transcript_json TEXT,
      source_session_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_flagged_tasks_root
      ON flagged_tasks(workspace_root, status, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_flagged_tasks_fingerprint
      ON flagged_tasks(fingerprint);
  `,
}
