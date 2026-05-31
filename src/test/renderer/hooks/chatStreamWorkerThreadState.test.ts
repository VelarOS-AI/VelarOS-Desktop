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
  assert.equal(final.workerThreads[0]?.output, 'hello final')
  assert.equal(final.workerThreads[0]?.dag?.nodeId, 'discover')
  assert.deepEqual(final.workerThreads[0]?.dag?.expectedOutputs, ['相关文件摘要'])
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
