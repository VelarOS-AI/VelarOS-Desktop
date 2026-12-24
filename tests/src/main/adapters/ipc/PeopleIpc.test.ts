// 使用真实 IPC 注册、参数校验与来源门验证人员及记忆产品接缝。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'

for (const scenario of ['people', 'memory', 'scheduled-tasks']) {
  void test(`built-in IPC follows activation and validates requests: ${scenario}`, () => {
    const output = execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, '../../ipc/fixtures/ipcLifecycle.mjs'), scenario],
      { encoding: 'utf8', timeout: 10_000 }
    )
    assert.match(output, /IPC lifecycle verified/)
  })
}
