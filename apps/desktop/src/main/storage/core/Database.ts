import { isString,Log } from '@velaros-ai/core'
import { MemoryConfig } from '@velaros-ai/core/constants/storage'
import BetterSqlite3 from 'better-sqlite3'

import { StorageMigrations } from '../migrations'
import { MigrationManager, type MigrationStatus } from '../migrations/MigrationManager'

import { storagePathService } from './PathService'
import { Singleton } from './Singleton'

const log = Log.tag('Database')
type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/**
 * 本地 SQLite 数据库管理器。
 *
 * 负责延迟创建 better-sqlite3 连接、配置连接参数、执行迁移，并向各个 store 提供同一个实例。
 */
class DatabaseManager extends Singleton {
  private instance: Nullable<SQLiteDatabase> = null

  constructor() {
    super()
  }

  /**
   * 获取数据库实例；首次调用时同步打开连接并执行所有待应用迁移。
   *
   * 由于 better-sqlite3 的构造与 pragma/迁移全部同步，函数本身不是异步的——
   * 这意味着模块加载期内的多次调用不会出现初始化竞态，但调用方仍应通过同一个
   * 单例 `databaseManager` 访问，不要自行 new。
   */
  public getInstance(): SQLiteDatabase {
    if (this.instance) return this.instance

    const databasePath = storagePathService.getDatabasePath()
    const database = new BetterSqlite3(databasePath, {
      timeout: MemoryConfig.SQLITE_BUSY_TIMEOUT_MS,
    })

    try {
      this.configureConnection(database)
      const migrationManager = new MigrationManager(database, StorageMigrations)
      // 迁移失败会直接抛错，避免在错误 schema 上继续写入数据。
      migrationManager.migrate()
    } catch (error) {
      database.close()
      throw error
    }
    this.instance = database
    log.info('local database ready', { path: databasePath })
    return database
  }

  /** 关闭数据库连接，通常用于应用退出或测试清理。 */
  public close(): void {
    if (!this.instance) return
    this.instance.close()
    this.instance = null
    log.info('local database closed')
  }

  /** 查看当前迁移状态。 */
  public getMigrationStatus(): Nullable<MigrationStatus> {
    if (!this.instance) return null
    const migrationManager = new MigrationManager(this.instance, StorageMigrations)
    return migrationManager.getStatus()
  }

  /** 配置 SQLite 连接参数。 */
  private configureConnection(database: SQLiteDatabase): void {
    // WAL + NORMAL 在桌面应用里兼顾并发读写和性能。
    database.pragma('foreign_keys = ON')
    const journalMode = database.pragma('journal_mode = WAL', { simple: true })
    database.pragma('synchronous = NORMAL')
    database.pragma('temp_store = MEMORY')

    log.info('database connection configured', {
      journalMode:isString(journalMode) ? journalMode : 'unknown',
    })
  }
}

export const databaseManager = new DatabaseManager()
export type { DatabaseManager }
