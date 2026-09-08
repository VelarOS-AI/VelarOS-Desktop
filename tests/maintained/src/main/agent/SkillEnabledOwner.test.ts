import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

for (const scenario of ['local-disable', 'local-reenable', 'mod-toggle']) {
  void test(`技能启停按当前生效来源更新并刷新模型目录：${scenario}`, async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/skillEnabledOwner.mjs'), scenario],
      { timeout: 10_000 }
    )
    assert.match(stdout, /skill ownership verified/u)
  })
}
