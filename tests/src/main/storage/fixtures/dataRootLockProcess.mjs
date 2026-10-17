import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { Database } from 'bun:sqlite'
import { mock } from 'bun:test'
const root = process.env.VELAR_LOCK_PROBE_ROOT
if (!root?.includes('velaros-dataroot-lock-')) throw Error('isolated lock probe root required')
const repository = resolve(import.meta.dirname, '../../../../..')
const mode = process.env.VELAR_LOCK_PROBE_MODE ?? 'hold'
const group = process.env.VELAR_LOCK_PROBE_GROUP

const sqliteOperations = []
class ProbeDatabase {
  open = !0
  database
  constructor(path) {
    this.database = new Database(path)
    this.database.exec('PRAGMA busy_timeout = 0')
  }
  exec(sql) {
    try {
      this.database.exec(sql)
      sqliteOperations.push({ sql, result: 'ok' })
      if (group && sql === 'BEGIN EXCLUSIVE') {
        writeFileSync(join(root, `read-${group}-${process.pid}`), 'locked')
        waitFor(() => existsSync(join(root, `continue-${group}`)))
      }
    } catch (error) {
      sqliteOperations.push({ sql, error: error.code })
      throw error
    }
  }
  close() {
    this.database.close()
    this.open = !1
  }
}
mock.module('electron', () => ({ app: { getVersion: () => 'probe', getLocale: () => 'en-US' } }))
const { createDataRootLock } = await import(
  resolve(repository, 'src/main/infrastructure/storage/DataRootLock.ts')
)
const dataRootLock = createDataRootLock({
  dataRoot: () => root,
  version: () => 'probe',
  openConnection: (path) => new ProbeDatabase(path),
})
const { buildDataRootLockedDialog } = await import(
  resolve(repository, 'src/main/domain/rules/StartupDialogCopy.ts')
)
const metadataPath = join(root, 'run/velaros.lock')
const databasePath = join(root, 'run/velaros-lock.sqlite')
const resultPath = join(root, `result-${process.pid}.json`)
function writeResult(result) {
  writeFileSync(`${resultPath}.tmp`, JSON.stringify(result))
  renameSync(`${resultPath}.tmp`, resultPath)
}
const pause = new Int32Array(new SharedArrayBuffer(4))
const waitFor = (predicate) => {
  const deadline = Date.now() + 1e4
  while (!predicate()) {
    if (Date.now() > deadline) throw Error('lock probe barrier timed out')
    Atomics.wait(pause, 0, 0, 5)
  }
}
try {
  if (mode === 'write-failure') mkdirSync(metadataPath, { recursive: true })
  const acquisition = dataRootLock.acquire()
  let extra = {}
  if (mode === 'reentrant' && acquisition.acquired) {
    const original = readFileSync(metadataPath, 'utf8')
    const second = dataRootLock.acquire()
    const stableOwner = readFileSync(metadataPath, 'utf8') === original
    dataRootLock.release()
    const metadataRemoved = !existsSync(metadataPath)
    const lockDatabasePreserved = existsSync(databasePath)
    const third = dataRootLock.acquire()
    extra = { second, stableOwner, metadataRemoved, lockDatabasePreserved, third }
  }
  if (mode === 'foreign-metadata' && acquisition.acquired) {
    const record = JSON.parse(readFileSync(metadataPath, 'utf8'))
    writeFileSync(metadataPath, JSON.stringify({ ...record, ownerId: 'another-owner' }))
    dataRootLock.release()
    extra = { foreignMetadataPreserved: existsSync(metadataPath) }
  }
  const result = { pid: process.pid, sqliteOperations, ...acquisition, ...extra }
  if (!acquisition.acquired) result.dialog = buildDataRootLockedDialog(acquisition.heldBy)
  writeResult(result)
  if (mode === 'hold') waitFor(() => existsSync(join(root, `release-${process.pid}`)))
  dataRootLock.release()
  if (mode === 'write-failure') rmSync(metadataPath, { recursive: true, force: true })
} catch (error) {
  writeResult({
      error: {
        code: error.code,
        message: String(error),
      },
    })
  dataRootLock.release()
  if (mode === 'write-failure') rmSync(metadataPath, { recursive: true, force: true })
}
