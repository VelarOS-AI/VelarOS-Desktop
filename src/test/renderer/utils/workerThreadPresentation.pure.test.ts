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
  createWorkerThreadTranscriptMessages,
  getWorkerThreadSummaryLabel,
  getWorkerThreadSummaryText,
  resolveWorkerThreadLayoutKind,
  resolveWorkerThreadSummaryTone,
} from '../../../renderer/src/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import type { ChatWorkerThread } from '../../../renderer/src/hooks/chat'
import type { MessageKey } from '../../../renderer/src/i18n'

function t(key: MessageKey): string {
  const labels: Partial<Record<MessageKey, string>> = {
    'chat.workerThreadCurrentAction': 'Current action',
    'chat.workerThreadResultSummary': 'Summary',
    'chat.workerThreadWaitingForOutput': 'Waiting for thread output...',
    'chat.workerThreadThinking': 'Thinking',
    'chat.workerThreadCallingTool': 'Calling {name}',
    'chat.workerThreadInputs': 'Inputs',
    'chat.workerThreadNoItems': 'None',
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

test('active worker summary shows the current nested reasoning or tool action', () => {
  const reasoning = thread({
    status: 'running',
    output: 'Earlier output',
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [{ type: 'thinking', text: 'Inspecting state' }],
        timestamp: 20,
      },
    ],
  })
  const toolCall = thread({
    status: 'running',
    output: 'Earlier output',
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            toolCallId: 'tool-1',
            toolName: 'tool_map',
            args: {},
            isRunning: true,
          },
        ],
        timestamp: 21,
      },
    ],
  })

  assert.equal(getWorkerThreadSummaryText(reasoning, t), 'Thinking')
  assert.equal(getWorkerThreadSummaryText(toolCall, (key, params) => {
    if (key === 'chat.workerThreadCallingTool') return `Calling ${params?.name}`
    return t(key)
  }), 'Calling tool_map')
})

test('worker thread layout stays single column for every count', () => {
  assert.equal(resolveWorkerThreadLayoutKind(1), 'single')
  assert.equal(resolveWorkerThreadLayoutKind(2), 'single')
  assert.equal(resolveWorkerThreadLayoutKind(3), 'single')
  assert.equal(resolveWorkerThreadLayoutKind(6), 'single')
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

test('worker transcript prepends the dispatch input before streamed assistant output', () => {
  const value = thread({
    title: 'Short thread title',
    input: [
      'Read the scratch file and return a concise summary.',
      'Keep the second step visible: tool_map should be inspected before answering.',
    ].join('\n'),
    status: 'completed',
    dag: {
      nodeId: 'node-1',
      dependencies: [],
      dependencySummaries: [],
      inputs: ['scratch/general.txt'],
      expectedOutputs: [],
      artifactSchema: 'structured-task-result@v1',
      summaryPrompt: 'Summarize the output.',
      latestSummary: 'The file was summarized.',
    },
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'The file was summarized.' }],
        timestamp: 20,
      },
    ],
  })

  const messages = createWorkerThreadTranscriptMessages(value, t)
  const firstBlock = messages[0]?.blocks[0]

  assert.equal(messages.length, 2)
  assert.equal(messages[0]?.role, 'user')
  assert.equal(firstBlock?.type, 'text')
  assert.match(firstBlock?.type === 'text' ? firstBlock.text : '', /Read the scratch file/u)
  assert.match(firstBlock?.type === 'text' ? firstBlock.text : '', /tool_map/u)
  assert.doesNotMatch(firstBlock?.type === 'text' ? firstBlock.text : '', /Short thread title/u)
  assert.match(firstBlock?.type === 'text' ? firstBlock.text : '', /scratch\/general\.txt/u)
  assert.equal(messages[1]?.role, 'assistant')
})
