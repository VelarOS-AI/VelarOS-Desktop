import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mock } from 'bun:test'

const root = mkdtempSync(join(tmpdir(), 'velaros-storage-shutdown-'))
const calls = []
let failClose = true
class Database {
  constructor(path) { this.name = path }
  exec() {}
  pragma() {}
  prepare(source) {
    return { all: () => source.includes('sqlite_master') ? [{ name: 'schema_migrations' }] : [1, 2, 3, 4, 5].map((version) => ({ version })) }
  }
  close() {
    if (this.name.endsWith('vela.sqlite')) {
      calls.push('database')
      if (failClose) { failClose = false; throw new Error('probe close failure') }
    } else calls.push('lock')
  }
}
mock.module('better-sqlite3', () => ({ default: Database }))
mock.module('electron', () => ({ default: { app: { isPackaged: true, getPath: () => root, getVersion: () => 'test' } } }))
process.env.VELAROS_DATA_ROOT = root
try {
  const { databaseManager, dataRootLock, closeStorage } = await import(resolve(import.meta.dirname, '../../../../../../src/main/platform/bootstrap/assembly/SharedResources.ts'))
  assert.equal(dataRootLock.acquire().acquired, true)
  databaseManager.getInstance()
  closeStorage()
  assert.deepEqual(calls, ['database'])
  assert.equal(existsSync(join(root, 'run/velaros.lock')), true)
  assert.throws(() => databaseManager.getInstance(), /closed/)
  closeStorage()
  assert.deepEqual(calls, ['database', 'database', 'lock'])
  assert.equal(existsSync(join(root, 'run/velaros.lock')), false)
  closeStorage()
  assert.deepEqual(calls, ['database', 'database', 'lock'])
  console.log('storage shutdown verified')
} finally { rmSync(root, { recursive: true, force: true }) }
