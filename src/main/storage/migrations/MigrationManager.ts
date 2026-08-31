import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { isEmpty, last, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type BetterSqlite3 from 'better-sqlite3'

import type { StorageMigration } from './MigrationTypes'

const log = Log.tag('MigrationManager')
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/** 迁移前备份文件名：`<数据库文件名>.pre-v<迁移前版本>.bak`。 */
const BACKUP_INFIX = '.pre-v'
const BACKUP_SUFFIX = '.bak'
/** 保留的迁移前备份份数（含本次），更旧的在备份成功后清理。 */
const MAX_BACKUP_COUNT = 2

/** schema_migrations 表中的一行记录。 */
interface MigrationRow {
  version: number
  name: string
  applied_at: number
}

/** 当前数据库迁移状态。 */
interface MigrationStatus {
  currentVersion: number
  latestVersion: number
  pendingVersions: number[]
}

/**
 * SQLite 迁移管理器。
 *
 * 启动时读取 schema_migrations，按版本顺序执行尚未应用的迁移，
 * 每个迁移的 SQL 和版本记录放在同一个事务里，避免半应用状态。
 *
 * 事务只挡得住 SQL 错误，挡不住「语法正确但把数据改坏」的逻辑错误，因此执行任何 pending
 * 迁移之前先把数据库文件整份快照到 `.pre-v<N>.bak`：迁移失败自动回滚到该快照，
 * 迁移「成功但写坏」则留给用户/客服一份可手工恢复的副本。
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

    const appliedVersions = new Set(rows.map((row) => row.version))
    const currentVersion = last(rows)?.version ?? 0
    const latestVersion = last(this.migrations)?.version ?? 0

    // 数据库比代码新：继续用旧代码写入会打碎新版本写下的数据，只能 fail-closed。
    // 但要带上人话与恢复路径，别让用户只看到一句技术错误。
    if (currentVersion > latestVersion) {
      throw this.createSchemaAheadError(currentVersion, latestVersion)
    }

    // 曾经这里要求已应用版本号严格 1..N 连续，缺一个就拒绝启动。但缺口是可以合法出现的
    // （例如某条迁移随可选 mod 被移除后又装回），拿启动失败去惩罚它没有任何收益：
    // 已应用但本版本不认识的版本号只告警，缺失的已知版本号则在本次迁移里补齐。
    const unknownVersions = rows
      .map((row) => row.version)
      .filter((version) => !this.migrations.some((migration) => migration.version === version))
    if (!isEmpty(unknownVersions)) {
      log.warn('storage migration history contains versions unknown to this build', {
        unknownVersions,
        currentVersion,
        latestVersion,
      })
    }

    const pendingVersions = this.migrations
      .map((migration) => migration.version)
      .filter((version) => !appliedVersions.has(version))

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

    // 备份必须在任何 pending 迁移之前、且在事务之外完成。
    const backupPath = this.createPreMigrationBackup(status.currentVersion)

    const appliedAt = Date.now()
    const applyMigration = this.database.transaction((migration: StorageMigration) => {
      // schema 变更和 schema_migrations 写入必须原子完成，否则下次启动无法准确恢复。
      if (migration.up) migration.up(this.database)
      else if (migration.upSql) this.database.exec(migration.upSql)
      else {
        throw new AppError(
          'STORAGE',
          `migration v${migration.version} (${migration.name}) has no implementation`
        )
      }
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
        // 迁移失败：先把数据库恢复到迁移前快照，让用户至少能退回旧版本继续用，
        // 再附加 migration 上下文冒泡，让上层日志与崩溃报告能立刻定位到失败的版本。
        const restored = this.restoreFromBackup(backupPath)
        throw new AppError(
          'STORAGE',
          `migration v${migration.version} (${migration.name}) failed`,
          error,
          { version: migration.version, name: migration.name, backupPath, restored }
        )
      }
    }
  }

  /**
   * 迁移前把数据库整份快照到 `<db>.pre-v<迁移前版本>.bak`。
   *
   * 返回备份路径；内存库等没有文件可备份的场景返回 null。备份失败按拒绝迁移处理：
   * 迁移一旦写坏数据就不可逆，宁可这次启动失败也不能在没有退路的情况下动用户的库。
   */
  private createPreMigrationBackup(currentVersion: number): Nullable<string> {
    const databasePath = this.database.name
    if (this.database.memory || isEmpty(databasePath) || !existsSync(databasePath)) return null
    // 空库（首次启动建基线）没有任何用户数据可丢，不必留副本。
    if (this.hasNoUserData()) return null

    const backupPath = `${databasePath}${BACKUP_INFIX}${currentVersion}${BACKUP_SUFFIX}`
    try {
      if (existsSync(backupPath)) rmSync(backupPath, { force: true })
      // 用 VACUUM INTO 而不是直接 copyFile 主库文件：WAL 模式下主库文件可能落后于已提交事务，
      // VACUUM INTO 写出的是含 WAL 已提交内容的一致快照，且是单个自包含文件（无需连带 -wal/-shm）。
      this.database.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`)
    } catch (error) {
      throw new AppError(
        'STORAGE',
        `数据库迁移前备份失败：无法写出 ${backupPath}。为避免迁移写坏数据后无法恢复，本次升级已中止。请确认磁盘剩余空间与数据目录写入权限后重新启动。`,
        error,
        { databasePath, backupPath, currentVersion }
      )
    }

    log.info('pre-migration database backup created', { backupPath, currentVersion })
    this.pruneOldBackups(databasePath)
    return backupPath
  }

  /**
   * 迁移失败后把数据库文件回滚到迁移前快照。
   *
   * 返回是否真的恢复成功，供错误上下文如实记录。恢复失败不再抛新错误——
   * 真正要冒泡的是迁移失败本身，备份文件仍留在盘上可人工恢复。
   */
  private restoreFromBackup(backupPath: Nullable<string>): boolean {
    if (!backupPath || !existsSync(backupPath)) return false

    const databasePath = this.database.name
    try {
      // 覆盖文件之前必须断开连接，否则打开中的句柄与新文件内容对不上。
      // 迁移失败后这条连接注定被上层关掉，提前 close 是安全的（close 可重复调用）。
      if (this.database.open) this.database.close()
      copyFileSync(backupPath, databasePath)
      // -wal / -shm 属于被覆盖掉的那个库，留着会和恢复出的主库不一致。
      rmSync(`${databasePath}-wal`, { force: true })
      rmSync(`${databasePath}-shm`, { force: true })
      log.info('database restored from pre-migration backup', { backupPath })
      return true
    } catch (error) {
      log.caught('failed to restore database from pre-migration backup', error)
      return false
    }
  }

  /** 除 schema_migrations 外没有任何用户表：视为空库。 */
  private hasNoUserData(): boolean {
    const row = this.database
      .prepare(
        `
        SELECT count(*) AS count FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'
      `
      )
      .get() as { count: number }
    return row.count === 0
  }

  /** 只保留最近 MAX_BACKUP_COUNT 份迁移前备份，避免历史副本把数据目录撑爆。 */
  private pruneOldBackups(databasePath: string): void {
    try {
      const directory = dirname(databasePath)
      const prefix = `${basename(databasePath)}${BACKUP_INFIX}`
      readdirSync(directory)
        .filter((name) => name.startsWith(prefix) && name.endsWith(BACKUP_SUFFIX))
        .map((name) => join(directory, name))
        .map((path) => ({ path, modifiedAt: statSync(path).mtimeMs }))
        .sort((left, right) => right.modifiedAt - left.modifiedAt)
        .slice(MAX_BACKUP_COUNT)
        .forEach(({ path }) => rmSync(path, { force: true }))
    } catch (error) {
      // 清理失败只是多占磁盘，不影响迁移与恢复的正确性。
      log.warn('failed to prune old migration backups', { error })
    }
  }

  /** 数据库版本高于本版本代码支持的版本：给一条用户看得懂、能自救的错误。 */
  private createSchemaAheadError(currentVersion: number, latestVersion: number): AppError {
    const databasePath = this.database.name
    return new AppError(
      // 独立错误码：上层（Bootstrap / 崩溃上报）可据此弹出原生对话框而不是当作普通存储错误。
      'STORAGE_SCHEMA_AHEAD',
      [
        '你的本地数据是由更新版本的 VelarOS 创建的，当前版本无法安全读写，已取消启动以防数据损坏。',
        `数据库结构版本：v${currentVersion}；当前版本支持到：v${latestVersion}。`,
        '请升级到最新版本的 VelarOS；如果需要继续使用当前版本，可从数据目录里的迁移前备份（*.pre-v*.bak）恢复。',
        `数据目录：${dirname(databasePath)}`,
      ].join('\n'),
      undefined,
      {
        databaseVersion: currentVersion,
        supportedVersion: latestVersion,
        databasePath,
        dataDirectory: dirname(databasePath),
      }
    )
  }

  /** 迁移清单版本号必须严格递增且不复用；连续性由 check:migrations 门禁在构建期保证。 */
  private assertMigrationPlan(): void {
    this.migrations.forEach((migration, index) => {
      const previousVersion = index === 0 ? 0 : this.migrations[index - 1].version
      if (migration.version <= previousVersion) {
        throw new AppError(
          'STORAGE',
          `invalid storage migration plan: v${migration.version} must be greater than v${previousVersion}`,
          undefined,
          { previousVersion, actualVersion: migration.version, name: migration.name }
        )
      }
      if (Boolean(migration.upSql) === Boolean(migration.up)) {
        throw new AppError(
          'STORAGE',
          `migration v${migration.version} (${migration.name}) must define exactly one of upSql or up`
        )
      }
    })
  }
}
