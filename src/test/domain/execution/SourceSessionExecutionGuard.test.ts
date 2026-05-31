/**
 * @test-meta
 * title: 来源会话执行守卫
 * summary: 领域 · 执行：验证来源会话执行守卫的核心行为与回归场景。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SourceSessionGuard } from '@velaros/agent-runtime'

test('SourceSessionGuard supersedes active executions for the same source session', () => {
  const guard = new SourceSessionGuard()
  const first = guard.start('session-1', 'execution-1')

  assert.equal(first.generation, 1)
  assert.equal(first.supersededExecutionId, null)
  assert.equal(first.abortController.signal.aborted, false)
  assert.equal(guard.getActiveExecutionId('session-1'), 'execution-1')

  const second = guard.start('session-1', 'execution-2')

  assert.equal(second.generation, 2)
  assert.equal(second.supersededExecutionId, 'execution-1')
  assert.equal(first.abortController.signal.aborted, true)
  assert.equal(first.abortController.signal.reason, '运行被新的请求取代。')
  assert.equal(guard.getActiveExecutionId('session-1'), 'execution-2')
})

test('SourceSessionGuard only lets the current generation finish the session', () => {
  const guard = new SourceSessionGuard()
  const first = guard.start('session-1', 'execution-1')
  const second = guard.start('session-1', 'execution-2')

  assert.equal(guard.finish('session-1', first.generation), false)
  assert.equal(guard.getActiveExecutionId('session-1'), 'execution-2')

  assert.equal(guard.finish('session-1', second.generation), true)
  assert.equal(guard.getActiveExecutionId('session-1'), null)
})

test('SourceSessionGuard aborts the active execution without clearing it prematurely', () => {
  const guard = new SourceSessionGuard()
  const execution = guard.start('session-1', 'execution-1')

  assert.equal(guard.abort('missing-session'), null)
  assert.equal(guard.abort('session-1', 'stop now'), 'execution-1')
  assert.equal(execution.abortController.signal.aborted, true)
  assert.equal(execution.abortController.signal.reason, 'stop now')
  assert.equal(guard.getActiveExecutionId('session-1'), 'execution-1')
})
