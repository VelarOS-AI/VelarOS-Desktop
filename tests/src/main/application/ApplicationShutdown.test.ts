import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

for (const mode of ['normal', 'close-failure'])
  void test(`shutdown completes after ${mode} and repeated requests share cleanup`, async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/applicationQuit.ts'), mode],
      { timeout: 10_000 }
    )
    assert.match(stdout, /graceful shutdown ordering verified/u)
  })
