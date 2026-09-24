import { AppError } from '@velaros-ai/core/error'
import { Log } from '@velaros-ai/core'
import type BetterSqlite3 from 'better-sqlite3'

type DesktopDatabase = InstanceType<typeof BetterSqlite3>

export interface DatabaseManagerOptions {
  open(): DesktopDatabase
  initialize(database: DesktopDatabase): void
}

/** 应用数据库连接的唯一所有者；退出后永久停止开放连接。 */
export interface DatabaseManagerApi {
  /** 首次调用同步打开并初始化；失败时关闭连接后允许重试。 */
  getInstance(): DesktopDatabase
  /** 关闭失败保留连接，以便退出钩子再次尝试。 */
  close(): void
}

class DatabaseManager implements DatabaseManagerApi {
  private readonly log = Log.tag('Database')
  private instance?: DesktopDatabase
  private stopped = false
  private ready = false
  private initializing = false

  public constructor(private readonly options: DatabaseManagerOptions) {}

  public getInstance(): DesktopDatabase {
    if (this.stopped) throw new AppError('STORAGE', 'Application database is closed')
    if (this.initializing) throw new AppError('STORAGE', 'Database initialization cannot reenter')
    if (this.ready && this.instance) return this.instance
    // 初始化失败且关闭失败时，先收回旧连接，避免泄漏后再开第二份。
    this.instance?.close()
    this.instance = undefined
    const database = this.options.open()
    this.instance = database
    this.initializing = true
    try {
      this.options.initialize(database)
      if (this.stopped)
        throw new AppError('STORAGE', 'Application database closed during initialization')
    } catch (error) {
      try {
        database.close()
        this.instance = undefined
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Database initialization and cleanup failed'
        )
      }
      throw error
    } finally {
      this.initializing = false
    }
    this.ready = true
    this.log.info('local database ready', { path: database.name })
    return database
  }

  public close(): void {
    this.stopped = true
    this.instance?.close()
    this.instance = undefined
    this.ready = false
  }
}

/** 创建延迟连接所有者，原生驱动与数据库迁移由组合根注入。 */
export function createDatabaseManager(options: DatabaseManagerOptions): DatabaseManagerApi {
  return new DatabaseManager(options)
}
