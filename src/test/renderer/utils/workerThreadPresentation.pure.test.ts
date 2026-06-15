/**
 * @test-meta
 * title: Worker thread presentation helpers
 * summary: 渲染层 · 子 Agent 摘要卡片：运行时显示当前动作，结束后显示一句话结果摘要。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getWorkerThreadSummaryLabel,
  getWorkerThreadSummaryText,
  resolveWorkerThreadSummaryTone,
} from '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import type { ChatWorkerThread } from '../../../renderer/src/hooks/chat'
import type { MessageKey } from '../../../renderer/src/i18n'

function t(key: MessageKey): string {
  const labels: Partial<Record<MessageKey, string>> = {
    'chat.workerThreadCurrentAction': 'Current action',
    'chat.workerThreadResultSummary': 'Summary',
    'chat.workerThreadWaitingForOutput': 'Waiting for thread output...',
  }

  return labels[key] ?? key
}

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
    mode: 'async',
    model: null,
    startedAt: 10,
    updatedAt: 20,
    output: null,
    summary: null,
    error: null,
    messages: [],
    ...overrides,
  }
}

test('active worker summary prioritizes the latest model action', () => {
  const value = thread({
    status: 'running',
    summary: 'Inspecting old context',
    output: 'Earlier output',
    dag: {
      nodeId: 'node-1',
      dependencies: [],
      dependencySummaries: [],
      inputs: [],
      expectedOutputs: [],
      artifactSchema: 'structured-task-result@v1',
      summaryPrompt: 'Summarize the current action.',
      latestSummary: 'Reading session history and checking file state.',
    },
  })

  assert.equal(getWorkerThreadSummaryLabel(value, t), 'Current action')
  assert.equal(
    getWorkerThreadSummaryText(value, t),
    'Reading session history and checking file state.'
  )
  assert.equal(resolveWorkerThreadSummaryTone(value), 'running')
})

test('completed worker summary is reduced to one sentence', () => {
  const value = thread({
    status: 'completed',
    summary: 'History checkpoint is ready. Extra implementation details stay in the side panel.',
    output: 'Longer output should not be the outer card summary.',
  })

  assert.equal(getWorkerThreadSummaryLabel(value, t), 'Summary')
  assert.equal(getWorkerThreadSummaryText(value, t), 'History checkpoint is ready.')
  assert.equal(resolveWorkerThreadSummaryTone(value), 'completed')
})

test('failed worker summary uses the error and failed tone', () => {
  const value = thread({
    status: 'failed',
    error: 'Model request failed before dispatch.',
    summary: 'This fallback should not hide the error.',
  })

  assert.equal(getWorkerThreadSummaryText(value, t), 'Model request failed before dispatch.')
  assert.equal(resolveWorkerThreadSummaryTone(value), 'failed')
})
