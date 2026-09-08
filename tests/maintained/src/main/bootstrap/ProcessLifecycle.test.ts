import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

void test('repeated Electron quit and SIGTERM wait for resources and logs before releasing ownership', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/processLifecycleQuit.ts')],
    { timeout: 10_000 }
  )
  assert.match(stdout, /graceful shutdown ordering verified/u)
})
