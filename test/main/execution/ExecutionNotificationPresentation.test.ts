import { expect, test } from 'bun:test'

import type { ExecutionEventRecord, ExecutionRecord, ExecutionTaskRecord } from '@velaros/core/types'

import { buildExecutionNotificationRequest } from '../../../src/main/execution/NotificationPresentation'

function createTask(instruction: string): ExecutionTaskRecord {
  return {
    id: 'task-1',
    kind: 'root',
    title: '主执行',
    instruction,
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
    status: 'completed',
    createdAt: 1,
    updatedAt: 1,
    startedAt: 1,
    completedAt: 2,
    result: null,
    error: null,
  }
}

function createAssistantOutputEvent(id: string, textSummary: string): ExecutionEventRecord {
  return {
    id,
    executionId: 'execution-1',
    kind: 'assistant-output-captured',
    severity: 'info',
    title: '助手输出已捕获',
    message: '第 1 轮',
    timestamp: Number(id.replace('event-', '')),
    taskId: 'task-1',
    planStepId: null,
    payload: { textSummary },
  }
}

function createExecutionRecord(input: {
  summary: string
  events: ExecutionEventRecord[]
}): ExecutionRecord {
  const task = createTask(input.summary)
  return {
    id: 'execution-1',
    sourceSessionId: 'session-1',
    status: 'completed',
    summary: input.summary,
    workspaceRoot: null,
    createdAt: 1,
    updatedAt: 2,
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: task.id,
    tasks: [task],
    events: input.events,
  }
}

test('completed execution notification uses user message as title and latest assistant summary as body', () => {
  const request = buildExecutionNotificationRequest(
    createExecutionRecord({
      summary: '标题用用户的消息，内容用模型的总结回复',
      events: [
        createAssistantOutputEvent('event-1', '旧的中间回复'),
        createAssistantOutputEvent('event-2', '已处理：通知标题取用户消息，内容取模型总结回复。'),
      ],
    })
  )

  expect(request).toEqual({
    source: 'execution',
    title: '标题用用户的消息，内容用模型的总结回复',
    body: '已处理：通知标题取用户消息，内容取模型总结回复。',
    urgency: 'normal',
  })
})
