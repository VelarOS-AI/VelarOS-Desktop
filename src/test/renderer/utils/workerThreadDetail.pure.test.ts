/**
 * @test-meta
 * title: Worker thread detail merge
 * summary: 渲染层 · 子 Agent 右侧详情窗口必须用 live thread 更新覆盖旧的懒加载详情。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveWorkerThreadDetailThread } from '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadDetail.pure'
import type { ChatWorkerThread } from '../../../renderer/src/hooks/chat'

function thread(overrides: Partial<ChatWorkerThread>): ChatWorkerThread {
  return {
    threadId: 'worker-1',
    taskId: null,
    nodeId: null,
    title: 'Audit history',
    agentName: 'Scout',
    roleId: 'operator',
    phase: null,
    status: 'running',
    workspaceTarget: null,
    dag: null,
    subagentType: 'audit',
    customAgentName: null,
    mode: 'async',
    model: null,
    startedAt: 10,
    updatedAt: 20,
    input: null,
    output: null,
    summary: null,
    error: null,
    messages: [],
    ...overrides,
  }
}

test('live worker messages replace stale loaded detail messages', () => {
  const loaded = thread({
    updatedAt: 10,
    output: 'loaded stale output',
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'loaded stale output' }],
        timestamp: 10,
      },
    ],
  })
  const live = thread({
    status: 'running',
    updatedAt: 25,
    output: 'live output',
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'live output' }],
        timestamp: 25,
      },
    ],
  })

  const resolved = resolveWorkerThreadDetailThread(live, loaded)
  const firstBlock = resolved.messages[0]?.blocks[0]

  assert.equal(resolved.updatedAt, 25)
  assert.equal(resolved.output, 'live output')
  assert.equal(firstBlock?.type === 'text' ? firstBlock.text : null, 'live output')
})

test('loaded detail messages backfill live summaries until live chat events arrive', () => {
  const loaded = thread({
    updatedAt: 10,
    input: 'loaded prompt',
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'loaded detail output' }],
        timestamp: 10,
      },
    ],
  })
  const live = thread({
    status: 'running',
    updatedAt: 25,
    input: null,
    output: 'live compact summary',
    messages: [],
  })

  const resolved = resolveWorkerThreadDetailThread(live, loaded)
  const firstBlock = resolved.messages[0]?.blocks[0]

  assert.equal(resolved.updatedAt, 25)
  assert.equal(resolved.input, 'loaded prompt')
  assert.equal(resolved.output, 'live compact summary')
  assert.equal(firstBlock?.type === 'text' ? firstBlock.text : null, 'loaded detail output')
})
