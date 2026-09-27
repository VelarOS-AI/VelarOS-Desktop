import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('hidden web pages run scripts on the main frame (through DevTools when the page forbids scripts), cancel downloads and report file downloads', () => {
  const output = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/webSearchPages.mjs')],
    {
      encoding: 'utf8',
      timeout: 10_000,
    }
  )
  assert.match(output, /web search page regressions passed/u)
})
