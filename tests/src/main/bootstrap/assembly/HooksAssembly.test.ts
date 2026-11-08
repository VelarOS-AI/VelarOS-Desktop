import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

void test('Hook 端口只在缺省时取默认值，非法显式配置不能静默换端口', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(import.meta.dirname, '../fixtures/hookTransport.mjs')],
    { timeout: 10_000 }
  )
  assert.match(stdout, /hook transport port verified/u)
})
