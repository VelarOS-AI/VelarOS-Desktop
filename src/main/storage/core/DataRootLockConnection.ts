import BetterSqlite3 from 'better-sqlite3'

/** 仅供数据根互斥使用；业务数据库和迁移不共享这条连接。 */
export interface DataRootLockConnection {
  readonly open: boolean
  exec(sql: string): void
  close(): void
}

export function openDataRootLockConnection(path: string): DataRootLockConnection {
  return new BetterSqlite3(path, { timeout: 0 })
}
