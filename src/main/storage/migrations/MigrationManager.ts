import BetterSqlite3 from 'better-sqlite3'
import type { StorageMigration } from './MigrationTypes'

const log = Log.tag('MigrationManager')
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/** schema_migrations 表中的一行记录。 */
interface MigrationRow {
  version: number
  name: string
  applied_at: number
}

/** 当前数据库迁移状态。 */
export interface MigrationStatus {
  currentVersion: number
  latestVersion: number
  pendingVersions: number[]
}

/**
 * SQLite 迁移管理器。
 *
 * 启动时读取 schema_migrations，按版本顺序执行尚未应用的迁移，
 * 每个迁移的 SQL 和版本记录放在同一个事务里，避免半应用状态。
 */
export class MigrationManager {
  constructor(
    private readonly database: SQLiteDatabase,
    private readonly migrations: StorageMigration[]
  ) {}

  /** 确保迁移元数据表存在。 */
  ensureMigrationsTable(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      ) STRICT;
    `)
  }

  /** 读取当前已应用版本和待执行版本。 */
  getStatus(): MigrationStatus {
    this.ensureMigrationsTable()
    const rows = this.database
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as unknown as MigrationRow[]

    const appliedVersions = new Set(rows.map((row) => row.version))
    // 只按版本号判断是否已应用，方便迁移名称重命名不影响历史数据库。
    const pendingVersions = this.migrations
      .map((migration) => migration.version)
      .filter((version) => !appliedVersions.has(version))

    return {
      currentVersion: rows.last?.version ?? 0,
      latestVersion: this.migrations.last?.version ?? 0,
      pendingVersions,
    }
  }

  /** 执行所有待应用迁移。 */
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
      // SQL 和 schema_migrations 写入必须原子完成，否则下次启动无法准确恢复。
      this.database.exec(migration.upSql)
      this.database
        .prepare(
          `
          INSERT INTO schema_migrations (version, name, applied_at)
          VALUES (?, ?, ?)
        `
        )
        .run(migration.version, migration.name, appliedAt)
    })

    for (const migration of this.migrations) {
      if (!status.pendingVersions.includes(migration.version)) continue

      try {
        // migrations 已按版本排序，按数组顺序逐个推进。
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
