import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

for (const scenario of [
  'blocked-disposal',
  'preview-close',
  'failed-close',
  'reentrant-close',
  'speech-close',
  'consent-close',
  'consent-failed',
  'cli-close',
  'cli-failed',
  'output-close',
  'workspace-close',
  'attachment-close',
  'stream-close',
  'stream-failed',
  'engine-close',
  'engine-failed',
]) {
  test(`application shutdown closes chat admission before pending cleanup: ${scenario}`, async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/mainServicesShutdown.mjs'), scenario],
      { timeout: 10_000 }
    )
    assert.match(stdout, /main services shutdown verified/u)
  })
}
