import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('the placeholder webview is admitted without loading it, other initial pages are blocked', () => {
  const output = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/embeddedWebviews.mjs')],
    {
      encoding: 'utf8',
      timeout: 10_000,
    }
  )
  assert.match(output, /embedded webview regressions passed/u)
})
