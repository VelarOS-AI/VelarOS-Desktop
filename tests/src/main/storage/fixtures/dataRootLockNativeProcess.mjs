import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import BetterSqlite3 from 'better-sqlite3'

import { createExclusiveSqliteLock } from '@velaros-ai/core/utils/ExclusiveSqliteLock'

const root = process.env.VELAR_LOCK_PROBE_ROOT
if (!root?.includes('velaros-dataroot-lock-')) throw new Error('isolated lock probe root required')
const builtin = process.env.VELAR_LOCK_PROBE_DRIVER === 'builtin'
const openConnection = builtin
  ? (path) => new DatabaseSync(path, { timeout: 0 })
  : (path) => new BetterSqlite3(path, { timeout: 0 })
const lock = createExclusiveSqliteLock(() => openConnection(join(root, 'run/velaros-lock.sqlite')))
try {
  const acquired = lock.acquire()
  writeFileSync(join(root, `result-${process.pid}.json`), JSON.stringify({ pid: process.pid, acquired }))
  if (process.env.VELAR_LOCK_PROBE_MODE === 'hold') {
    const wait = new Int32Array(new SharedArrayBuffer(4))
    const deadline = Date.now() + 10_000
    while (!existsSync(join(root, `release-${process.pid}`))) {
      if (Date.now() > deadline) throw new Error('lock probe release timed out')
      Atomics.wait(wait, 0, 0, 5)
    }
  }
} catch (error) {
  writeFileSync(join(root, `result-${process.pid}.json`), JSON.stringify({ error: { code: error.errcode === 5 ? 'SQLITE_BUSY' : error.errcode === 6 ? 'SQLITE_LOCKED' : error.code, message: String(error) } }))
} finally {
  lock.release()
}
