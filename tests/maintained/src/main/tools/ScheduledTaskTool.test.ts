import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ToolConfirmationDecisionOptions } from '@velaros-ai/agent/protocol'
import type { ScheduledTask } from '@velaros/ipc'

import { scheduledTaskManagementTools } from '../../../../../apps/desktop/src/main/tools/collections/builtin/ScheduledTask.tool'

function scheduledTask(): ScheduledTask {
  return {
    id: 'task-delete-fixture',
    name: 'Delete fixture',
    prompt: 'fixture',
    schedule: { kind: 'interval', everyMs: 60_000 },
    workspaceRoot: null,
    enabled: false,
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: 1,
    updatedAt: 1,
  }
}

void test('schedule deletion declares destructive effect and always requests manual approval', async () => {
  const tool = scheduledTaskManagementTools['schedule:delete']
  let deleted = false
  let approvalOptions: ToolConfirmationDecisionOptions | undefined

  const result = await tool.execute(
    { taskId: 'task-delete-fixture' },
    {
      abortSignal: new AbortController().signal,
      scheduling: {
        getTask: () => scheduledTask(),
        deleteTask: () => {
          deleted = true
        },
      },
      approval: {
        awaitConfirmationDecision: async (
          _message: string,
          _signal: AbortSignal | undefined,
          options: ToolConfirmationDecisionOptions | undefined
        ) => {
          approvalOptions = options
          return { approved: false, message: 'not approved', autoApproved: false }
        },
      },
    } as never
  ) as { deleted: boolean }

  assert.equal(tool.capabilities?.effectKind, 'destructive')
  assert.deepEqual(approvalOptions, {
    approvalRisk: 'high',
    riskScope: 'scheduled-task-delete:task-delete-fixture',
    requireManualApproval: true,
    rememberRiskScope: false,
  })
  assert.equal(result.deleted, false)
  assert.equal(deleted, false)
})
