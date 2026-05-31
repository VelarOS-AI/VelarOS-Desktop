/**
 * @test-meta
 * title: 工作区发布门禁
 * summary: 发布契约：验证工作区包发布门禁与构建产物约束。
 * area: packages
 */
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { test } from 'node:test'

test('workspace package exposes the 1.0 release preflight gate', async () => {
  const pkg = JSON.parse(
    await fs.readFile(path.resolve(import.meta.dirname, '../package.json'), 'utf8')
  )

  assert.equal(
    pkg.scripts['preflight:1.0'],
    'node ../../scripts/workspace/preflight-1-0.mjs'
  )
  assert.match(pkg.version, /^1\.0\.\d+(?:-.+)?$/)
})
