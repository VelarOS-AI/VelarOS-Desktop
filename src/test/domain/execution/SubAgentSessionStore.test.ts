/**
 * @test-meta
 * title: Sub-agent session store
 * summary: 领域 · 执行：验证子 Agent 会话内存存储、history 与 run result 生命周期。
 * area: domain
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { SubAgentSessionStore } from '@velaros/agent-runtime'
import type { SubAgentTaskResult } from '@velaros/core/types/subAgentTask'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function assistant(content: string): ModelMessage {
  return { role: 'assistant', content }
}

function createSessionInput(threadId: string, executionId: string) {
  return {
    threadId,
    executionId,
    parentSessionId: 'parent-1',
    subagentType: 'explore' as const,
    agentName: 'Scout',
    prompt: 'Inspect src/auth',
    description: 'Read auth module',
    mode: 'sync' as const,
    readonly: true,
  }
}

function sampleResult(threadId: string, summary: string): SubAgentTaskResult {
  return {
    thread_id: threadId,
    status: 'completed',
    summary,
  }
}

test('SubAgentSessionStore tracks sessions by execution and stores history', () => {
  const store = new SubAgentSessionStore()

  const session = store.createSession(createSessionInput('thread-1', 'execution-1'))
  assert.equal(session.thread_id, 'thread-1')
  assert.equal(session.execution_id, 'execution-1')
  assert.equal(session.status, 'pending')
  assert.deepEqual(session.results, [])
  assert.deepEqual(store.getHistory('thread-1'), [])

  store.setHistory('thread-1', [user('start'), assistant('found auth.ts')])
  assert.deepEqual(store.getHistory('thread-1'), [
    user('start'),
    assistant('found auth.ts'),
  ])

  const updated = store.updateSession('thread-1', {
    status: 'running',
    request: { prompt: 'Inspect src/auth v2' },
  })
  assert.equal(updated?.status, 'running')
  assert.equal(updated?.request.prompt, 'Inspect src/auth v2')

  store.appendRunResult('thread-1', sampleResult('thread-1', 'done'))
  const loaded = store.getSession('thread-1')
  assert.equal(loaded?.results.length, 1)
  assert.equal(loaded?.results[0]?.summary, 'done')

  assert.equal(store.listByExecution('execution-1').length, 1)
  assert.equal(store.getSession('missing'), null)
})

test('SubAgentSessionStore clears execution-scoped sessions and history', () => {
  const store = new SubAgentSessionStore()

  store.createSession(createSessionInput('thread-1', 'execution-1'))
  store.createSession(createSessionInput('thread-2', 'execution-1'))
  store.createSession(createSessionInput('thread-3', 'execution-2'))
  store.setHistory('thread-1', [user('a')])
  store.setHistory('thread-2', [user('b')])
  store.setHistory('thread-3', [user('c')])

  store.clearExecution('execution-1')

  assert.equal(store.getSession('thread-1'), null)
  assert.equal(store.getSession('thread-2'), null)
  assert.deepEqual(store.getHistory('thread-1'), [])
  assert.deepEqual(store.getHistory('thread-2'), [])
  assert.equal(store.listByExecution('execution-1').length, 0)

  assert.equal(store.getSession('thread-3')?.thread_id, 'thread-3')
  assert.deepEqual(store.getHistory('thread-3'), [user('c')])
})
