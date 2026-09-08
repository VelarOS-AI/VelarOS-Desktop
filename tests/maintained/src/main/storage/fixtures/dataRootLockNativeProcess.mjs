import { existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = process.env.VELAR_LOCK_PROBE_ROOT
if (!root?.includes('velaros-dataroot-lock-')) throw new Error('isolated lock probe root required')
const repository = resolve(import.meta.dirname, '../../../../../..')
const headless = process.env.VELAR_LOCK_PROBE_DRIVER === 'headless'
const { openDataRootLockConnection } = await import(pathToFileURL(resolve(repository, headless
  ? 'src/sidecar-host/adapters/HeadlessDataRootLockConnection.ts'
  : 'src/main/storage/core/DataRootLockConnection.ts')).href)
let database
try {
  database = openDataRootLockConnection(join(root, 'run/velaros-lock.sqlite'))
  database.exec('PRAGMA journal_mode = DELETE')
  database.exec('BEGIN EXCLUSIVE')
  writeFileSync(join(root, `result-${process.pid}.json`), JSON.stringify({ pid: process.pid, acquired: true }))
  if (process.env.VELAR_LOCK_PROBE_MODE === 'hold') {
    const wait = new Int32Array(new SharedArrayBuffer(4))
    const deadline = Date.now() + 10_000
    while (!existsSync(join(root, `release-${process.pid}`))) {
      if (Date.now() > deadline) throw new Error('lock probe release timed out')
      Atomics.wait(wait, 0, 0, 5)
    }
  }
} catch (error) {
  writeFileSync(join(root, `result-${process.pid}.json`), JSON.stringify({ error: { code: error.code, message: String(error) } }))
} finally {
  database?.close()
}
