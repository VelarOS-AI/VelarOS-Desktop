/**
 * @test-meta
 * title: 执行引导队列
 * summary: 领域 · 执行：验证运行中用户引导只被消费一次。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ExecutionGuidanceQueue } from '@velaros/agent-runtime'

test('ExecutionGuidanceQueue consumes guidance once in FIFO order', () => {
  const queue = new ExecutionGuidanceQueue()

  assert.equal(queue.enqueue('execution-1', { role: 'user', content: 'first' }), true)
  assert.equal(queue.enqueue('execution-1', { role: 'user', content: 'second' }), true)

  assert.deepEqual(queue.consume('execution-1'), { role: 'user', content: 'first' })
  assert.deepEqual(queue.consume('execution-1'), { role: 'user', content: 'second' })
  assert.equal(queue.consume('execution-1'), null)
})

test('ExecutionGuidanceQueue ignores blank user guidance and clears by execution', () => {
  const queue = new ExecutionGuidanceQueue()

  assert.equal(queue.enqueue('execution-1', { role: 'user', content: '   ' }), false)
  assert.equal(queue.enqueue('execution-1', { role: 'assistant', content: 'not user' }), false)
  assert.equal(queue.enqueue('execution-1', { role: 'user', content: 'keep' }), true)
  assert.equal(queue.enqueue('execution-2', { role: 'user', content: 'other' }), true)

  queue.clear('execution-1')

  assert.equal(queue.consume('execution-1'), null)
  assert.deepEqual(queue.consume('execution-2'), { role: 'user', content: 'other' })
})
