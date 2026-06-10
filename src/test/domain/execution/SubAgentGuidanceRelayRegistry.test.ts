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

test('SubAgentGuidanceRelayRegistry exposes per-worker abort handles', () => {
  const registry = new SubAgentGuidanceRelayRegistry()
  const handle = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-1',
    title: 'Scan auth',
    description: null,
    prompt: 'Inspect src/auth',
    agentName: 'Scout',
    subagentType: 'explore',
  })

  assert.equal(handle.abortSignal.aborted, false)

  handle.abort('user interrupt')
  assert.equal(handle.abortSignal.aborted, true)
  assert.equal(handle.abortSignal.reason, 'user interrupt')
})

test('SubAgentGuidanceRelayRegistry abortWorker only stops the targeted worker', () => {
  const registry = new SubAgentGuidanceRelayRegistry()
  const explore = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-explore',
    title: 'Explore',
    description: null,
    prompt: 'Inspect files',
    agentName: 'Scout',
    subagentType: 'explore',
  })
  const edit = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-edit',
    title: 'Edit',
    description: null,
    prompt: 'Fix bug',
    agentName: 'Forge',
    subagentType: 'edit',
  })

  assert.equal(registry.abortWorker('execution-1', 'thread-explore', 'stop explore'), true)
  assert.equal(explore.abortSignal.aborted, true)
  assert.equal(edit.abortSignal.aborted, false)
  assert.equal(registry.abortWorker('execution-1', 'thread-explore'), false)
})

test('SubAgentGuidanceRelayRegistry abortAll stops every worker in an execution', () => {
  const registry = new SubAgentGuidanceRelayRegistry()
  const first = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-1',
    title: 'Explore',
    description: null,
    prompt: 'Inspect files',
    agentName: 'Scout',
    subagentType: 'explore',
  })
  const second = registry.registerWorker({
    executionId: 'execution-1',
    threadId: 'thread-2',
    title: 'Edit',
    description: null,
    prompt: 'Fix bug',
    agentName: 'Forge',
    subagentType: 'edit',
  })
  const otherExecution = registry.registerWorker({
    executionId: 'execution-2',
    threadId: 'thread-3',
    title: 'Verify',
    description: null,
    prompt: 'Run tests',
    agentName: 'Beacon',
    subagentType: 'verify',
  })

  registry.abortAll('execution-1', 'execution abort')

  assert.equal(first.abortSignal.aborted, true)
  assert.equal(second.abortSignal.aborted, true)
  assert.equal(otherExecution.abortSignal.aborted, false)
})
