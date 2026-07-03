/**
 * @test-meta
 * title: Worker thread transcript placement
 * summary: 渲染层 · 会话流：子 Agent 线程面板必须按开始时间挂入主 transcript，而不是落到流末尾。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import {
  findWorkerThreadReplacementForDispatchPlaceholder,
  groupWorkerThreadsByTranscriptAnchor,
  listWorkerThreadsForTranscriptStage,
} from '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadTimeline.pure'
import type { ChatWorkerThread } from '../../../renderer/src/hooks/chat'

const TestDir = dirname(fileURLToPath(import.meta.url))
const WorkerThreadTimelineSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadTimeline.pure.ts'
)

function message(id: string, timestamp: number): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [],
    timestamp,
  }
}

function dispatchAgentMessage(
  id: string,
  timestamp: number,
  toolCallId: string,
  threadId: string,
  result: unknown = { thread_id: threadId, status: 'completed', summary: 'done' }
): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [
      {
        type: 'tool-call',
        toolName: 'dispatch_agent',
        toolCallId,
        args: {},
        result: [
          'done',
          '',
          '<subagent-result type="application/json">',
          JSON.stringify(result),
          '</subagent-result>',
        ].join('\n'),
      },
    ],
    timestamp,
  }
}

function runningDispatchAgentMessage(
  id: string,
  timestamp: number,
  toolCallId: string,
  args: Record<string, unknown>
): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [
      {
        type: 'tool-call',
        toolName: 'dispatch_agent',
        toolCallId,
        args,
        isRunning: true,
        startedAt: timestamp,
      },
    ],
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
    customAgentName: null,
    mode: 'sync',
    model: null,
    startedAt,
    updatedAt: startedAt,
    input: null,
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

test('worker threads anchor to their dispatch_agent tool call before timestamp fallback', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      dispatchAgentMessage('assistant-dispatch', 100, 'dispatch-tool-1', 'subagent:thread-1'),
      message('assistant-summary', 300),
    ],
    [thread('subagent:thread-1', 350)]
  )

  assert.deepEqual(
    placement.afterToolCallId.get('dispatch-tool-1')?.map((item) => item.threadId),
    ['subagent:thread-1']
  )
  assert.equal(placement.afterMessageId.has('assistant-summary'), false)
})

test('worker thread dispatch anchors prefer the matching call nearest to the thread start', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      dispatchAgentMessage('assistant-dispatch-1', 100, 'dispatch-tool-1', 'subagent:thread-1'),
      dispatchAgentMessage('assistant-dispatch-2', 500, 'dispatch-tool-2', 'subagent:thread-1'),
    ],
    [thread('subagent:thread-1', 350)]
  )

  assert.deepEqual(
    placement.afterToolCallId.get('dispatch-tool-1')?.map((item) => item.threadId),
    ['subagent:thread-1']
  )
  assert.equal(placement.afterToolCallId.has('dispatch-tool-2'), false)
})

test('worker thread dispatch anchors parse nested worker thread result arrays before fallback', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      dispatchAgentMessage(
        'assistant-dispatch-1',
        100,
        'dispatch-tool-1',
        'subagent:thread-1',
        { worker_threads: [{ thread_id: 'subagent:thread-1' }] }
      ),
      dispatchAgentMessage('assistant-dispatch-2', 200, 'dispatch-tool-2', 'subagent:thread-2'),
    ],
    [thread('subagent:thread-1', 350)]
  )

  assert.deepEqual(
    placement.afterToolCallId.get('dispatch-tool-1')?.map((item) => item.threadId),
    ['subagent:thread-1']
  )
  assert.equal(placement.afterToolCallId.has('dispatch-tool-2'), false)
})

test('worker thread placement parses each dispatch payload once per grouping', () => {
  const originalParse = JSON.parse
  let parseCount = 0

  JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    parseCount += 1
    return originalParse(text, reviver)
  }) as typeof JSON.parse

  try {
    const placement = groupWorkerThreadsByTranscriptAnchor(
      [
        dispatchAgentMessage('assistant-dispatch', 100, 'dispatch-tool-1', 'subagent:thread-1'),
      ],
      [
        thread('subagent:thread-1', 150),
        thread('subagent:thread-2', 250),
        thread('subagent:thread-3', 350),
      ]
    )

    assert.deepEqual(
      placement.afterToolCallId.get('dispatch-tool-1')?.map((item) => item.threadId),
      ['subagent:thread-1', 'subagent:thread-2', 'subagent:thread-3']
    )
    assert.equal(parseCount, 1)
  } finally {
    JSON.parse = originalParse
  }
})

test('worker thread dispatch fallback survives assistant message timestamp drift after thread start', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      message('assistant-before-dispatch', 100),
      dispatchAgentMessage(
        'assistant-dispatch',
        500,
        'dispatch-tool-1',
        'subagent:unknown-result',
        { status: 'running' }
      ),
      message('assistant-summary', 600),
    ],
    [thread('subagent:thread-1', 350)]
  )

  assert.deepEqual(
    placement.afterToolCallId.get('dispatch-tool-1')?.map((item) => item.threadId),
    ['subagent:thread-1']
  )
  assert.equal(placement.afterMessageId.has('assistant-before-dispatch'), false)
  assert.equal(placement.afterMessageId.has('assistant-summary'), false)
})

test('running dispatch_agent tool call creates a pending worker thread placeholder before worker events arrive', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      runningDispatchAgentMessage('assistant-dispatch', 100, 'dispatch-tool-1', {
        agent_name: 'Scout',
        subagent_type: 'explore',
        description: 'Scan auth module',
        prompt: 'Read src/auth and summarize login flow.',
        mode: 'sync',
      }),
    ],
    []
  )
  const anchoredThreads = placement.afterToolCallId.get('dispatch-tool-1') ?? []

  assert.equal(anchoredThreads.length, 1)
  assert.equal(anchoredThreads[0]?.threadId, 'dispatch:dispatch-tool-1')
  assert.equal(anchoredThreads[0]?.title, 'Scan auth module')
  assert.equal(anchoredThreads[0]?.agentName, 'Scout')
  assert.equal(anchoredThreads[0]?.subagentType, 'explore')
  assert.equal(anchoredThreads[0]?.status, 'pending')
  assert.equal(anchoredThreads[0]?.input, 'Read src/auth and summarize login flow.')
})

test('running dispatch_agent placeholder is skipped after the real worker thread anchors', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      runningDispatchAgentMessage('assistant-dispatch', 100, 'dispatch-tool-1', {
        description: 'Scan auth module',
        prompt: 'Read src/auth and summarize login flow.',
      }),
    ],
    [thread('subagent:thread-1', 150)]
  )
  const anchoredThreads = placement.afterToolCallId.get('dispatch-tool-1') ?? []

  assert.deepEqual(
    anchoredThreads.map((item) => item.threadId),
    ['subagent:thread-1']
  )
})

test('transcript stage thread list includes running dispatch_agent placeholders', () => {
  const threads = listWorkerThreadsForTranscriptStage(
    [
      runningDispatchAgentMessage('assistant-dispatch', 100, 'dispatch-tool-1', {
        agent_name: 'Scout',
        description: 'Scan auth module',
      }),
    ],
    []
  )

  assert.equal(threads.length, 1)
  assert.equal(threads[0]?.threadId, 'dispatch:dispatch-tool-1')
  assert.equal(threads[0]?.status, 'pending')
})

test('dispatch placeholders resolve to their own real worker thread instead of the first visible thread', () => {
  const placement = groupWorkerThreadsByTranscriptAnchor(
    [
      runningDispatchAgentMessage('assistant-dispatch-1', 100, 'dispatch-tool-1', {
        agent_name: 'Atlas',
        description: 'Read file',
      }),
      runningDispatchAgentMessage('assistant-dispatch-2', 200, 'dispatch-tool-2', {
        agent_name: 'Beacon',
        description: 'Search calls',
      }),
    ],
    [
      thread('subagent:thread-1', 120),
      thread('subagent:thread-2', 220),
    ]
  )

  assert.equal(
    findWorkerThreadReplacementForDispatchPlaceholder(placement, 'dispatch:dispatch-tool-2')
      ?.threadId,
    'subagent:thread-2'
  )
})

test('worker thread placement builds transcript anchors before grouping threads', () => {
  const source = readFileSync(WorkerThreadTimelineSourcePath, 'utf8')

  assert.match(source, /createWorkerThreadTranscriptAnchorIndex/u)
  assert.doesNotMatch(source, /findWorkerThreadAnchorToolCallId\(messages,\s*thread\)/u)
  assert.doesNotMatch(source, /findWorkerThreadAnchorMessageId\(messages,\s*thread\)/u)
  assert.doesNotMatch(source, /appendPendingDispatchAgentPlaceholders\(messages,/u)
})
