import BetterSqlite3 from 'better-sqlite3'
import type { StorageMigration } from './MigrationTypes'

const log = Log.tag('MigrationManager')
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface MigrationRow {
  version: number
  name: string
  applied_at: number
}

export interface MigrationStatus {
  currentVersion: number
  latestVersion: number
  pendingVersions: number[]
}

export class MigrationManager {
  constructor(
    private readonly database: SQLiteDatabase,
    private readonly migrations: StorageMigration[],
  ) {}

  ensureMigrationsTable(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      ) STRICT;
    `)
  }

  getStatus(): MigrationStatus {
    this.ensureMigrationsTable()
    const rows = this.database
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as unknown as MigrationRow[]

    const appliedVersions = new Set(rows.map((row) => row.version))
    const pendingVersions = this.migrations
      .map((migration) => migration.version)
      .filter((version) => !appliedVersions.has(version))

    return {
      currentVersion: rows.last?.version ?? 0,
      latestVersion: this.migrations.last?.version ?? 0,
      pendingVersions,
    }
  }

  migrate(): void {
    this.ensureMigrationsTable()
    const status = this.getStatus()

    if (status.pendingVersions.isEmpty) {
      log.info('storage migrations already up to date', {
        version: status.currentVersion,
      })
      return
    }

    const appliedAt = Date.now()
    const applyMigration = this.database.transaction((migration: StorageMigration) => {
      this.database.exec(migration.upSql)
      this.database
        .prepare(`
          INSERT INTO schema_migrations (version, name, applied_at)
          VALUES (?, ?, ?)
        `)
        .run(migration.version, migration.name, appliedAt)
    })

    for (const migration of this.migrations) {
      if (!status.pendingVersions.includes(migration.version)) continue

      try {
        applyMigration(migration)
        log.info('storage migration applied', {
          version: migration.version,
          name: migration.name,
        })
      } catch (error) {
        throw error
      }
    }
  }
}
