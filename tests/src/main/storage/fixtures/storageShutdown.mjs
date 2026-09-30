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
  close() {
    calls.push('lock')
    if (failClose) { failClose = false; throw new Error('probe close failure') }
  }
}
mock.module('better-sqlite3', () => ({ default: Database }))
mock.module('electron', () => ({ default: { app: { isPackaged: true, getPath: () => root, getVersion: () => 'test' } } }))
process.env.VELAROS_DATA_ROOT = root
try {
  const { dataRootLock, closeStorage } = await import(resolve(import.meta.dirname, '../../../../../src/main/bootstrap/assembly/SharedResources.ts'))
  assert.equal(dataRootLock.acquire().acquired, true)
  assert.equal(existsSync(join(root, 'run/velaros.lock')), true)
  // 释放失败只记日志，不向退出流程抛；退出事件再来一次时重试。
  closeStorage()
  assert.deepEqual(calls, ['lock'])
  closeStorage()
  assert.deepEqual(calls, ['lock', 'lock'])
  assert.equal(existsSync(join(root, 'run/velaros.lock')), false)
  closeStorage()
  assert.deepEqual(calls, ['lock', 'lock'])
  console.info('storage shutdown verified')
} finally { rmSync(root, { recursive: true, force: true }) }
