/**
 * @test-meta
 * title: Kernel Tool Loop Guard
 * summary: 主进程 · 智能体：验证工具风暴和重复写入成功的 host-side guard。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KernelToolLoopGuard } from '@velaros/agent-runtime'
import { isKernelWriteLikeTool } from '@velaros/agent-runtime'

test('KernelToolLoopGuard blocks repeated write-like success with identical arguments', () => {
  const guard = new KernelToolLoopGuard()
  const input = {
    toolName: 'write_file',
    args: { path: 'src/a.ts', content: 'same' },
    writeLike: true,
  }

  assert.equal(guard.checkRepeatedWriteLikeSuccess(input), null)
  guard.recordSuccess(input)
  assert.equal(guard.checkRepeatedWriteLikeSuccess(input), null)
  guard.recordSuccess(input)

  const blocked = guard.checkRepeatedWriteLikeSuccess(input)
  assert.match(blocked ?? '', /already succeeded 2 times/)
})

test('KernelToolLoopGuard treats mutating shell commands as write-like', () => {
  assert.equal(
    isKernelWriteLikeTool({
      toolName: 'ws_run_command',
      permissions: ['process:exec'],
      args: { command: 'echo hello > prompt.txt' },
    }),
    true
  )
  assert.equal(
    isKernelWriteLikeTool({
      toolName: 'bash',
      permissions: ['process:exec'],
      args: { command: `python -c "open('prompt.txt', 'w').write('hello')"` },
    }),
    true
  )
  assert.equal(
    isKernelWriteLikeTool({
      toolName: 'ws_run_command',
      permissions: ['process:exec'],
      args: { command: 'time touch prompt.txt' },
    }),
    true
  )
  assert.equal(
    isKernelWriteLikeTool({
      toolName: 'ws_run_command',
      permissions: ['process:exec'],
      args: { command: 'gh pr checkout 123' },
    }),
    true
  )
  assert.equal(
    isKernelWriteLikeTool({
      toolName: 'ws_run_command',
      permissions: ['process:exec'],
      args: { command: 'go test ./internal/agent' },
    }),
    false
  )
})

test('KernelToolLoopGuard nudges after three identical failure batches', () => {
  const guard = new KernelToolLoopGuard()
  const batch = [
    { toolName: 'edit_file', error: 'base revision mismatch' },
    { toolName: 'apply_patch', error: 'base revision mismatch' },
  ]

  assert.equal(guard.recordFailureBatch(batch), null)
  assert.equal(guard.recordFailureBatch(batch), null)

  const message = guard.recordFailureBatch(batch)
  assert.match(message ?? '', /failed 3 times in a row/)
})
