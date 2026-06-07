/**
 * @test-meta
 * title: Sub-agent guidance relay registry
 * summary: 领域 · 执行：验证活跃子 Agent 注册与 relay FIFO 消费。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SubAgentGuidanceRelayRegistry } from '@velaros/agent-runtime'

test('SubAgentGuidanceRelayRegistry consumes relay messages in FIFO order', () => {
  const registry = new SubAgentGuidanceRelayRegistry()
  const handle = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-1',
    title: 'Scan auth',
    description: 'Read auth module',
    prompt: 'Inspect src/auth',
    agentName: 'Scout',
    subagentType: 'explore',
  })

  assert.equal(registry.enqueueRelay('execution-1', 'thread-1', 'first relay'), true)
  assert.equal(registry.enqueueRelay('execution-1', 'thread-1', 'second relay'), true)
  assert.deepEqual(handle.consumeRelayedGuidance(), 'first relay')
  assert.deepEqual(handle.consumeRelayedGuidance(), 'second relay')
  assert.equal(handle.consumeRelayedGuidance(), null)
})

test('SubAgentGuidanceRelayRegistry unregisters workers and clears execution', () => {
  const registry = new SubAgentGuidanceRelayRegistry()
  registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-1',
    title: 'Edit auth',
    description: null,
    prompt: 'Fix login bug',
    agentName: 'Forge',
    subagentType: 'edit',
  })

  assert.equal(registry.listActiveWorkers('execution-1').length, 1)
  registry.unregisterWorker('execution-1', 'thread-1')
  assert.equal(registry.listActiveWorkers('execution-1').length, 0)
  assert.equal(registry.enqueueRelay('execution-1', 'thread-1', 'too late'), false)

  registry.registerWorker({
    executionId: 'execution-2',
    threadId: 'thread-2',
    title: 'Verify',
    description: null,
    prompt: 'Run tests',
    agentName: 'Beacon',
    subagentType: 'verify',
  })
  registry.clearExecution('execution-2')
  assert.equal(registry.listActiveWorkers('execution-2').length, 0)
})
