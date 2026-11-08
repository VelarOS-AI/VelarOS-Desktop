import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('hidden web pages evaluate current content, report blocked downloads and release cancelled page grants', () => {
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
