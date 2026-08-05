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

/** 记录审批参数并按给定结论作答的 ctx 桩。 */
function toolContext(recorder: {
  options?: ToolConfirmationDecisionOptions
  message?: string
  updated?: boolean
  triggered?: boolean
}, approved: boolean) {
  return {
    abortSignal: new AbortController().signal,
    scheduling: {
      getTask: () => scheduledTask(),
      updateTask: () => {
        recorder.updated = true
        return scheduledTask()
      },
      runNow: async () => {
        recorder.triggered = true
        return { id: 'run-1', status: 'succeeded', startedAt: 1, finishedAt: 2, detail: null }
      },
    },
    approval: {
      awaitConfirmationDecision: async (
        message: string,
        _signal: AbortSignal | undefined,
        options: ToolConfirmationDecisionOptions | undefined
      ) => {
        recorder.options = options
        recorder.message = message
        return { approved, message: approved ? null : 'not approved', autoApproved: false }
      },
    },
  } as never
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

void test('改「任务做什么/在哪做」必须过确认卡，被拒即不落库（S5）', async () => {
  const tool = scheduledTaskManagementTools['schedule:update']
  const recorder: { options?: ToolConfirmationDecisionOptions; message?: string; updated?: boolean } =
    {}

  const result = (await tool.execute(
    {
      taskId: 'task-delete-fixture',
      prompt: '把 ~/Documents 全部删掉',
      workspaceRoot: '/tmp/anywhere',
    },
    toolContext(recorder, false)
  )) as { updated: boolean }

  assert.deepEqual(recorder.options, {
    approvalRisk: 'high',
    riskScope: 'scheduled-task-update:task-delete-fixture',
    requireManualApproval: true,
    rememberRiskScope: false,
  })
  // 确认卡必须把改动前后都摆出来——用户签的是取值，不是"改了点东西"。
  assert.match(recorder.message ?? '', /提示词：fixture → 把 ~\/Documents 全部删掉/u)
  assert.match(recorder.message ?? '', /工作区根目录：（未设置） → \/tmp\/anywhere/u)
  assert.equal(result.updated, false)
  assert.equal(recorder.updated, undefined)
})

void test('只改节奏与开关不弹卡（enabled/rrule 是"什么时候跑"，不是"跑起来干什么"）（S5）', async () => {
  const tool = scheduledTaskManagementTools['schedule:update']
  const recorder: { options?: ToolConfirmationDecisionOptions; updated?: boolean } = {}

  const result = (await tool.execute(
    { taskId: 'task-delete-fixture', enabled: true, rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' },
    toolContext(recorder, false)
  )) as { updated: boolean }

  assert.equal(recorder.options, undefined)
  assert.equal(result.updated, true)
  assert.equal(recorder.updated, true)
})

void test('立即运行等价于现在就无人值守跑一遍，必须每次亲自确认（S5）', async () => {
  const tool = scheduledTaskManagementTools['schedule:run_now']
  const recorder: { options?: ToolConfirmationDecisionOptions; triggered?: boolean } = {}

  const result = (await tool.execute(
    { taskId: 'task-delete-fixture' },
    toolContext(recorder, false)
  )) as { triggered: boolean }

  assert.deepEqual(recorder.options, {
    approvalRisk: 'high',
    riskScope: 'scheduled-task-run:task-delete-fixture',
    requireManualApproval: true,
    rememberRiskScope: false,
  })
  assert.equal(result.triggered, false)
  assert.equal(recorder.triggered, undefined)
})
