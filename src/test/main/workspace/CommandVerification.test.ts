/**
 * @test-meta
 * title: 命令验证摘要
 * summary: 主进程 · 工作区：验证命令输出截断不会被误判为完整通过。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { CommandVerification } from '../../../main/workspace/storage/commands/Verification'

test('CommandVerification marks successful but truncated output as unknown', () => {
  const summary = new CommandVerification().summarize(
    'npm test',
    'all visible tests passed',
    '',
    false,
    true,
    true
  )

  assert.equal(summary.status, 'unknown')
  assert.equal(summary.issues.some((issue) => issue.includes('truncated')), true)
})
