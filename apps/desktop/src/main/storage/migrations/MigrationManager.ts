import { isEmpty,last, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type BetterSqlite3 from 'better-sqlite3'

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
  public ensureMigrationsTable(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      ) STRICT;
    `)
  }

  /** 读取当前已应用版本和待执行版本。 */
  public getStatus(): MigrationStatus {
    this.assertMigrationPlan()
    this.ensureMigrationsTable()
    const rows = this.database
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as MigrationRow[]

    rows.forEach((row, index) => {
      const expectedVersion = index + 1
      if (row.version !== expectedVersion) {
        throw new AppError(
          'STORAGE',
          `database migration history is discontinuous: expected v${expectedVersion}, got v${row.version}`
        )
      }
    })

    const currentVersion = last(rows)?.version ?? 0
    const latestVersion = last(this.migrations)?.version ?? 0
    if (currentVersion > latestVersion) {
      throw new AppError(
        'STORAGE',
        `database schema v${currentVersion} is newer than supported v${latestVersion}`
      )
    }

    const pendingVersions = this.migrations
      .map((migration) => migration.version)
      .filter((version) => version > currentVersion)

    return {
      currentVersion,
      latestVersion,
      pendingVersions,
    }
  }

  /**
   * 执行所有待应用迁移。
   *
   * 注意：迁移按 `this.migrations` 数组顺序推进，不会对 pendingVersions 重新排序——
   * 调用方（StorageMigrations）必须保证数组本身已按 version 升序排列；否则可能出现
   * v2 在 v1 之前应用而导致 schema 不一致。新增迁移时务必追加到数组末尾。
   */
  public migrate(): void {
    this.ensureMigrationsTable()
    const status = this.getStatus()

    if (isEmpty(status.pendingVersions)) {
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
        // 附加 migration 上下文后冒泡：让上层日志与崩溃报告能立刻定位到失败的版本。
        throw new AppError(
          'STORAGE',
          `migration v${migration.version} (${migration.name}) failed`,
          error,
          { version: migration.version, name: migration.name }
        )
      }
    }
  }

  /** 迁移清单必须从 v1 开始严格连续；数组顺序就是执行顺序。 */
  private assertMigrationPlan(): void {
    this.migrations.forEach((migration, index) => {
      const expectedVersion = index + 1
      if (migration.version !== expectedVersion) {
        throw new AppError(
          'STORAGE',
          `invalid storage migration plan: expected v${expectedVersion}, got v${migration.version}`,
          undefined,
          { expectedVersion, actualVersion: migration.version, name: migration.name }
        )
      }
    })
  }
}
