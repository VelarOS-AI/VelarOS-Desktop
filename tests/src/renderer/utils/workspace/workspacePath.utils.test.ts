// 在独立进程中注入真实平台适配器，工作区匹配与查看器相对路径共用正式路径规则。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

for (const platform of ['linux', 'darwin', 'win32']) {
  void test(`workspace paths follow the actual ${platform} root and case rules`, () => {
    const output = execFileSync(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/workspacePaths.mjs'), platform],
      { encoding: 'utf8', timeout: 10_000 }
    )
    assert.match(output, /Workspace path projections verified/u)
  })
}
