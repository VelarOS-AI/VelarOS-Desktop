/**
 * @test-meta
 * title: 聊天流式工作者线程状态
 * summary: 渲染层 · 钩子钩子：聊天流式工作者线程状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { applyWorkerThreadEventToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamWorkerThreadState'

test('worker thread deltas append output and final output replaces it', () => {
  const session = createSession('session-worker-thread', 1)
  const first = applyWorkerThreadEventToSession(session, {
    kind: 'worker-thread',
    event: 'started',
    threadId: 'thread-1',
    taskId: 'task-1',
    nodeId: 'discover',
    title: '理解代码上下文',
    agentName: 'Scout',
    roleId: 'operator',
    phase: 'researching',
    status: 'running',
    workspaceTarget: { kind: 'project', rootPath: '/tmp/project' },
    dag: {
      nodeId: 'discover',
      inputs: ['任务目标：理解代码'],
      expectedOutputs: ['相关文件摘要'],
      dependencies: [],
      artifactSchema: 'structured-task-result@v1',
      summaryPrompt: '输出节点摘要',
      dependencySummaries: [],
      latestSummary: '理解代码',
    },
    timestamp: 10,
    input: 'Full dispatch prompt that should stay visible in the nested transcript.',
  })
  const second = applyWorkerThreadEventToSession(first, {
    kind: 'worker-thread',
    event: 'delta',
    threadId: 'thread-1',
    title: '理解代码上下文',
    timestamp: 11,
    text: 'hel',
  })
  const third = applyWorkerThreadEventToSession(second, {
    kind: 'worker-thread',
    event: 'delta',
    threadId: 'thread-1',
    title: '理解代码上下文',
    timestamp: 12,
    text: 'lo',
  })
  const final = applyWorkerThreadEventToSession(third, {
    kind: 'worker-thread',
    event: 'output',
    threadId: 'thread-1',
    title: '理解代码上下文',
    timestamp: 13,
    text: 'hello final',
  })

  assert.equal(final.workerThreads.length, 1)
  assert.equal(final.workerThreads[0]?.agentName, 'Scout')
  assert.equal(
    final.workerThreads[0]?.input,
    'Full dispatch prompt that should stay visible in the nested transcript.'
  )
  assert.equal(final.workerThreads[0]?.output, 'hello final')
  assert.equal(final.workerThreads[0]?.dag?.nodeId, 'discover')
  assert.deepEqual(final.workerThreads[0]?.dag?.expectedOutputs, ['相关文件摘要'])
})

test('worker thread activations with the same backend thread id render as separate cards', () => {
  const session = createSession('session-worker-thread-activation', 1)
  const first = applyWorkerThreadEventToSession(session, {
    kind: 'worker-thread',
    event: 'status',
    threadId: 'thread-1',
    activationId: 'activation-1',
    title: 'First activation',
    timestamp: 10,
    status: 'completed',
    summary: 'first pass',
  } as any)
  const second = applyWorkerThreadEventToSession(first, {
    kind: 'worker-thread',
    event: 'status',
    threadId: 'thread-1',
    activationId: 'activation-2',
    title: 'Second activation',
    timestamp: 20,
    status: 'running',
    summary: 'second pass',
  } as any)

  assert.equal(second.workerThreads.length, 2)
  assert.equal(second.workerThreads[0]?.threadId, 'thread-1')
  assert.equal(second.workerThreads[0]?.activationId, 'activation-1')
  assert.equal(second.workerThreads[0]?.title, 'First activation')
  assert.equal(second.workerThreads[1]?.threadId, 'thread-1')
  assert.equal(second.workerThreads[1]?.activationId, 'activation-2')
  assert.equal(second.workerThreads[1]?.title, 'Second activation')
})

test('worker thread delta output is capped until final output arrives', () => {
  const session = createSession('session-worker-thread-cap', 1)
  const capped = applyWorkerThreadEventToSession(session, {
    kind: 'worker-thread',
    event: 'delta',
    threadId: 'thread-1',
    title: '实现修改',
    timestamp: 10,
    text: 'x'.repeat(9000),
  })

  assert.equal(capped.workerThreads[0]?.output?.length, 8000)
  assert.equal(capped.workerThreads[0]?.output?.endsWith('\n...'), true)

  const final = applyWorkerThreadEventToSession(capped, {
    kind: 'worker-thread',
    event: 'output',
    threadId: 'thread-1',
    title: '实现修改',
    timestamp: 11,
    text: 'short final',
  })

  assert.equal(final.workerThreads[0]?.output, 'short final')
})

test('worker thread chat events build nested chat-renderable messages', () => {
  const session = createSession('session-worker-thread-chat-events', 1)
  const withDelta = applyWorkerThreadEventToSession(session, {
    kind: 'worker-thread',
    event: 'delta',
    threadId: 'thread-1',
    title: '检查实现',
    timestamp: 10,
    text: 'running tests',
  })
  const withToolCall = applyWorkerThreadEventToSession(withDelta, {
    kind: 'worker-thread',
    event: 'chat-event',
    threadId: 'thread-1',
    title: '检查实现',
    timestamp: 11,
    chatEvent: {
      type: 'tool-start',
      toolCallId: 'worker-tool-1',
      toolName: 'run_command',
      args: { cmd: 'bun test' },
    },
  })
  const withToolResult = applyWorkerThreadEventToSession(withToolCall, {
    kind: 'worker-thread',
    event: 'chat-event',
    threadId: 'thread-1',
    title: '检查实现',
    timestamp: 12,
    chatEvent: {
      type: 'tool-done',
      toolCallId: 'worker-tool-1',
      result: { status: 'passed' },
    },
  })
  const withToolProgress = applyWorkerThreadEventToSession(withToolCall, {
    kind: 'worker-thread',
    event: 'chat-event',
    threadId: 'thread-1',
    title: '检查实现',
    timestamp: 12,
    chatEvent: {
      type: 'tool-progress',
      toolCallId: 'worker-tool-1',
      chunk: 'running tests',
    },
  })

  const thread = withToolResult.workerThreads[0]
  const assistantMessage = thread?.messages.find((message) => message.role === 'assistant')
  const toolBlock = assistantMessage?.blocks.find((block) => block.type === 'tool-call')
  const progressToolBlock = withToolProgress.workerThreads[0]?.messages
    .flatMap((message) => message.blocks)
    .find((block) => block.type === 'tool-call')

  assert.equal(assistantMessage?.blocks[0]?.type, 'text')
  assert.equal(
    assistantMessage?.blocks[0]?.type === 'text' ? assistantMessage.blocks[0].text : null,
    'running tests'
  )
  assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.toolName : null, 'run_command')
  assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.isRunning : null, false)
  assert.deepEqual(toolBlock?.type === 'tool-call' ? toolBlock.result : null, { status: 'passed' })
  assert.equal(
    progressToolBlock?.type === 'tool-call' ? progressToolBlock.progress : null,
    'running tests'
  )
})

test('worker thread reconnecting runtime state renders as a bounded status message', () => {
  const session = createSession('session-worker-thread-reconnect', 1)
  const withReconnect = applyWorkerThreadEventToSession(session, {
    kind: 'worker-thread',
    event: 'chat-event',
    threadId: 'thread-1',
    title: '网络恢复测试',
    timestamp: 10,
    status: 'running',
    chatEvent: {
      type: 'runtime-state',
      payload: {
        kind: 'reconnecting',
        attempt: 2,
        maxAttempts: 5,
        message:
          'Cannot connect to API: Client network socket disconnected before secure TLS connection was established',
      },
    },
  })
  const withSecondReconnect = applyWorkerThreadEventToSession(withReconnect, {
    kind: 'worker-thread',
    event: 'chat-event',
    threadId: 'thread-1',
    title: '网络恢复测试',
    timestamp: 11,
    status: 'running',
    chatEvent: {
      type: 'runtime-state',
      payload: {
        kind: 'reconnecting',
        attempt: 3,
        maxAttempts: 5,
      },
    },
  })

  const thread = withSecondReconnect.workerThreads[0]
  const textBlocks = thread?.messages
    .flatMap((message) => message.blocks)
    .filter((block) => block.type === 'text')

  assert.equal(textBlocks?.length, 1)
  assert.equal(textBlocks?.[0]?.type === 'text' ? textBlocks[0].text : null, '重连中 3/5')
  assert.doesNotMatch(textBlocks?.[0]?.type === 'text' ? textBlocks[0].text : '', /Cannot connect/)
})
