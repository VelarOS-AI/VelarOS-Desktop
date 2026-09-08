import { DatabaseSync } from 'node:sqlite'

import type { DataRootLockConnection } from '../../main/storage/core/DataRootLockConnection'

/** 语言宿主固定携带 Node 24；使用内置 SQLite，保持侧车无原生扩展依赖。 */
export function openDataRootLockConnection(path: string): DataRootLockConnection {
  const database = runSqliteOperation(() => new DatabaseSync(path, { timeout: 0 }))
  let open = true
  return {
    get open() { return open },
    exec(sql) { runSqliteOperation(() => database.exec(sql)) },
    close() { runSqliteOperation(() => database.close()); open = false },
  }
}

/** 将 Node 内置驱动的忙锁错误收敛为共享锁协议，其余错误保持 fail-closed。 */
function runSqliteOperation<T>(operation: () => T): T {
  try { return operation() } catch (error) {
    const sqliteError = error as Error & { code?: string; errcode?: number }
    if (sqliteError.code === 'ERR_SQLITE_ERROR' && (sqliteError.errcode === 5 || sqliteError.errcode === 6)) {
      throw Object.assign(sqliteError, {
        code: sqliteError.errcode === 5 ? 'SQLITE_BUSY' : 'SQLITE_LOCKED',
      })
    }
    throw error
  }
}
