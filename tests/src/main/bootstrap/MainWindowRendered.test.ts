import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('the launch smoke only counts a main window whose root actually rendered', () => {
  const output = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/mainWindowRendered.mjs')],
    {
      encoding: 'utf8',
      timeout: 15_000,
    }
  )
  assert.match(output, /main window render probe passed/u)
})
