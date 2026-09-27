import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

for (const scenario of ['coalesced', 'quit-cancels', 'production', 'failed-retry']) {
  void test(`application owns development relaunch: ${scenario}`, async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/applicationRelaunch.ts'), scenario],
      { timeout: 10_000 }
    )
    assert.match(stdout, /application relaunch verified/)
  })
}
