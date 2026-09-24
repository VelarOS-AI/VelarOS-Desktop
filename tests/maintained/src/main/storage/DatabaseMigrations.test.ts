import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDatabaseMigrations } from '../../../../../src/main/platform/infrastructure/storage/DatabaseMigrations'
import { StorageMigrations } from '../../../../../src/main/platform/infrastructure/storage/Migrations'

type MigrationDatabase = Parameters<typeof createDatabaseMigrations>[0]

interface TestDatabase {
  readonly inTransaction: boolean
  exec(source: string): unknown
  query(source: string): {
    all(...parameters: readonly unknown[]): unknown[]
  }
  transaction<Arguments extends readonly unknown[], Result>(
    operation: (...parameters: Arguments) => Result
  ): (...parameters: Arguments) => Result
  close(): void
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
  createDatabaseMigrations(adapter as unknown as MigrationDatabase, StorageMigrations).migrate()
}

void test('WAL migration backups contain committed data and an entire failed batch rolls back', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-migration-backup-'))
  const path = join(root, 'data.sqlite')
  const database = new Database(path) as unknown as TestDatabase
  const adapter = {
    name: path,
    memory: false,
    get inTransaction() {
      return database.inTransaction
    },
    exec: (source: string) => database.exec(source),
    prepare: (source: string) => database.query(source),
    transaction: (operation: () => unknown) => database.transaction(operation),
  } as unknown as MigrationDatabase
  try {
    database.exec('PRAGMA journal_mode = WAL')
    const base = {
      version: 1,
      name: 'base',
      upSql: "CREATE TABLE records(value TEXT); INSERT INTO records VALUES ('kept')",
    }
    createDatabaseMigrations(adapter, [base]).migrate()
    const migrations = [
      base,
      { version: 2, name: 'update', upSql: "UPDATE records SET value = 'changed'" },
      { version: 3, name: 'failure', upSql: 'INSERT INTO absent VALUES (1)' },
    ]
    assert.throws(() => createDatabaseMigrations(adapter, migrations).migrate(), /rolled back/)
    assert.deepEqual(database.query('SELECT * FROM records').all(), [{ value: 'kept' }])
    assert.deepEqual(database.query('SELECT version FROM schema_migrations').all(), [
      { version: 1 },
    ])
    const backupPath = `${path}.pre-v1.bak`
    const backup = new Database(backupPath, { readonly: true }) as unknown as TestDatabase
    try {
      assert.deepEqual(backup.query('SELECT * FROM records').all(), [{ value: 'kept' }])
    } finally {
      backup.close()
    }
    const savedBackup = readFileSync(backupPath)
    const failingBackup = {
      ...adapter,
      exec(source: string) {
        if (source.startsWith('VACUUM INTO')) throw new Error('probe backup write failure')
        return database.exec(source)
      },
    } as MigrationDatabase
    assert.throws(
      () => createDatabaseMigrations(failingBackup, migrations).migrate(),
      /migration backup/
    )
    assert.deepEqual(readFileSync(backupPath), savedBackup)
    assert.equal(
      readdirSync(root).some((file) => file.endsWith('.tmp')),
      false
    )
  } finally {
    database.close()
    rmSync(root, { recursive: true, force: true })
  }
})

void test('current host schema contains command and memory tables and has no external feature tables', () => {
  const database = new Database(':memory:') as unknown as TestDatabase
  try {
    migrate(database)
    migrate(database)
    const tables = database.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string
    }[]
    const names = tables.map((row) => row.name)
    assert.ok(names.includes('command_runs'))
    assert.ok(names.some((name) => name.startsWith('memory_')))
    assert.ok(names.every((name) => !/^(knowledge_|scheduled_|flagged_)/.test(name)))
    assert.deepEqual(
      database.query('SELECT version FROM schema_migrations ORDER BY version').all(),
      [{ version: 1 }, { version: 5 }]
    )
  } finally {
    database.close()
  }
})
