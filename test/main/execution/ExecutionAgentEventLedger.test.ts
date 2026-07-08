import { expect, test } from 'bun:test'

import { ExecutionAgentEventLedger, ExecutionStore } from '@velaros/agent-runtime'
import type { ExecutionRecord, ExecutionTaskRecord } from '@velaros/core/types'

function createExecutionRecord(): ExecutionRecord {
  const task: ExecutionTaskRecord = {
    id: 'task-1',
    kind: 'root',
    title: '主执行',
    instruction: '标题用用户的消息，内容用模型的总结回复',
    roleId: null,
    workflowType: null,
    expectedOutput: null,
    delegatedByRoleId: null,
    delegation: null,
    suggestedNextRoles: [],
    executionPlan: [],
    recommendedAction: null,
    linkedPlanStepId: null,
    parentTaskId: null,
    status: 'running',
    createdAt: 1,
    updatedAt: 1,
    startedAt: 1,
    completedAt: null,
    result: null,
    error: null,
  }

  return {
    id: 'execution-1',
    sourceSessionId: 'session-1',
    status: 'running',
    summary: task.instruction,
    workspaceRoot: null,
    createdAt: 1,
    updatedAt: 1,
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: task.id,
    tasks: [task],
    events: [],
  }
}

test('assistant output events keep a short visible text summary for notifications', () => {
  const store = new ExecutionStore({ persist: false, now: () => 10 })
  store.save(createExecutionRecord())
  const ledger = new ExecutionAgentEventLedger(store, () => undefined)

  ledger.appendAgentEvent('execution-1', {
    type: 'assistant-raw',
    payload: {
      kind: 'assistant-raw',
      turn: 2,
      content: [
        { type: 'reasoning', text: '内部推理不应该进入通知正文' },
        { type: 'text', text: '已处理：通知标题取用户消息，内容取模型总结回复。' },
        { type: 'tool-call', toolCallId: 'tool-1', toolName: 'send_system_notification', input: {} },
      ],
    },
  })

  const event = store.require('execution-1').events.at(-1)!
  expect(event.kind).toBe('assistant-output-captured')
  expect(event.payload).toMatchObject({
    textSummary: '已处理：通知标题取用户消息，内容取模型总结回复。',
  })
  expect(String(event.payload.textSummary)).not.toContain('内部推理')
})
