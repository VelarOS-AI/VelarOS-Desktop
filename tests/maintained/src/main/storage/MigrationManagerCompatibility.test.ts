import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Database } from 'bun:sqlite'

import { InitialStorageMigration } from '../../../../../src/main/storage/migrations/Migration001Initial'
import { MigrationManager } from '../../../../../src/main/storage/migrations/MigrationManager'
import { StorageMigrations } from '../../../../../src/main/storage/migrations'

type MigrationDatabase = ConstructorParameters<typeof MigrationManager>[0]

interface TestDatabase {
  exec(source: string): unknown
  query(source: string): {
    all(...parameters: readonly unknown[]): unknown[]
  }
  transaction<Arguments extends readonly unknown[], Result>(
    operation: (...parameters: Arguments) => Result
  ): (...parameters: Arguments) => Result
  close(): void
}

function createDatabase(): TestDatabase {
  const database = new Database(':memory:', { create: true }) as unknown as TestDatabase
  database.exec(InitialStorageMigration.upSql ?? '')
  database.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT;
  `)
  return database
}

function installBetaColumns(database: TestDatabase): void {
  database.exec(`
    DROP TABLE scheduled_task_runs;
    DROP TABLE scheduled_tasks;
    CREATE TABLE scheduled_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      schedule_json TEXT NOT NULL,
      space TEXT NOT NULL DEFAULT 'system',
      workspace_root TEXT,
      browser_url TEXT,
      provider TEXT,
      model TEXT,
      reasoning_level TEXT,
      prompt_features_json TEXT NOT NULL DEFAULT '[]',
      goal_mode INTEGER NOT NULL DEFAULT 0,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      image_attachments_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      last_run_status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    INSERT INTO scheduled_tasks (
      id, name, prompt, schedule_json, goal_mode, created_at, updated_at
    ) VALUES
      ('goal-task', 'Goal', 'run', '{}', 1, 1, 1),
      ('plain-task', 'Plain', 'run', '{}', 0, 1, 1);

    DROP TABLE knowledge_chunks;
    CREATE TABLE knowledge_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding_json TEXT NOT NULL DEFAULT '',
      embedding_model TEXT NOT NULL DEFAULT '',
      embedding_dimensions INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (document_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX idx_knowledge_chunks_document_id ON knowledge_chunks(document_id);
    CREATE INDEX idx_knowledge_chunks_chunk_index ON knowledge_chunks(document_id, chunk_index);
  `)
}

function migrate(database: TestDatabase): void {
  const adapter = {
    name: ':memory:',
    memory: true,
    open: true,
    exec: (source: string) => database.exec(source),
    prepare: (source: string) => database.query(source),
    transaction: <Arguments extends readonly unknown[], Result>(
      operation: (...parameters: Arguments) => Result
    ) => database.transaction(operation),
    close: () => database.close(),
  }
  new MigrationManager(adapter as unknown as MigrationDatabase, StorageMigrations).migrate()
}

describe('storage migration release compatibility', () => {
  test('upgrades a beta v2 database without losing goal-mode intent', () => {
    const database = createDatabase()
    try {
      installBetaColumns(database)
      database.exec(`
        INSERT INTO schema_migrations (version, name, applied_at) VALUES
          (1, 'beta_storage_baseline', 1),
          (2, 'flagged_tasks', 2);
      `)

      migrate(database)

      assert.deepEqual(
        database.query('SELECT id, execution_modes_json FROM scheduled_tasks ORDER BY id').all(),
        [
          { id: 'goal-task', execution_modes_json: '["goal"]' },
          { id: 'plain-task', execution_modes_json: '[]' },
        ]
      )
      const scheduledColumns = database
        .query("SELECT name FROM pragma_table_info('scheduled_tasks')")
        .all() as Array<{ name: string }>
      assert.ok(scheduledColumns.some(({ name }) => name === 'execution_modes_json'))
      assert.ok(scheduledColumns.every(({ name }) => name !== 'goal_mode'))

      const knowledgeColumns = database
        .query("SELECT name FROM pragma_table_info('knowledge_chunks')")
        .all() as Array<{ name: string }>
      assert.ok(knowledgeColumns.every(({ name }) => !name.startsWith('embedding_')))
      assert.deepEqual(
        database.query('SELECT version FROM schema_migrations ORDER BY version').all(),
        [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }]
      )
    } finally {
      database.close()
    }
  })

  test('advances a stable v1 database through the preserved migration identities', () => {
    const database = createDatabase()
    try {
      database.exec(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, 'stable_storage_baseline', 1)"
      )

      migrate(database)

      const scheduledColumns = database
        .query("SELECT name FROM pragma_table_info('scheduled_tasks')")
        .all() as Array<{ name: string }>
      assert.ok(scheduledColumns.some(({ name }) => name === 'execution_modes_json'))
      assert.ok(scheduledColumns.every(({ name }) => name !== 'goal_mode'))
      assert.deepEqual(
        database.query('SELECT version FROM schema_migrations ORDER BY version').all(),
        [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }]
      )
    } finally {
      database.close()
    }
  })
})
