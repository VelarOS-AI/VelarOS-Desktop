import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

void test('cancelled quit retains live services and repeated quit or SIGTERM releases ownership only after accepted close', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/applicationQuit.ts')],
    { timeout: 10_000 }
  )
  assert.match(stdout, /graceful shutdown ordering verified/u)
})
