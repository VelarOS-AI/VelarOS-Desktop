import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('activate and second-instance focus obey shutdown, including renderer loading in flight', () => {
  const output = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/windowShutdown.mjs')],
    {
      encoding: 'utf8',
      timeout: 10_000,
    }
  )
  assert.match(output, /window shutdown regressions passed/u)
})
