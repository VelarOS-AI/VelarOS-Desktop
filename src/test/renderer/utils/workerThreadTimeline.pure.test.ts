/**
 * @test-meta
 * title: Worker thread transcript placement
 * summary: 渲染层 · 会话流：子 Agent 线程面板必须按开始时间挂入主 transcript，而不是落到流末尾。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { groupWorkerThreadsByTranscriptAnchor } from '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadTimeline.pure'
import type { ChatWorkerThread } from '../../../renderer/src/hooks/chat'

function message(id: string, timestamp: number): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [],
    timestamp,
  }
}

function thread(threadId: string, startedAt: number): ChatWorkerThread {
  return {
    threadId,
    taskId: null,
    nodeId: null,
    title: `Thread ${threadId}`,
    agentName: 'Scout',
    roleId: 'operator',
    phase: null,
    status: 'running',
    workspaceTarget: null,
    dag: null,
    subagentType: 'explore',
    mode: 'sync',
    model: null,
    startedAt,
    updatedAt: startedAt,
    output: null,
    summary: null,
    error: null,
    messages: [],
  }
}

test('worker threads anchor to the prior transcript message instead of the stream tail', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [message('assistant-1', 100), message('assistant-2', 200), message('assistant-3', 400)],
    [
      thread('before-first', 50),
      thread('after-second-b', 260),
      thread('after-third', 450),
      thread('after-second-a', 240),
    ]
  )

  assert.deepEqual(
    placement.beforeTranscript.map((item) => item.threadId),
    ['before-first']
  )
  assert.deepEqual(
    placement.afterMessageId.get('assistant-2')?.map((item) => item.threadId),
    ['after-second-a', 'after-second-b']
  )
  assert.deepEqual(
    placement.afterMessageId.get('assistant-3')?.map((item) => item.threadId),
    ['after-third']
  )
  assert.equal(placement.afterMessageId.has('assistant-1'), false)
})
