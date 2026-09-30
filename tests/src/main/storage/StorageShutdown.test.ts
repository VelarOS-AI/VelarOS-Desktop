import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

void test('application storage releases directory ownership and retries a failed release', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/storageShutdown.mjs')],
    { timeout: 10_000 }
  )
  assert.match(stdout, /storage shutdown verified/)
})
