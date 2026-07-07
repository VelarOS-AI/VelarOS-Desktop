import '../../src/shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getWorkerThreadSummaryText,
} from '../../src/renderer/src/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import type { ChatWorkerThread } from '../../src/renderer/src/hooks/chat'
import type { MessageKey } from '../../src/renderer/src/i18n'

function t(key: MessageKey, params?: Record<string, string | number>): string {
  const labels: Partial<Record<MessageKey, string>> = {
    'chat.workerThreadReadingSkill': 'Reading skill',
    'chat.workerThreadCallingTool': `Calling ${params?.name ?? ''}`,
    'chat.workerThreadWaitingForOutput': 'Waiting',
  }
  return labels[key] ?? key
}

function thread(overrides: Partial<ChatWorkerThread>): ChatWorkerThread {
  return {
    threadId: 'worker-1',
    taskId: null,
    nodeId: null,
    title: null,
    agentName: 'Worker',
    roleId: 'operator',
    phase: null,
    status: 'running',
    workspaceTarget: null,
    dag: null,
    subagentType: null,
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

test('running tool_read worker action is displayed as reading skill', () => {
  const value = thread({
    messages: [
      {
        id: 'worker-1:assistant:1',
        role: 'assistant',
        timestamp: 20,
        blocks: [
          {
            type: 'tool-call',
            toolCallId: 'tool-1',
            toolName: 'tool_read',
            args: { ids: ['skill:office-artifact-operator'] },
            isRunning: true,
          },
        ],
      },
    ],
  })

  assert.equal(getWorkerThreadSummaryText(value, t), 'Reading skill')
})
