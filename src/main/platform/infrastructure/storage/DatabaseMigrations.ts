import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  createSqliteMigrations,
  type SqliteMigration,
  type SqliteMigrationsApi,
} from '@velaros-ai/core/utils/SqliteMigrations'
import type BetterSqlite3 from 'better-sqlite3'

type DesktopDatabase = InstanceType<typeof BetterSqlite3>

/** Desktop 负责迁移前备份与保留数量，共享运行器负责事务和版本记录。 */
export interface DatabaseMigrationsApi {
  migrate(): void
}

const BackupInfix = '.pre-v'
const BackupSuffix = '.bak'
const BackupCount = 2

class DatabaseMigrations implements DatabaseMigrationsApi {
  private readonly log = Log.tag('DatabaseMigrations')
  private readonly runner: SqliteMigrationsApi

  public constructor(
    private readonly database: DesktopDatabase,
    migrations: readonly SqliteMigration[]
  ) {
    this.runner = createSqliteMigrations(database, migrations)
  }

  public migrate(): void {
    const status = this.runner.getStatus()
    if (isEmpty(status.pendingVersions)) return
    const backupPath = this.createBackup(status.currentVersion)
    try {
      this.runner.migrate()
      this.log.info('storage migrations applied', { versions: status.pendingVersions })
    } catch (cause) {
      throw new AppError('STORAGE', 'Database migration transaction rolled back', cause, {
        backupPath,
      })
    }
  }

  private createBackup(currentVersion: number): Nullable<string> {
    const databasePath = this.database.name
    if (this.database.memory || !databasePath || !existsSync(databasePath)) return null
    const tables = this.database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'"
      )
      .all()
    if (isEmpty(tables)) return null
    const backupPath = `${databasePath}${BackupInfix}${currentVersion}${BackupSuffix}`
    const staging = `${backupPath}.${randomUUID()}.tmp`
    try {
      // VACUUM INTO 包含 WAL 已提交数据；发布前保留上一份可恢复的备份。
      this.database.exec(`VACUUM INTO '${staging.replaceAll("'", "''")}'`)
      renameSync(staging, backupPath)
    } catch (cause) {
      throw new AppError('STORAGE', 'Failed to create database migration backup', cause, {
        databasePath,
        backupPath,
      })
    } finally {
      try {
        rmSync(staging, { force: true })
      } catch (error) {
        this.log.warn('failed to remove migration backup staging file', { error, staging })
      }
    }
    this.pruneBackups(databasePath, backupPath)
    return backupPath
  }

  private pruneBackups(databasePath: string, currentBackup: string): void {
    try {
      const prefix = `${basename(databasePath)}${BackupInfix}`
      readdirSync(dirname(databasePath))
        .filter(
          (name) =>
            name.startsWith(prefix) &&
            name.endsWith(BackupSuffix) &&
            /^\d+$/u.test(name.slice(prefix.length, -BackupSuffix.length))
        )
        .map((name) => join(dirname(databasePath), name))
        .filter((path) => path !== currentBackup)
        .map((path) => ({ path, modifiedAt: statSync(path).mtimeMs }))
        .sort((left, right) => right.modifiedAt - left.modifiedAt)
        .slice(BackupCount - 1)
        .forEach(({ path }) => rmSync(path, { force: true }))
    } catch (error) {
      this.log.warn('failed to prune database migration backups', { error })
    }
  }
}

/** 将产品备份策略接到共享事务迁移器。 */
export function createDatabaseMigrations(
  database: DesktopDatabase,
  migrations: readonly SqliteMigration[]
): DatabaseMigrationsApi {
  return new DatabaseMigrations(database, migrations)
}
