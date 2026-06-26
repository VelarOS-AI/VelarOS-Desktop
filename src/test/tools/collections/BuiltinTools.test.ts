/**
 * @test-meta
 * title: 内置工具
 * summary: 工具 · 集合工具集合：内置工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { RuntimeReminderScheduler } from '@velaros/agent-runtime'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import {
  deserializeSerializedToolResult,
  serializeToolResultForModel,
} from '@velaros/core/utils/toolResultSerialization'

import { runToolBatch } from '../../../main/tools/collections/builtin/Categories'
import { legacyCategoriesTools } from '../../../main/tools/collections/builtin/CategoriesLegacy.tool'
import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
import { timedToolCallTools } from '../../../main/tools/collections/builtin/TimedToolCall.tool'
import { workspaceInspectTools } from '../../../main/tools/collections/workspace/Collection'
import {
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
} from '../../../main/tools/ToolDescription'

const stubCodingReminderSessionApis = {
  getReminderScheduler: () => new RuntimeReminderScheduler([]),
  buildReminderInput: () => ({
    toolContext: null as any,
    snapshot: {
      modifiedPaths: [],
      hasWorkspaceEdits: false,
      hasWorkspaceInspection: false,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: false,
      latestVerificationStatus: null,
      activeVerificationFailure: null,
    },
    editVersion: 0,
    capabilityToolNames: () => [] as string[],
  }),
  finalizeReminderConsumeResult: () => undefined,
  recordToolCallResult: () => undefined,
  recordToolCallFailure: () => undefined,
  getRedundantToolCallMessage: () => null,
  getRecentFileChanges: () => [],
  recordVerificationReminderIssued: () => undefined,
  hasActiveToolCategoryAccess: () => true,
  isToolCategoryAllowed: () => true,
  isMemoryAutonomyEnabled: () => false,
  getActiveToolCategories: () => [] as ToolCategoryId[],
  getToolSurfaceProfile: () => 'guided' as ToolSurfaceProfileId,
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
  getRunProfile: () => 'auto' as RunProfileSelectionId,
  getBudgetOverrideToolCategories: () => [] as ToolCategoryId[],
  setRunProfile: (profile: RunProfileSelectionId) => profile,
  getSessionApprovedToolCategories: () => [] as ToolCategoryId[],
  consumePendingAutoApprovalNotice: () => null,
  hasPromptFeatureAccess: () => true,
  getWorkspaceRevisionHints: () => ({}),
  getWorkspaceExternallyTouchedPaths: () => [],
  notifyExternalFilesystemTouches: () => undefined,
} as const

Reflect.set(globalThis, 'Log', {
  tag: (scope: string) => ({
    scope,
    debug: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    error: () => undefined,
  }),
})

const staleToolBatchImplementationText = /后续任务实现|待实现/
const legacyBuiltinTools = structureToolDescriptionsForCategory(
  {
    ...legacyCategoriesTools,
    ...timedToolCallTools,
  },
  'general'
)

function stringifyToolResult(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  if (value instanceof Error) return `${value.name}\n${value.message}\n${value.stack ?? ''}`
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value)) return value.map(stringifyToolResult).join('\n')

  return Object.values(value as Record<string, unknown>)
    .map(stringifyToolResult)
    .join('\n')
}

function assertNoStaleToolBatchImplementationText(value: unknown): void {
  assert.doesNotMatch(stringifyToolResult(value), staleToolBatchImplementationText)
}

function createGoalToolTestContext() {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    runtimeEvidence: {
      list: () => [],
      record: () => undefined,
    },
  } as any

  return { artifacts, ctx }
}

function createPlanToolTestContext() {
  const artifacts: any[] = []
  let currentPlan: any[] = []
  const activeContext = {
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-plan',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-plan',
        workspaceRoot: input.workspaceRoot,
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const execution = {
    executionId: 'exec-plan',
    getCurrentPlan: () => currentPlan.map((step) => ({ ...step })),
    updateCurrentPlan: (input: any) => {
      currentPlan = input.plan.map((step: any, index: number) => ({
        id: step.id ?? `step-${index + 1}`,
        title: step.step,
        objective: step.objective,
        status: step.status,
      }))
      return execution.getCurrentPlan()
    },
  }
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    execution,
    hasWorkspaceRoot: () => true,
    system: {
      getOverview: () => ({
        activeWorkspaceRoot: '/repo',
      }),
    },
  } as any

  return { artifacts, ctx, execution }
}

test('tool surface switching is no longer exposed as a standalone builtin control tool', () => {
  assert.equal(Object.hasOwn(builtinTools, 'switch_tool_surface_profile'), false)
  assert.equal(Object.hasOwn(builtinTools, 'switch_run_profile'), true)
})

test('update_plan is available only when plan prompt feature is enabled', () => {
  const createContext = (enabledPromptFeatures: ChatPromptFeatureId[]) =>
    ({
      codingSession: {
        hasPromptFeatureAccess: (feature: ChatPromptFeatureId) =>
          enabledPromptFeatures.includes(feature),
      },
    }) as any

  assert.equal(builtinTools.update_plan.isAvailable?.(createContext([])), false)
  assert.equal(builtinTools.update_plan.isAvailable?.(createContext(['plan'])), true)
})

test('update_plan resolves lifecycle when every visible plan step is terminal', async () => {
  const { artifacts, ctx } = createPlanToolTestContext()

  const result = await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'verify', step: '跑回归验证', status: 'failed' },
        { id: 'cleanup', step: '清理无效路径', status: 'skipped' },
      ],
    },
    ctx
  )

  assert.equal((result as any).activeContextStatus, 'completed')
  assert.equal(artifacts[0]?.status, 'completed')
})

test('update_plan can run concurrently and complete multiple visible plan steps', async () => {
  const { ctx, execution } = createPlanToolTestContext()

  assert.equal(builtinTools.update_plan.isConcurrencySafe?.({} as any), true)

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'inspect', step: '核对当前实现', status: 'in_progress' },
        { id: 'edit', step: '修改计划逻辑', status: 'pending' },
        { id: 'verify', step: '跑回归验证', status: 'pending' },
      ],
    },
    ctx
  )

  const result = await builtinTools.update_plan.execute(
    {
      complete_step: ['inspect', 'edit'],
      evidence: [{ kind: 'manual', summary: '已人工核对两个步骤都完成' }],
    },
    ctx
  )

  assert.deepEqual(
    execution.getCurrentPlan().map((step) => [step.id, step.status]),
    [
      ['inspect', 'completed'],
      ['edit', 'completed'],
      ['verify', 'in_progress'],
    ]
  )
  assert.deepEqual(
    (result as any).completedSteps.map((step: any) => step.id),
    ['inspect', 'edit']
  )
  assert.equal((result as any).completedStep?.id, 'edit')
  assert.equal((result as any).promotedStep?.id, 'verify')
})

test('update_plan complete_step advances the visible execution plan', async () => {
  const { artifacts, ctx, execution } = createPlanToolTestContext()

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'inspect', step: '核对当前实现', status: 'in_progress' },
        { id: 'verify', step: '跑回归验证', status: 'pending' },
      ],
    },
    ctx
  )

  const result = await builtinTools.update_plan.execute(
    {
      complete_step: 'inspect',
      evidence: [{ kind: 'manual', summary: '已核对当前实现路径' }],
    },
    ctx
  )

  assert.equal(execution.getCurrentPlan()[0]?.status, 'completed')
  assert.equal(execution.getCurrentPlan()[1]?.status, 'in_progress')
  assert.equal((result as any).completedStep?.id, 'inspect')
  assert.equal((result as any).promotedStep?.id, 'verify')
  assert.equal((result as any).hostEvidenceStatus, 'not-verifiable')
  assert.match(artifacts[0]?.content ?? '', /completed.*核对当前实现/s)
})

test('update_plan complete_step requires evidence before advancing a step', async () => {
  const { ctx, execution } = createPlanToolTestContext()

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'inspect', step: '核对当前实现', status: 'in_progress' },
        { id: 'verify', step: '跑回归验证', status: 'pending' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_plan.execute(
        {
          complete_step: 'inspect',
        },
        ctx
      ),
    /evidence/i
  )
  assert.equal(execution.getCurrentPlan()[0]?.status, 'in_progress')
})

test('update_plan complete_step verifies claimed host evidence from runtime evidence', async () => {
  const { ctx, execution } = createPlanToolTestContext()
  const runtimeEvidence = [
    {
      id: 'tool-1:command-output:0',
      toolCallId: 'tool-1',
      toolName: 'bash',
      kind: 'command-output',
      importance: 'high',
      lifecycle: 'active',
      createdAt: Date.now(),
      summary: 'cd /repo && bun test src/test/tools/collections/BuiltinTools.test.ts -> completed',
      excerpt: '125 pass',
      freshness: 'fresh',
      metadata: { status: 'completed', exitCode: 0 },
    },
  ]
  ctx.runtimeEvidence = {
    list: () => runtimeEvidence,
    record: () => undefined,
  }

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'verify', step: '跑计划验证', status: 'in_progress' },
      ],
    },
    ctx
  )

  const result = await builtinTools.update_plan.execute(
    {
      complete_step: 'verify',
      evidence: [
        {
          kind: 'verification',
          summary: '计划验证通过',
          command: 'bun test src/test/tools/collections/BuiltinTools.test.ts',
        },
      ],
    },
    ctx
  )

  assert.equal(execution.getCurrentPlan()[0]?.status, 'completed')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
  assert.equal((result as any).hostVerifiedEvidenceCount, 1)
  assert.equal(
    builtinTools.update_plan.schema.safeParse({
      complete_step: 'verify',
      evidence: [{ kind: 'verification', summary: 'missing command' }],
    }).success,
    false
  )

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'missing', step: '跑缺失验证', status: 'in_progress' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_plan.execute(
        {
          complete_step: 'missing',
          evidence: [
            {
              kind: 'verification',
              summary: '缺失验证通过',
              command: 'bun test src/test/missing.test.ts',
            },
          ],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )
})

test('update_plan complete_step verifies file evidence from runtime reads', async () => {
  const { ctx, execution } = createPlanToolTestContext()
  const runtimeEvidence = [
    {
      id: 'read-1:file-read:0',
      toolCallId: 'read-1',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: Date.now(),
      summary: 'Fresh read src/main/tools/collections/builtin/Plans.tool.ts @ rev-1',
      path: 'src/main/tools/collections/builtin/Plans.tool.ts',
      freshness: 'fresh',
      score: 0.98,
    },
  ]
  ctx.runtimeEvidence = {
    list: () => runtimeEvidence,
    record: () => undefined,
  }

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'inspect', step: '审查 plan 工具实现', status: 'in_progress' },
      ],
    },
    ctx
  )

  const result = await builtinTools.update_plan.execute(
    {
      complete_step: 'inspect',
      evidence: [
        {
          kind: 'files',
          summary: '已读取并审查 plan 工具实现',
          paths: ['src/main/tools/collections/builtin/Plans.tool.ts'],
        },
      ],
    },
    ctx
  )

  assert.equal(execution.getCurrentPlan()[0]?.status, 'completed')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
  assert.equal((result as any).hostVerifiedEvidenceCount, 1)
  assert.equal((result as any).hostEvidence[0]?.kind, 'file-read')
})

test('update_plan complete_step reports failed command evidence distinctly', async () => {
  const { ctx, execution } = createPlanToolTestContext()
  ctx.runtimeEvidence = {
    list: () => [
      {
        id: 'failed-verify:command-output:0',
        toolCallId: 'failed-verify',
        toolName: 'bash',
        kind: 'command-output',
        importance: 'pinned',
        lifecycle: 'pinned',
        createdAt: Date.now(),
        summary: 'bun test src/test/tools/collections/BuiltinTools.test.ts -> failed',
        excerpt: '1 fail',
        freshness: 'fresh',
        metadata: { status: 'failed', exitCode: 1 },
      },
    ],
    record: () => undefined,
  }

  await builtinTools.update_plan.execute(
    {
      plan: [{ id: 'verify', step: '跑失败验证', status: 'in_progress' }],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_plan.execute(
        {
          complete_step: 'verify',
          evidence: [
            {
              kind: 'verification',
              summary: '失败验证不应通过',
              command: 'bun test src/test/tools/collections/BuiltinTools.test.ts',
            },
          ],
        },
        ctx
      ),
    /observed but did not pass/i
  )
  assert.equal(execution.getCurrentPlan()[0]?.status, 'in_progress')
})

test('update_plan complete_step accepts command evidence with inserted shell options', async () => {
  const { ctx, execution } = createPlanToolTestContext()
  ctx.runtimeEvidence = {
    list: () => [
      {
        id: 'verify-with-shell-option:command-output:0',
        toolCallId: 'verify-with-shell-option',
        toolName: 'bash',
        kind: 'command-output',
        importance: 'pinned',
        lifecycle: 'pinned',
        createdAt: Date.now(),
        summary: 'rm -v scripts/test_lines.txt && ls -la scripts/test_lines.txt 2>&1 || true',
        excerpt: 'scripts/test_lines.txt',
        freshness: 'fresh',
        metadata: { status: 'exit 0', exitCode: 0 },
      },
    ],
    record: () => undefined,
  }

  await builtinTools.update_plan.execute(
    {
      plan: [{ id: 'verify', step: '验证 shell option 漂移', status: 'in_progress' }],
    },
    ctx
  )

  const result = await builtinTools.update_plan.execute(
    {
      complete_step: 'verify',
      evidence: [
        {
          kind: 'command',
          summary: 'ls 验证命令已运行',
          command: 'ls scripts/test_lines.txt 2>&1',
        },
      ],
    },
    ctx
  )

  assert.equal(execution.getCurrentPlan()[0]?.status, 'completed')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
})

test('update_plan full plan cannot newly complete a step without complete_step', async () => {
  const { ctx, execution } = createPlanToolTestContext()

  await builtinTools.update_plan.execute(
    {
      plan: [
        { id: 'edit', step: '修改内核代码', status: 'in_progress' },
        { id: 'verify', step: '跑回归验证', status: 'pending' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_plan.execute(
        {
          plan: [
            { id: 'edit', step: '修改内核代码', status: 'completed' },
            { id: 'verify', step: '跑回归验证', status: 'in_progress' },
          ],
        },
        ctx
      ),
    /complete_step/i
  )
  assert.equal(execution.getCurrentPlan()[0]?.status, 'in_progress')
})

test('dispatch_agent is available when the runtime can dispatch sub-agents', async () => {
  const calls: unknown[] = []
  const context = {
    dispatchSubAgent: async (input: unknown) => {
      calls.push(input)
      return 'sub-agent completed'
    },
  } as any

  assert.equal(builtinTools.dispatch_agent.isAvailable?.(context), true)

  const result = await builtinTools.dispatch_agent.execute(
    {
      agent_name: 'Scout',
      subagent_type: 'explore',
      tool_scope: 'type_default',
      tool_categories: [],
      mode: 'sync',
      interrupt: false,
      description: 'Read auth flow',
      prompt: 'Inspect auth files and summarize the flow.',
    },
    context
  )

  assert.equal(result, 'sub-agent completed')
  assert.deepEqual(calls, [
    {
      agentName: 'Scout',
      subagentType: 'explore',
      toolScope: 'type_default',
      toolCategories: [],
      prompt: 'Inspect auth files and summarize the flow.',
      description: 'Read auth flow',
      threadId: undefined,
      mode: 'sync',
      readonly: undefined,
      model: undefined,
      routeCategory: undefined,
      attachments: undefined,
      interrupt: false,
    },
  ])
})

test('read_background_job_output reads session-scoped background output incrementally', async () => {
  const reads: unknown[] = []
  const context = {
    readBackgroundJobOutput: async (input: unknown) => {
      reads.push(input)
      return {
        id: 'job-1',
        sessionId: 'session-1',
        kind: 'sub-agent',
        label: 'Scan auth',
        status: 'running',
        truncated: true,
        omittedChars: 42,
        output: 'ready\nskip me\nfinished\n',
      }
    },
  } as any

  assert.equal(builtinTools.read_background_job_output.isAvailable?.(context), true)

  const result = await builtinTools.read_background_job_output.execute(
    {
      job_id: 'job-1',
      filter: 'ready|finished',
    },
    context
  )

  assert.deepEqual(reads, [{ jobId: 'job-1', mode: 'incremental' }])
  assert.match(result, /\[job-1\] sub-agent "Scan auth" running/)
  assert.match(result, /cached output truncated: omitted 42 earlier chars/)
  assert.match(result, /ready/)
  assert.doesNotMatch(result, /skip me/)
  assert.match(result, /finished/)
})

test('read_background_job_output reports missing jobs and empty output clearly', async () => {
  const missingContext = {
    readBackgroundJobOutput: async () => null,
  } as any
  const emptyContext = {
    readBackgroundJobOutput: async () => ({
      id: 'job-1',
      sessionId: 'session-1',
      kind: 'sub-agent',
      label: 'Scan auth',
      status: 'completed',
      output: '',
    }),
  } as any

  assert.equal(builtinTools.read_background_job_output.isAvailable?.({} as any), false)
  assert.equal(
    await builtinTools.read_background_job_output.execute(
      { job_id: 'job-1', mode: 'snapshot' },
      missingContext
    ),
    'Background job "job-1" was not found for this session.'
  )
  assert.match(
    await builtinTools.read_background_job_output.execute(
      { job_id: 'job-1', mode: 'incremental' },
      emptyContext
    ),
    /no new output/
  )
})

test('wait_background_jobs waits for session-scoped background jobs', async () => {
  const waits: unknown[] = []
  const context = {
    waitBackgroundJobs: async (input: unknown) => {
      waits.push(input)
      return [
        {
          id: 'job-1',
          sessionId: 'session-1',
          kind: 'sub-agent',
          label: 'Scan auth',
          status: 'completed',
          output: 'ready\nskip me\nfinished\n',
        },
      ]
    },
  } as any

  assert.equal((builtinTools as any).wait_background_jobs.isAvailable?.(context), true)

  const result = await (builtinTools as any).wait_background_jobs.execute(
    {
      job_ids: ['job-1'],
      timeout_ms: 5_000,
      filter: 'ready|finished',
    },
    context
  )

  assert.deepEqual(waits, [{ jobIds: ['job-1'], timeoutMs: 5_000 }])
  assert.match(result, /\[job-1\] sub-agent "Scan auth" completed/)
  assert.match(result, /ready/)
  assert.doesNotMatch(result, /skip me/)
  assert.match(result, /finished/)
})

test('wait_background_jobs reports empty waits and unavailable context clearly', async () => {
  const context = {
    waitBackgroundJobs: async () => [],
  } as any

  assert.equal((builtinTools as any).wait_background_jobs.isAvailable?.({} as any), false)
  assert.equal(
    await (builtinTools as any).wait_background_jobs.execute({}, context),
    'No background jobs to wait for.'
  )
  await assert.rejects(
    () => (builtinTools as any).wait_background_jobs.execute({}, {} as any),
    /后台 job 等待当前不可用/
  )
})

test('cancel_background_job cancels a session-scoped background job', async () => {
  const cancels: unknown[] = []
  const context = {
    cancelBackgroundJob: async (input: unknown) => {
      cancels.push(input)
      return {
        id: 'job-1',
        sessionId: 'session-1',
        kind: 'sub-agent',
        label: 'Scan auth',
        status: 'cancelled',
        output: '',
      }
    },
  } as any

  assert.equal((builtinTools as any).cancel_background_job.isAvailable?.(context), true)

  const result = await (builtinTools as any).cancel_background_job.execute(
    { job_id: 'job-1' },
    context
  )

  assert.deepEqual(cancels, [{ jobId: 'job-1' }])
  assert.match(result, /\[job-1\] sub-agent "Scan auth" cancelled/)
})

test('cancel_background_job reports missing jobs and unavailable context clearly', async () => {
  const context = {
    cancelBackgroundJob: async () => null,
  } as any

  assert.equal((builtinTools as any).cancel_background_job.isAvailable?.({} as any), false)
  assert.equal(
    await (builtinTools as any).cancel_background_job.execute({ job_id: 'missing' }, context),
    'Background job "missing" was not found for this session.'
  )
  await assert.rejects(
    () => (builtinTools as any).cancel_background_job.execute({ job_id: 'job-1' }, {} as any),
    /后台 job 取消当前不可用/
  )
})

test('call_tool_with_timeout is registered as a builtin control tool', () => {
  assert.ok(legacyBuiltinTools.call_tool_with_timeout)

  const parseResult = legacyBuiltinTools.call_tool_with_timeout.schema.safeParse({
    toolName: 'wait_for_observation',
    args: { reason: 'short wait', target: { kind: 'duration' }, timeoutMs: 10 },
    timeoutMs: 100,
    reason: 'bound an explicit nested wait',
  })

  assert.equal(parseResult.success, true)
})

test('call_tool_chain is registered as a builtin control tool', () => {
  assert.ok(legacyBuiltinTools.call_tool_chain)

  const parseResult = legacyBuiltinTools.call_tool_chain.schema.safeParse({
    steps: [
      {
        id: 'read-package',
        toolName: 'ws_read',
        args: { paths: ['package.json'], maxChars: 20_000 },
        timeoutMs: 1000,
      },
      {
        toolName: 'ws_search',
        args: { query: 'ToolExecutor' },
      },
    ],
    defaultTimeoutMs: 5000,
    stopOnError: true,
    reason: 'batch independent inspection calls',
  })

  assert.equal(parseResult.success, true)
})

test('active directive tools are registered as builtin session controls', () => {
  assert.ok(builtinTools.upsert_active_directive)
  assert.ok(builtinTools.archive_active_directive)
  assert.ok(builtinTools.list_active_directives)

  assert.equal(
    builtinTools.upsert_active_directive.schema.safeParse({
      title: '禁止自动重建索引',
      content: '不要自动批量重建索引。',
      directiveType: 'prohibition',
    }).success,
    true
  )
  assert.equal(
    builtinTools.upsert_active_directive.schema.safeParse({
      title: '禁止自动重建索引',
      content: '不要自动批量重建索引。',
      directiveType: 'global',
      scope: 'workspace',
    }).success,
    false
  )
})

test('recall_context replaces storage-specific context retrieval tools', async () => {
  assert.ok(builtinTools.recall_context)
  assert.equal('search_conversation_history' in builtinTools, false)
  assert.equal('read_evidence' in builtinTools, false)
  assert.equal('read_tool_payload' in builtinTools, false)
  assert.equal('search_terminal_output' in builtinTools, false)
  assert.equal('retrieve_chat_context' in builtinTools, false)

  const calls: string[] = []
  const ctx = {
    sessionId: 'session-context',
    conversation: {
      searchConversationHistory: async (input: any) => {
        calls.push(`conversation:${input.query}`)
        return { source: 'conversation', input }
      },
      searchTerminalOutput: async (input: any) => {
        calls.push(`terminal:${input.query}`)
        return { source: 'terminal', input }
      },
      readEvidence: async (input: any) => {
        calls.push(`evidence:${input.evidenceId}`)
        return { source: 'evidence', input }
      },
      readToolPayload: async (input: any) => {
        calls.push(`tool-payload:${input.toolCallId ?? input.payloadRef}`)
        return { source: 'tool-payload', input }
      },
      retrieveContextPayload: async (input: any) => {
        calls.push(`context-handle:${input.handleId}`)
        return { source: 'context-handle', input }
      },
    },
  } as any

  const allResult = await builtinTools.recall_context.execute(
    { query: 'BASE_REVISION_MISMATCH', kind: 'all' },
    ctx
  )
  const evidenceResult = await builtinTools.recall_context.execute(
    { ref: 'ev_123', refKind: 'evidence', reason: 'need pinned evidence' },
    ctx
  )
  const payloadResult = await builtinTools.recall_context.execute(
    { ref: 'call_abc', refKind: 'tool-payload', reason: 'need full tool result' },
    ctx
  )
  const payloadPathResult = await builtinTools.recall_context.execute(
    {
      ref: 'call_abc',
      refKind: 'tool-payload',
      jsonPath: '$.deep.target',
      reason: 'need truncated branch',
    },
    ctx
  )
  const handleResult = await builtinTools.recall_context.execute(
    { ref: 'message:12', refKind: 'context-handle', reason: 'need compacted context' },
    ctx
  )

  assert.deepEqual(calls, [
    'conversation:BASE_REVISION_MISMATCH',
    'terminal:BASE_REVISION_MISMATCH',
    'evidence:ev_123',
    'tool-payload:call_abc',
    'tool-payload:call_abc',
    'context-handle:message:12',
  ])
  assert.equal((allResult as any).kind, 'all')
  assert.equal((allResult as any).results.length, 2)
  assert.equal((evidenceResult as any).kind, 'evidence')
  assert.equal((payloadResult as any).kind, 'tool-payload')
  assert.equal((payloadPathResult as any).result.input.jsonPath, '$.deep.target')
  assert.equal((handleResult as any).kind, 'context-handle')
})

test('goal tools manage one active session goal through active context', async () => {
  assert.ok(builtinTools.get_goal)
  assert.ok(builtinTools.create_goal)
  assert.ok(builtinTools.update_goal)

  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? `goal-${artifacts.length + 1}`,
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const ctx = { activeContext } as any
  ctx.abortSignal = new AbortController().signal

  const created = await builtinTools.create_goal.execute(
    {
      objective: '完成目标模式协议对齐',
      token_budget: 12000,
      steps: [
        {
          id: 'inspect',
          step: '核对协议现状',
          status: 'in_progress',
        },
        {
          id: 'verify',
          step: '跑回归验证',
          status: 'pending',
        },
      ],
      constraints: [
        {
          id: 'no-screenshots',
          title: '不做浏览器截图',
          content: '浏览器截图不用做。',
          directiveType: 'prohibition',
        },
      ],
    },
    ctx
  )

  assert.equal((created as { status: string }).status, 'active')
  assert.equal(artifacts[0]?.metadata?.goal, true)
  assert.equal(artifacts[0]?.metadata?.goalStatus, 'active')
  assert.equal(artifacts[0]?.metadata?.tokenBudget, 12000)
  assert.equal(artifacts[0]?.metadata?.steps.length, 2)
  assert.equal(artifacts[0]?.metadata?.constraints.length, 1)

  const current = await builtinTools.get_goal.execute({}, ctx)
  assert.equal((current as { goal: { objective: string } }).goal.objective, '完成目标模式协议对齐')
  assert.equal((current as any).goal.steps[1].step, '跑回归验证')
  assert.equal((current as any).goal.constraints[0].title, '不做浏览器截图')

  const promotedState = await builtinTools.update_goal.execute(
    {
      complete_step: 'inspect',
    },
    ctx
  )
  assert.equal((promotedState as { status: string }).status, 'active')
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'completed')
  assert.equal(artifacts[0]?.metadata?.steps[1]?.status, 'in_progress')
  assert.equal((promotedState as any).completedStep?.id, 'inspect')
  assert.equal((promotedState as any).promotedStep?.id, 'verify')

  const updatedState = await builtinTools.update_goal.execute(
    {
      steps: [
        {
          id: 'verify',
          step: '跑回归验证',
          status: 'in_progress',
        },
      ],
    },
    ctx
  )
  assert.equal((updatedState as { status: string }).status, 'active')
  assert.equal(artifacts[0]?.status, 'active')
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'in_progress')

  const advancedState = await builtinTools.update_goal.execute(
    {
      complete_step: '跑回归验证',
    },
    ctx
  )
  assert.equal((advancedState as { status: string }).status, 'active')
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'completed')
  assert.equal((advancedState as any).completedStep?.id, 'verify')
  assert.match((advancedState as any).nextAction, /update_goal/)

  await assert.rejects(
    () => builtinTools.update_goal.execute({ status: 'blocked' }, ctx),
    /blocked audit/i
  )

  artifacts[0].metadata.blockedAuditTurns = 3
  const blocked = await builtinTools.update_goal.execute({ status: 'blocked' }, ctx)
  assert.equal((blocked as { status: string }).status, 'blocked')
  assert.equal(artifacts[0]?.status, 'completed')
  assert.equal(artifacts[0]?.metadata?.goalStatus, 'blocked')
})

test('update_goal complete_step verifies claimed host evidence from runtime evidence', async () => {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const runtimeEvidence = [
    {
      id: 'tool-1:command-output:0',
      toolCallId: 'tool-1',
      toolName: 'bash',
      kind: 'command-output',
      importance: 'high',
      lifecycle: 'active',
      createdAt: Date.now(),
      summary: 'cd /repo && bun test src/test/main/agent/ToolExecutor.test.ts -> completed',
      excerpt: '47 pass',
      freshness: 'fresh',
      metadata: { status: 'completed', exitCode: 0 },
    },
  ]
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    runtimeEvidence: {
      list: () => runtimeEvidence,
      record: () => undefined,
    },
  } as any

  await builtinTools.create_goal.execute(
    {
      objective: '补齐 evidence sign-off',
      steps: [{ id: 'verify', step: '跑目标验证', status: 'in_progress' }],
    },
    ctx
  )

  const result = await builtinTools.update_goal.execute(
    {
      complete_step: 'verify',
      evidence: [
        {
          kind: 'verification',
          summary: '目标验证通过',
          command: 'bun test src/test/main/agent/ToolExecutor.test.ts',
        },
      ],
    },
    ctx
  )

  assert.equal((result as any).completedStep?.id, 'verify')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
  assert.equal((result as any).hostVerifiedEvidenceCount, 1)
  assert.match((result as any).hostEvidence[0]?.summary ?? '', /ToolExecutor\.test\.ts/)
  assert.equal(
    builtinTools.update_goal.schema.safeParse({
      complete_step: 'verify',
      evidence: [{ kind: 'verification', summary: 'missing command' }],
    }).success,
    false
  )
  assert.equal(
    builtinTools.update_goal.schema.safeParse({
      complete_step: 'verify',
      evidence: [{ kind: 'diff', summary: 'missing paths' }],
    }).success,
    false
  )

  artifacts[0].metadata.steps = [{ id: 'missing', step: '跑缺失验证', status: 'in_progress' }]

  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'missing',
          evidence: [
            {
              kind: 'verification',
              summary: '缺失验证通过',
              command: 'bun test src/test/missing.test.ts',
            },
          ],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )
})

test('update_goal full steps cannot newly complete a goal step without complete_step', async () => {
  const { artifacts, ctx } = createGoalToolTestContext()

  await builtinTools.create_goal.execute(
    {
      objective: '补齐 step sign-off gate',
      steps: [
        { id: 'edit', step: '修改目标代码', status: 'in_progress' },
        { id: 'verify', step: '跑目标验证', status: 'pending' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          steps: [
            { id: 'edit', step: '修改目标代码', status: 'completed' },
            { id: 'verify', step: '跑目标验证', status: 'in_progress' },
          ],
        },
        ctx
      ),
    /complete_step/i
  )
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'in_progress')
})

test('update_goal status complete requires all goal steps to be resolved', async () => {
  const { artifacts, ctx } = createGoalToolTestContext()

  await builtinTools.create_goal.execute(
    {
      objective: '防止未完成目标提前收尾',
      steps: [
        { id: 'edit', step: '修改目标代码', status: 'completed' },
        { id: 'verify', step: '跑目标验证', status: 'pending' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () => builtinTools.update_goal.execute({ status: 'complete' }, ctx),
    /unresolved goal steps/i
  )
  assert.equal(artifacts[0]?.metadata?.goalStatus, 'active')
})

test('update_goal complete_step rejects failed or skipped goal steps', async () => {
  const { artifacts, ctx } = createGoalToolTestContext()

  await builtinTools.create_goal.execute(
    {
      objective: '拒绝无效 step sign-off',
      steps: [
        { id: 'failed-step', step: '处理失败步骤', status: 'failed' },
        { id: 'skipped-step', step: '处理跳过步骤', status: 'skipped' },
      ],
    },
    ctx
  )

  await assert.rejects(
    () => builtinTools.update_goal.execute({ complete_step: 'failed-step' }, ctx),
    /requires pending, in_progress, or completed/i
  )
  await assert.rejects(
    () => builtinTools.update_goal.execute({ complete_step: 'skipped-step' }, ctx),
    /requires pending, in_progress, or completed/i
  )
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'failed')
  assert.equal(artifacts[0]?.metadata?.steps[1]?.status, 'skipped')
})

test('update_goal complete_step verifies diff evidence from session evidence ledger', async () => {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const now = Date.now()
  const evidenceLedger = [
    {
      id: 'previous-turn:file-change:0',
      toolCallId: 'previous-turn',
      toolName: 'ws_apply_edit',
      kind: 'file-change',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: now - 1_000,
      summary: 'Updated pkg/x.go',
      path: 'pkg/x.go',
      freshness: 'fresh',
      score: 1,
    },
    {
      id: 'stale-turn:file-change:0',
      toolCallId: 'stale-turn',
      toolName: 'ws_apply_edit',
      kind: 'file-change',
      importance: 'pinned',
      lifecycle: 'reread-required',
      createdAt: now - 2_000,
      summary: 'Previously changed pkg/stale.go',
      path: 'pkg/stale.go',
      freshness: 'stale',
      score: 1,
    },
  ]
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    evidenceLedger,
    runtimeEvidence: {
      list: () => [],
      record: () => undefined,
    },
  } as any

  await builtinTools.create_goal.execute(
    {
      objective: '跨轮次 diff evidence sign-off',
      steps: [{ id: 'edit-x', step: '修改 pkg/x.go', status: 'in_progress' }],
    },
    ctx
  )

  const result = await builtinTools.update_goal.execute(
    {
      complete_step: 'edit-x',
      evidence: [
        {
          kind: 'diff',
          summary: 'pkg/x.go 已修改',
          paths: ['pkg/x.go'],
        },
      ],
    },
    ctx
  )

  assert.equal((result as any).completedStep?.id, 'edit-x')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
  assert.equal((result as any).hostVerifiedEvidenceCount, 1)
  assert.equal((result as any).hostEvidence[0]?.id, 'previous-turn:file-change:0')

  artifacts[0].metadata.steps = [{ id: 'missing', step: '修改不存在文件', status: 'in_progress' }]
  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'missing',
          evidence: [
            {
              kind: 'diff',
              summary: '不存在文件已修改',
              paths: ['pkg/missing.go'],
            },
          ],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )

  artifacts[0].metadata.steps = [{ id: 'stale', step: '修改过期文件', status: 'in_progress' }]
  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'stale',
          evidence: [
            {
              kind: 'diff',
              summary: '过期文件已修改',
              paths: ['pkg/stale.go'],
            },
          ],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )
})

test('update_goal complete_step verifies file evidence from session reads', async () => {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const now = Date.now()
  const evidenceLedger = [
    {
      id: 'previous-turn:file-read:0',
      toolCallId: 'previous-turn',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: now - 1_000,
      summary: 'Fresh read src/main/tools/collections/builtin/Goals.ts @ rev-1',
      path: 'src/main/tools/collections/builtin/Goals.ts',
      freshness: 'fresh',
      score: 0.98,
    },
    {
      id: 'stale-turn:file-read:0',
      toolCallId: 'stale-turn',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'reread-required',
      createdAt: now - 2_000,
      summary: 'Reread required src/main/tools/collections/builtin/OldGoal.ts',
      path: 'src/main/tools/collections/builtin/OldGoal.ts',
      freshness: 'stale',
      score: 0.72,
    },
  ]
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    evidenceLedger,
    runtimeEvidence: {
      list: () => [],
      record: () => undefined,
    },
  } as any

  await builtinTools.create_goal.execute(
    {
      objective: '跨轮次 file evidence sign-off',
      steps: [{ id: 'inspect', step: '审查 Goals.ts', status: 'in_progress' }],
    },
    ctx
  )

  const result = await builtinTools.update_goal.execute(
    {
      complete_step: 'inspect',
      evidence: [
        {
          kind: 'files',
          summary: '已读取 Goals.ts 并确认目标证据逻辑',
          paths: ['src/main/tools/collections/builtin/Goals.ts'],
        },
      ],
    },
    ctx
  )

  assert.equal((result as any).completedStep?.id, 'inspect')
  assert.equal((result as any).hostEvidenceStatus, 'verified')
  assert.equal((result as any).hostEvidence[0]?.id, 'previous-turn:file-read:0')

  artifacts[0].metadata.steps = [{ id: 'stale', step: '拒绝过期读取证据', status: 'in_progress' }]
  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'stale',
          evidence: [
            {
              kind: 'files',
              summary: '过期读取证据不应通过',
              paths: ['src/main/tools/collections/builtin/OldGoal.ts'],
            },
          ],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )
})

test('update_goal complete_step reports failed command evidence distinctly', async () => {
  const { artifacts, ctx } = createGoalToolTestContext()
  ctx.runtimeEvidence = {
    list: () => [
      {
        id: 'goal-failed-verify:command-output:0',
        toolCallId: 'goal-failed-verify',
        toolName: 'bash',
        kind: 'command-output',
        importance: 'pinned',
        lifecycle: 'pinned',
        createdAt: Date.now(),
        summary: 'bun test src/test/main/agent/ToolExecutor.test.ts -> failed',
        excerpt: 'expected true but got false',
        freshness: 'fresh',
        metadata: { status: 'failed', exitCode: 1 },
      },
    ],
    record: () => undefined,
  }

  await builtinTools.create_goal.execute(
    {
      objective: '区分失败验证证据',
      steps: [{ id: 'verify', step: '跑失败目标验证', status: 'in_progress' }],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'verify',
          evidence: [
            {
              kind: 'verification',
              summary: '失败目标验证不应通过',
              command: 'bun test src/test/main/agent/ToolExecutor.test.ts',
            },
          ],
        },
        ctx
      ),
    /observed but did not pass/i
  )
  assert.equal(artifacts[0]?.metadata?.steps[0]?.status, 'in_progress')
})

test('update_goal complete_step requires verification evidence after claimed diff evidence', async () => {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const now = Date.now()
  const evidenceLedger = [
    {
      id: 'old-command:command-output:0',
      toolCallId: 'old-command',
      toolName: 'ws_run_command',
      kind: 'command-output',
      importance: 'high',
      lifecycle: 'active',
      createdAt: now - 2_000,
      summary: 'bun test src/foo.test.ts -> completed',
      excerpt: '12 pass',
      freshness: 'fresh',
      metadata: { status: 'completed', exitCode: 0 },
    },
    {
      id: 'new-diff:file-change:0',
      toolCallId: 'new-diff',
      toolName: 'ws_apply_edit',
      kind: 'file-change',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: now - 1_000,
      summary: 'Updated src/foo.ts',
      path: 'src/foo.ts',
      freshness: 'fresh',
      score: 1,
    },
  ]
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    evidenceLedger,
    runtimeEvidence: {
      list: () => [],
      record: () => undefined,
    },
  } as any

  await builtinTools.create_goal.execute(
    {
      objective: '拒绝旧验证签收新改动',
      steps: [{ id: 'edit', step: '修改并验证 src/foo.ts', status: 'in_progress' }],
    },
    ctx
  )

  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'edit',
          evidence: [
            {
              kind: 'diff',
              summary: 'src/foo.ts 已修改',
              paths: ['src/foo.ts'],
            },
            {
              kind: 'verification',
              summary: '测试通过',
              command: 'bun test src/foo.test.ts',
            },
          ],
        },
        ctx
      ),
    /verification evidence.*after.*diff evidence/i
  )

  evidenceLedger.push({
    id: 'new-command:command-output:0',
    toolCallId: 'new-command',
    toolName: 'ws_run_command',
    kind: 'command-output',
    importance: 'high',
    lifecycle: 'active',
    createdAt: now,
    summary: 'bun test src/foo.test.ts -> completed',
    excerpt: '12 pass',
    freshness: 'fresh',
    metadata: { status: 'completed', exitCode: 0 },
  })

  const result = await builtinTools.update_goal.execute(
    {
      complete_step: 'edit',
      evidence: [
        {
          kind: 'diff',
          summary: 'src/foo.ts 已修改',
          paths: ['src/foo.ts'],
        },
        {
          kind: 'verification',
          summary: '测试通过',
          command: 'bun test src/foo.test.ts',
        },
      ],
    },
    ctx
  )

  assert.equal((result as any).hostEvidenceStatus, 'verified')
})

test('update_goal complete_step matches command evidence by shell segments', async () => {
  const artifacts: any[] = []
  const activeContext = {
    listActiveContextArtifacts: async ({ status }: { status?: string } = {}) =>
      artifacts.filter((artifact) => status === 'all' || artifact.status === (status ?? 'active')),
    upsertActiveContextArtifact: async (input: any) => {
      const now = Date.now()
      const artifact = {
        id: input.id ?? 'active-goal',
        kind: input.kind,
        scope: input.scope ?? 'session',
        status: input.status ?? 'active',
        sessionId: 'session-goal',
        title: input.title,
        content: input.content,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      }
      const existingIndex = artifacts.findIndex((entry) => entry.id === artifact.id)
      if (existingIndex >= 0) artifacts[existingIndex] = artifact
      else artifacts.push(artifact)
      return artifact
    },
  }
  const runtimeEvidence = [
    {
      id: 'tool-1:command-output:0',
      toolCallId: 'tool-1',
      toolName: 'bash',
      kind: 'command-output',
      importance: 'high',
      lifecycle: 'active',
      createdAt: Date.now(),
      summary:
        'cd /repo && rm -v scripts/test_lines.txt && ls -la scripts/test_lines.txt 2>&1 || true -> completed',
      excerpt: 'removed scripts/test_lines.txt',
      freshness: 'fresh',
      metadata: { status: 'completed', exitCode: 0 },
    },
  ]
  const ctx = {
    activeContext,
    abortSignal: new AbortController().signal,
    runtimeEvidence: {
      list: () => runtimeEvidence,
      record: () => undefined,
    },
  } as any

  await builtinTools.create_goal.execute(
    {
      objective: '命令证据匹配',
      steps: [{ id: 'command', step: '核验命令证据', status: 'in_progress' }],
    },
    ctx
  )

  const result = await builtinTools.update_goal.execute(
    {
      complete_step: 'command',
      evidence: [
        {
          kind: 'command',
          summary: '复核文件删除命令',
          command: 'rm -v scripts/test_lines.txt && ls scripts/test_lines.txt 2>&1',
        },
      ],
    },
    ctx
  )
  assert.equal((result as any).hostEvidenceStatus, 'verified')

  artifacts[0].metadata.steps = [{ id: 'bare', step: '拒绝过宽命令引用', status: 'in_progress' }]
  await assert.rejects(
    () =>
      builtinTools.update_goal.execute(
        {
          complete_step: 'bare',
          evidence: [{ kind: 'command', summary: '过宽命令引用', command: 'ls' }],
        },
        ctx
      ),
    /not backed by host-observed evidence/i
  )
})

test('upsert_active_directive persists session requirement directive', async () => {
  const upserts: unknown[] = []

  const result = await builtinTools.upsert_active_directive.execute(
    {
      id: 'no-auto-reindex',
      title: '禁止自动重建索引',
      content: '不要自动批量重建索引。',
      directiveType: 'prohibition',
      sourceMessageId: 'message-1',
    },
    {
      activeContext: {
        upsertActiveContextArtifact: async (input: unknown) => {
          upserts.push(input)
          return { id: 'no-auto-reindex', ...(input as Record<string, unknown>) }
        },
      },
    } as any
  )

  assert.deepEqual(upserts, [
    {
      id: 'no-auto-reindex',
      kind: 'requirement',
      scope: 'session',
      status: 'active',
      title: '禁止自动重建索引',
      content: '不要自动批量重建索引。',
      sourceMessageId: 'message-1',
      metadata: {
        directive: true,
        directiveType: 'prohibition',
      },
    },
  ])
  assert.equal((result as { directive: { id: string } }).directive.id, 'no-auto-reindex')
})

test('archive_active_directive only archives matching active directives', async () => {
  const archives: unknown[] = []
  const result = await builtinTools.archive_active_directive.execute(
    {
      directiveType: 'prohibition',
    },
    {
      activeContext: {
        listActiveContextArtifacts: async () => [
          {
            id: 'directive-1',
            kind: 'requirement',
            scope: 'session',
            status: 'active',
            sessionId: 'session-1',
            title: '禁止自动重建索引',
            content: '不要自动批量重建索引。',
            metadata: { directive: true, directiveType: 'prohibition' },
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'ordinary-requirement',
            kind: 'requirement',
            scope: 'session',
            status: 'active',
            sessionId: 'session-1',
            title: '普通约束',
            content: '普通 active context 不能被 directive 工具误归档。',
            metadata: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        archiveActiveContextArtifacts: async (filter: unknown) => {
          archives.push(filter)
          return []
        },
      },
    } as any
  )

  assert.deepEqual(archives, [{ ids: ['directive-1'] }])
  assert.deepEqual((result as { archivedIds: string[] }).archivedIds, ['directive-1'])
})

test('archive_active_directive explains goal constraint ids are not session directives', async () => {
  const result = await builtinTools.archive_active_directive.execute(
    {
      ids: ['c-test-1'],
    },
    {
      activeContext: {
        listActiveContextArtifacts: async () => [
          {
            id: 'goal-active',
            kind: 'requirement',
            scope: 'session',
            status: 'active',
            sessionId: 'session-1',
            title: '当前目标',
            content: '目标说明',
            metadata: {
              goal: true,
              constraints: [
                {
                  id: 'c-test-1',
                  title: '不要修改系统配置',
                  content: '测试目标约束。',
                  directiveType: 'prohibition',
                },
              ],
            },
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
    } as any
  ) as {
    archivedCount: number
    diagnostic?: {
      reason: string
      possibleGoalConstraintIds: string[]
      message: string
    }
  }

  assert.equal(result.archivedCount, 0)
  assert.equal(result.diagnostic?.reason, 'goal_constraint')
  assert.deepEqual(result.diagnostic?.possibleGoalConstraintIds, ['c-test-1'])
  assert.match(result.diagnostic?.message ?? '', /update_goal/)
})

test('tool_reflect is registered as a hidden reflection proxy', () => {
  assert.ok(legacyBuiltinTools.tool_reflect)

  const parseResult = legacyBuiltinTools.tool_reflect.schema.safeParse({
    toolName: 'ws_read',
    args: { paths: ['package.json'], maxChars: 20_000 },
    timeoutMs: 10_000,
    reason: 'one-shot hidden tool call',
  })

  assert.equal(parseResult.success, true)
  assert.match(legacyBuiltinTools.tool_reflect.description, /tool_read/)
  assert.match(legacyBuiltinTools.tool_reflect.description, /schema_preview/)
  assert.match(legacyBuiltinTools.tool_reflect.description, /不要根据工具名或相似工具猜字段/)
  assert.match(legacyBuiltinTools.tool_reflect.description, /loadable/)
  assert.match(legacyBuiltinTools.tool_reflect.description, /tool_replace/)
})

test('tool space protocol replaces retired discovery tools', () => {
  assert.ok(legacyBuiltinTools.tool_batch)
  assert.ok(builtinTools.tool_map)
  assert.ok(legacyBuiltinTools.tool_find)
  assert.ok(legacyBuiltinTools.tool_page)
  assert.ok(builtinTools.tool_read)
  assert.ok(builtinTools.tool_replace)
  assert.equal('tool_list_names' in builtinTools, false)
  assert.equal('tool_search' in builtinTools, false)
  assert.equal('tool_describe' in builtinTools, false)
  assert.equal('tool_prepare' in builtinTools, false)
  assert.equal('list_available_tools' in builtinTools, false)
  assert.equal('load_tool_schemas' in builtinTools, false)
  assert.equal('list_inactive_plugins' in builtinTools, false)
  assert.equal('enable_tool_categories' in builtinTools, false)
  assert.equal('disable_tool_categories' in builtinTools, false)
})

test('tool_replace description advertises workspace root setup before page-in', () => {
  assert.match(builtinTools.tool_replace.description, /active workspace root/)
  assert.match(builtinTools.tool_replace.description, /workspace_roots/)
})

test('request_confirmation description routes complex cards to user action cards', () => {
  assert.match(builtinTools.request_confirmation.description, /show_user_action_cards/)
})

test('suggest_system_tool_install description advertises predefined command support', () => {
  assert.match(builtinTools.suggest_system_tool_install.description, /预定义/)
  assert.match(builtinTools.suggest_system_tool_install.description, /suggested:\s*false/)
})

test('tool_map maxToolsPerCategory schema documents dynamic row budget cap', () => {
  const schema = builtinTools.tool_map.schema as unknown as {
    shape: { maxToolsPerCategory: { description?: string } }
  }
  const description = schema.shape.maxToolsPerCategory.description ?? ''

  assert.match(description, /category_row_budget/)
  assert.match(description, /parameterAdjusted/)
})

test('goal step schemas do not describe steps as a replacement for visible plans', () => {
  const createGoalSchema = builtinTools.create_goal.schema as unknown as {
    shape: { steps: { description?: string } }
  }
  const updateGoalSchema = builtinTools.update_goal.schema as unknown as {
    shape: { steps: { description?: string } }
  }

  for (const description of [
    createGoalSchema.shape.steps.description ?? '',
    updateGoalSchema.shape.steps.description ?? '',
  ]) {
    assert.match(description, /update_plan/)
    assert.match(description, /不替代/)
    assert.doesNotMatch(description, /替代单独的 plan 状态/)
  }
})

test('tool_batch is registered as the ToolOS batch manager', () => {
  assert.ok(legacyBuiltinTools.tool_batch)

  const discoverParse = legacyBuiltinTools.tool_batch.schema.safeParse({
    action: 'discover',
    queries: ['workspace read', 'run commands'],
    categoryIds: ['workspace'],
    domainIds: ['workspace'],
    toolOsStates: ['loadable'],
    reason: 'Need a batch directory before importing tools',
  })
  const importParse = legacyBuiltinTools.tool_batch.schema.safeParse({
    action: 'import',
    domainIds: ['workspace'],
    toolOsStates: ['loadable'],
    reason: 'Need all workspace tools for a coding task',
  })

  assert.equal(discoverParse.success, true)
  assert.equal(importParse.success, true)
  assert.match(legacyBuiltinTools.tool_batch.description, /批量|batch/i)
  assert.match(legacyBuiltinTools.tool_batch.description, /domainIds\/toolOsStates/)
  assert.match(legacyBuiltinTools.tool_batch.description, /tool_replace/)
  assert.match(legacyBuiltinTools.tool_batch.description, /next turn|下一轮/i)
  assert.doesNotMatch(legacyBuiltinTools.tool_batch.description, /categoryGroupIds|availability:"all"/)
  assert.match(builtinTools.tool_map.description, /domainIds\/toolOsStates/)
  assert.doesNotMatch(builtinTools.tool_map.description, /categoryGroupIds|availability:"all"/)
  assert.match(legacyBuiltinTools.tool_page.description, /domainIds\/toolOsStates/)
  assert.doesNotMatch(legacyBuiltinTools.tool_page.description, /传 kind、availability、limit/)

  const removedFilterInputs = [
    {
      name: 'tool_find availability',
      schema: legacyBuiltinTools.tool_find.schema,
      input: { query: 'workspace', availability: 'all' },
    },
    {
      name: 'tool_find categoryGroupIds',
      schema: legacyBuiltinTools.tool_find.schema,
      input: { query: 'workspace', categoryGroupIds: ['workspace-read'] },
    },
    {
      name: 'tool_page availability',
      schema: legacyBuiltinTools.tool_page.schema,
      input: { availability: 'all' },
    },
    {
      name: 'tool_map categoryGroupIds',
      schema: builtinTools.tool_map.schema,
      input: { categoryGroupIds: ['workspace-read'] },
    },
    {
      name: 'tool_batch availability',
      schema: legacyBuiltinTools.tool_batch.schema,
      input: {
        action: 'discover',
        queries: ['workspace'],
        availability: 'all',
        reason: 'Legacy filter should be rejected',
      },
    },
    {
      name: 'tool_batch categoryGroupIds',
      schema: legacyBuiltinTools.tool_batch.schema,
      input: {
        action: 'discover',
        categoryGroupIds: ['workspace-code'],
        reason: 'Legacy filter should be rejected',
      },
    },
  ]

  for (const entry of removedFilterInputs) {
    assert.equal(
      entry.schema.safeParse(entry.input).success,
      false,
      `${entry.name} should be rejected`
    )
  }
})

test('tool_request queues an allocator request for next-turn tool leasing', async () => {
  assert.ok(legacyBuiltinTools.tool_request)

  const parseResult = legacyBuiltinTools.tool_request.schema.safeParse({
    intent: 'Need workspace edit tools',
    operations: ['read', 'edit'],
    targets: ['src/main/agent'],
    reason: 'User asked for an implementation change',
  })
  assert.equal(parseResult.success, true)

  const queued: unknown[] = []
  const result = (await legacyBuiltinTools.tool_request.execute(
    {
      intent: 'Need workspace edit tools',
      operations: ['read', 'edit'],
      targets: ['src/main/agent'],
      reason: 'User asked for an implementation change',
    },
    {
      codingSession: {
        enqueueToolAllocatorRequest: (request: unknown) => {
          queued.push(request)
          return queued.length
        },
      },
    } as any
  )) as { queued: boolean; pendingRequests: number; nextTurnHint: string }

  assert.equal(result.queued, true)
  assert.equal(result.pendingRequests, 1)
  assert.match(result.nextTurnHint, /下一轮/)
  assert.deepEqual(queued, [
    {
      intent: 'Need workspace edit tools',
      operations: ['read', 'edit'],
      targets: ['src/main/agent'],
      reason: 'User asked for an implementation change',
    },
  ])
})

test('tool_request reports a hard failure when the session cannot enqueue allocator requests', async () => {
  assert.ok(legacyBuiltinTools.tool_request)

  const result = (await legacyBuiltinTools.tool_request.execute(
    {
      intent: 'Need workspace edit tools',
      operations: ['read', 'edit'],
      targets: ['src/main/agent'],
      reason: 'User asked for an implementation change',
    },
    {
      codingSession: {},
    } as any
  )) as { queued: boolean; pendingRequests: number; nextTurnHint: string }

  assert.equal(result.queued, false)
  assert.equal(result.pendingRequests, 0)
  assert.doesNotMatch(result.nextTurnHint, /已提交/)
  assert.match(result.nextTurnHint, /不支持|不可用|visible|可见工具/)
})

test('tool_map returns full category toolNames index without schema payloads', async () => {
  const result = (await builtinTools.tool_map.execute(
    {
      kind: 'tool',
      categoryIds: ['general', 'workspace-inspect'],
      categoryLimit: 4,
      maxToolsPerCategory: 1,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect', 'web'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect', 'web'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: 'General', description: 'General tools' },
          enabled: true,
          tools: [
            { name: 'tool_request', description: 'Request tools', permissions: [] },
            { name: 'tool_map', description: 'Tool map', permissions: [] },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: 'Workspace inspect', description: 'Read' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: 'Read files',
              permissions: [],
            },
          ],
        },
        {
          category: { id: 'web', label: 'Web', description: 'Web tools' },
          enabled: true,
          tools: [{ name: 'web_search', description: 'Search web', permissions: [] }],
        },
      ],
    } as any
  )) as {
    categories: Array<{
      categoryId: string
      toolNames: string[]
      totalToolNameCount: number
      toolsReturnedCount: number
      hasMoreTools: boolean
    }>
  }

  const general = result.categories.find((category) => category.categoryId === 'general')
  const workspaceInspect = result.categories.find(
    (category) => category.categoryId === 'workspace-inspect'
  )

  assert.ok(general)
  assert.deepEqual(general.toolNames, ['tool_map', 'tool_request'])
  assert.equal(general.totalToolNameCount, 2)
  assert.equal(general.toolsReturnedCount, 1)
  assert.equal(general.hasMoreTools, true)
  assert.ok(workspaceInspect)
  assert.deepEqual(workspaceInspect.toolNames, ['ws_read'])
  assert.equal(JSON.stringify(result).includes('inputSchema'), false)
})

test('tool_find query accepts only Chinese or English search text', () => {
  const validQueries = [
    'workspace read',
    '生成 Word',
    'timeoutMs 1000',
    '工具_搜索 fs:read',
    'turn on extension approval prompt',
  ]
  const invalidQueries = ['ツール検索', '도구 검색', 'поиск tool', '工具 🚀']

  for (const query of validQueries) {
    assert.equal(
      legacyBuiltinTools.tool_find.schema.safeParse({ query }).success,
      true,
      `${query} should be accepted`
    )
  }

  for (const query of invalidQueries) {
    assert.equal(
      legacyBuiltinTools.tool_find.schema.safeParse({ query }).success,
      false,
      `${query} should be rejected`
    )
  }
})

test('tool_map find query accepts normal diagnostic prompts up to the tool_find limit', () => {
  const longDiagnosticQuery =
    'tool_read update_plan produce_artifact wait_for_observation switch_run_profile '.repeat(2).trim()

  assert.ok(longDiagnosticQuery.length > 120)
  assert.ok(longDiagnosticQuery.length <= 240)
  assert.equal(
    builtinTools.tool_map.schema.safeParse({
      op: 'find',
      query: longDiagnosticQuery,
    }).success,
    true
  )
})

test('tool category filters accept workspace child category ids emitted by tool pages', () => {
  const cases = [
    {
      name: 'tool_find',
      schema: legacyBuiltinTools.tool_find.schema,
      input: {
        query: 'workspace read',
        categoryIds: ['workspace-inspect'],
        domainIds: ['workspace'],
        toolOsStates: ['loadable'],
      },
    },
    {
      name: 'tool_page',
      schema: legacyBuiltinTools.tool_page.schema,
      input: {
        categoryIds: ['workspace-inspect'],
        domainIds: ['workspace'],
        toolOsStates: ['loadable'],
      },
    },
    {
      name: 'tool_map',
      schema: builtinTools.tool_map.schema,
      input: {
        categoryIds: ['workspace-inspect'],
        domainIds: ['workspace'],
        toolOsStates: ['loadable'],
      },
    },
  ]

  for (const entry of cases) {
    assert.equal(
      entry.schema.safeParse(entry.input).success,
      true,
      `${entry.name} should accept workspace-inspect`
    )
    assert.equal(
      entry.schema.safeParse({ ...entry.input, categoryIds: ['workspace-edit'] }).success,
      true,
      `${entry.name} should accept workspace-edit`
    )
    assert.equal(
      entry.schema.safeParse({ ...entry.input, categoryIds: ['workspace-execute'] }).success,
      true,
      `${entry.name} should accept workspace-execute`
    )
  }
})

test('tool_page filters ToolOS domains and page states', async () => {
  const result = (await legacyBuiltinTools.tool_page.execute(
    {
      kind: 'tool',
      domainIds: ['research'],
      toolOsStates: ['loadable'],
      limit: 10,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_page'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [{ name: 'read_context', description: 'Read context.', permissions: [] }],
        },
        {
          category: { id: 'web', label: '网络搜索' },
          enabled: false,
          tools: [{ name: 'web_search', description: 'Search the web.', permissions: [] }],
        },
        {
          category: { id: 'browser', label: '浏览器工作区' },
          enabled: false,
          tools: [{ name: 'browser_click', description: 'Click a page.', permissions: [] }],
        },
      ],
    } as any
  )) as {
    filters: { domainIds: string[]; toolOsStates: string[]; expandedCategoryIds: string[] }
    pages: Array<{ name: string; categoryId: string; toolOsState: string }>
  }

  assert.deepEqual(result.filters.domainIds, ['research'])
  assert.deepEqual(result.filters.toolOsStates, ['loadable'])
  assert.deepEqual(result.filters.expandedCategoryIds, ['web'])
  assert.deepEqual(
    result.pages.map((page) => page.name),
    ['web_search']
  )
  assert.ok(result.pages.every((page) => page.categoryId === 'web'))
  assert.ok(result.pages.every((page) => page.toolOsState === 'loadable'))
})

test('tool_find status summary separates search domain from matched candidates', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'alpha',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'read_context', description: 'Alpha context reader.', permissions: [] },
            { name: 'write_context', description: 'Write current context.', permissions: [] },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string }>
    statusSummary: {
      scope?: string
      total: number
      totalTools: number
      matchedTotal?: number
    }
  }

  assert.deepEqual(
    result.pages.map((page) => page.name),
    ['read_context']
  )
  assert.equal(result.statusSummary.scope, 'search_domain')
  assert.equal(result.statusSummary.total, 2)
  assert.equal(result.statusSummary.totalTools, 2)
  assert.equal(result.statusSummary.matchedTotal, 1)
})

test('tool_batch discover resolves multiple queries and groups pages by category', async () => {
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'discover',
      queries: ['workspace read', 'commands'],
      categoryIds: ['workspace'],
      maxMatchesPerQuery: 4,
      reason: 'Batch discover coding tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch', 'tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'tool_batch', description: 'Batch manage ToolOS pages.', permissions: [] },
            {
              name: 'run_command',
              description: 'Run local commands.',
              permissions: ['process:exec'],
            },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: 'Read workspace project files.',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    action: string
    queryResults: Array<{ query: string; pages: Array<{ name: string }> }>
    groupedByCategory: Array<{ categoryId: string; pages: Array<{ name: string }> }>
    resolvedPageIn: string[]
  }

  assert.equal(result.action, 'discover')
  assert.deepEqual(
    result.queryResults.map((entry) => entry.query),
    ['workspace read', 'commands']
  )
  assert.ok(result.queryResults[0]?.pages.some((page) => page.name === 'ws_read'))
  assert.ok(result.queryResults[1]?.pages.some((page) => page.name === 'run_command'))
  assert.ok(result.groupedByCategory.some((entry) => entry.categoryId === 'workspace-inspect'))
  assert.ok(result.resolvedPageIn.includes('capability:workspace'))
})

test('tool_batch discovers ToolOS domains and state targets without category group indirection', async () => {
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'discover',
      domainIds: ['workspace'],
      toolOsStates: ['loadable'],
      reason: 'Find loadable workspace ToolOS pages',
    } as any,
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: 'Read workspace project files.',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [
            {
              name: 'ws_prepare_edit',
              description: 'Prepare workspace edits.',
              permissions: ['fs:write'],
            },
          ],
        },
        {
          category: { id: 'web', label: '网络搜索' },
          enabled: false,
          tools: [{ name: 'web_search', description: 'Search the web.', permissions: ['network'] }],
        },
      ],
    } as any
  )) as {
    filters: {
      domainIds: string[]
      toolOsStates: string[]
      expandedCategoryIds: string[]
    }
    matchedPages: Array<{ categoryId: string; toolOsState: string }>
    resolvedPageIn: string[]
  }

  assert.deepEqual(result.filters.domainIds, ['workspace'])
  assert.deepEqual(result.filters.toolOsStates, ['loadable'])
  assert.deepEqual(result.filters.expandedCategoryIds, [
    'workspace',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
    'code-intelligence',
  ])
  assert.ok(result.matchedPages.some((page) => page.categoryId === 'workspace-inspect'))
  assert.equal(
    result.matchedPages.some((page) => page.categoryId === 'web'),
    false
  )
  assert.ok(result.matchedPages.every((page) => page.toolOsState === 'loadable'))
  assert.ok(result.resolvedPageIn.includes('tool:ws_read'))
})

test('tool_map exposes workspace as an explicit bundle category', async () => {
  const result = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      categoryIds: ['workspace'],
      maxToolsPerCategory: 10,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace', label: '工作区（全部）' },
          enabled: false,
          tools: [],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            { name: 'workspace_read', description: 'Read files.', permissions: ['fs:read'] },
            { name: 'workspace_search', description: 'Search files.', permissions: ['fs:read'] },
          ],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [
            { name: 'workspace_patch', description: 'Patch files.', permissions: ['fs:write'] },
          ],
        },
        {
          category: { id: 'workspace-execute', label: '验证与执行' },
          enabled: false,
          tools: [],
        },
      ],
    } as any
  )) as {
    categories: Array<{
      categoryId: string
      categoryKind?: string
      parentCategoryId?: string | null
      subCategoryIds?: string[]
      childToolCount?: number
      childStatusSummary?: { totalTools: number }
    }>
  }

  const workspace = result.categories.find((category) => category.categoryId === 'workspace')
  const inspect = result.categories.find((category) => category.categoryId === 'workspace-inspect')

  assert.equal(workspace?.categoryKind, 'bundle')
  assert.deepEqual(workspace?.subCategoryIds, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
  assert.equal(workspace?.childToolCount, 3)
  assert.equal(workspace?.childStatusSummary?.totalTools, 3)
  assert.equal(inspect?.categoryKind, 'leaf')
  assert.equal(inspect?.parentCategoryId, 'workspace')
})

test('tool_map filters explicit ToolOS categories without group indirection', async () => {
  const result = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      categoryIds: ['workspace-inspect', 'code-intelligence'],
      maxToolsPerCategory: 10,
    } as any,
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: 'Read workspace files.',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'code-intelligence', label: '代码智能' },
          enabled: false,
          tools: [
            {
              name: 'codegraph_search_symbols',
              description: 'Search indexed code symbols.',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [
            {
              name: 'ws_prepare_edit',
              description: 'Prepare edits.',
              permissions: ['fs:write'],
            },
          ],
        },
      ],
    } as any
  )) as {
    filters: { categoryIds: string[]; expandedCategoryIds: string[] }
    categories: Array<{ categoryId: string }>
  }

  assert.deepEqual(result.filters.categoryIds, ['workspace-inspect', 'code-intelligence'])
  assert.deepEqual(result.filters.expandedCategoryIds, ['workspace-inspect', 'code-intelligence'])
  assert.ok(result.categories.some((category) => category.categoryId === 'workspace-inspect'))
  assert.ok(result.categories.some((category) => category.categoryId === 'code-intelligence'))
  assert.equal(
    result.categories.some((category) => category.categoryId === 'workspace-edit'),
    false
  )
})

test('tool_page marks directly enableable categories as loadable without an approval broker', async () => {
  const result = (await legacyBuiltinTools.tool_page.execute(
    {
      kind: 'tool',
      categoryIds: ['system-control'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      hasWorkspaceRoot: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'reveal_path',
              description: 'Reveal a path in the OS file manager.',
              permissions: ['system:open'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      name: string
      availability: string
      nextAction: string
      access?: { gates?: { capability?: string; security?: string; residency?: string } }
    }>
  }

  assert.equal(result.pages[0]?.name, 'reveal_path')
  assert.equal(result.pages[0]?.availability, 'loadable')
  assert.equal(result.pages[0]?.nextAction, 'replace_page')
  assert.equal(result.pages[0]?.access?.gates?.capability, 'loadable')
  assert.equal(result.pages[0]?.access?.gates?.security, 'granted')
  assert.equal(result.pages[0]?.access?.gates?.residency, 'not_resident')
})

test('tool_batch does not expose schema-preview read actions', () => {
  const parseResult = legacyBuiltinTools.tool_batch.schema.safeParse(
    {
      action: 'read',
      pageIds: ['tool:call_tool_with_timeout', 'tool:missing_tool'],
      detail: 'schema_preview',
      reason: 'Need schemas for batch reflection planning',
    }
  )

  assert.equal(parseResult.success, false)
})

test('tool_batch actions do not expose stale implementation fallback text', async () => {
  const createContext = () => {
    const enabledCategories = new Set<ToolCategoryId>(['general', 'system-control'])
    const loadedToolNames = new Set<string>(['tool_batch'])

    return {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [...loadedToolNames],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        disableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.delete(category))
          return [...enabledCategories]
        },
        enableToolNames: (toolNames: string[]) => {
          toolNames.forEach((toolName) => loadedToolNames.add(toolName))
          return [...loadedToolNames]
        },
        disableToolNames: (toolNames: string[]) => {
          toolNames.forEach((toolName) => loadedToolNames.delete(toolName))
          return [...loadedToolNames]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch', 'reveal_path'],
      describeToolInputSchema: (toolName: string) =>
        toolName === 'reveal_path'
          ? {
              profileId: 'guided',
              description: 'Reveal a path.',
              schema: { type: 'object', properties: { path: { type: 'string' } } },
            }
          : null,
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: enabledCategories.has('general'),
          tools: [{ name: 'tool_batch', description: 'Batch manager.', permissions: [] }],
        },
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: enabledCategories.has('system-control'),
          tools: [
            { name: 'reveal_path', description: 'Reveal a path.', permissions: ['system:open'] },
          ],
        },
      ],
    } as any
  }

  const supportedInputs: Array<Parameters<typeof legacyBuiltinTools.tool_batch.execute>[0]> = [
    { action: 'plan', categoryIds: ['system-control'], reason: 'Check batch plan' },
    { action: 'discover', categoryIds: ['system-control'], reason: 'Discover batch tools' },
    { action: 'import', categoryIds: ['system-control'], reason: 'Import batch tools' },
    {
      action: 'replace',
      pageIn: ['tool:reveal_path'],
      reason: 'Replace batch tool pages',
    },
    { action: 'remove', categoryIds: ['system-control'], reason: 'Remove batch tools' },
  ]

  for (const input of supportedInputs) {
    const result = await legacyBuiltinTools.tool_batch.execute(input, createContext())
    assertNoStaleToolBatchImplementationText(result)
  }

  let unknownActionError: unknown = null
  try {
    const result = await runToolBatch(createContext(), {
      action: 'unknown',
      queries: [],
      categoryIds: ['system-control'],
      domainIds: [],
      toolOsStates: [],
      pageIds: [],
      pageIn: [],
      pageOut: [],
      kinds: ['tool', 'capability', 'plugin'],
      detail: 'brief',
      maxMatchesPerQuery: 4,
      maxToolsPerCategory: 12,
      dryRun: false,
      reason: 'Exercise runtime unreachable branch',
    } as any)

    assertNoStaleToolBatchImplementationText(result)
  } catch (error) {
    unknownActionError = error
  }

  assert.ok(
    unknownActionError,
    'unknown tool_batch action should not return a normal fallback result'
  )
  assertNoStaleToolBatchImplementationText(unknownActionError)
  assert.match(
    String((unknownActionError as Error).message),
    /unknown|unsupported|unreachable|未知/i
  )
})

test('tool_read describes loadable capability pages without control-role reflection wording', async () => {
  const result = (await builtinTools.tool_read.execute(
    {
      ids: ['capability:system-control'],
      detail: 'full',
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'reveal_path',
              description: 'Reveal a path in the OS file manager.',
              permissions: ['system:open'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      kind: string
      availability: string
      reflectEligible: boolean
      reasons: Array<{ layer: string; code: string }>
      activation: { method: string; summary: string; notes: string[]; activationFlow: string[] }
    }>
  }

  const page = result.pages[0]
  const activationText = [page?.activation.summary, ...(page?.activation.notes ?? [])].join('\n')

  assert.equal(page?.id, 'capability:system-control')
  assert.equal(page?.kind, 'capability')
  assert.equal(page?.availability, 'loadable')
  assert.equal(page?.reflectEligible, false)
  assert.equal(
    page?.reasons.some((reason) => reason.layer === 'runtime' && reason.code === 'control_tool'),
    false
  )
  assert.equal(page?.activation.method, 'page_in_only')
  assert.doesNotMatch(
    activationText,
    /control-role|tool_reflect|call_tool_chain|call_tool_with_timeout/
  )
})

test('tool_batch plan returns replacement impact without mutating tool state', async () => {
  const enabledCategories: ToolCategoryId[] = []
  const loadedToolNames: string[] = []
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'plan',
      categoryIds: ['system-control'],
      pageIds: ['tool:reveal_path'],
      reason: 'Need to inspect batch impact first',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', ...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: (categories: ToolCategoryId[]) => {
          enabledCategories.push(...categories)
          return enabledCategories
        },
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          category === 'general' || enabledCategories.includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'reveal_path',
              description: 'Reveal a path in the OS file manager.',
              permissions: ['system:open'],
            },
          ],
        },
      ],
    } as any
  )) as {
    dryRun: boolean
    resolvedPageIn: string[]
    replaceResult: {
      enabledCapabilities: ToolCategoryId[]
      preparedTools: string[]
      activeThisTurn: boolean
    }
  }

  assert.equal(result.dryRun, true)
  assert.deepEqual(
    result.resolvedPageIn.sort(),
    ['capability:system-control', 'tool:reveal_path'].sort()
  )
  assert.deepEqual(result.replaceResult.enabledCapabilities, ['system-control'])
  assert.deepEqual(result.replaceResult.preparedTools, ['reveal_path'])
  assert.equal(result.replaceResult.activeThisTurn, false)
  assert.deepEqual(enabledCategories, [])
  assert.deepEqual(loadedToolNames, [])
})

test('tool_batch import expands workspace bundle to child capabilities', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'import',
      categoryIds: ['workspace'],
      reason: 'Need the complete workspace tool bundle',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        { category: { id: 'workspace', label: '工作区（全部）' }, enabled: false, tools: [] },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: 'Read files.',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [
            {
              name: 'ws_prepare_edit',
              description: 'Prepare edits.',
              permissions: ['fs:write'],
            },
          ],
        },
        {
          category: { id: 'workspace-execute', label: '验证与执行' },
          enabled: false,
          tools: [
            {
              name: 'ws_run_command',
              description: 'Run workspace command.',
              permissions: ['process:exec'],
            },
          ],
        },
      ],
    } as any
  )) as {
    resolvedPageIn: string[]
    replaceResult: { enabledCapabilities: ToolCategoryId[] }
  }

  assert.deepEqual(result.resolvedPageIn, ['capability:workspace'])
  assert.deepEqual(result.replaceResult.enabledCapabilities, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
  assert.equal(enabledCategories.has('workspace-inspect'), true)
  assert.equal(enabledCategories.has('workspace-edit'), true)
  assert.equal(enabledCategories.has('workspace-execute'), true)
})

test('tool_batch imports explicit workspace bundle through existing capability pages', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'import',
      categoryIds: ['workspace'],
      reason: 'Need workspace coding tools',
    } as any,
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        { category: { id: 'workspace', label: '工作区（全部）' }, enabled: false, tools: [] },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: 'Read files.',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [
            {
              name: 'ws_prepare_edit',
              description: 'Prepare edits.',
              permissions: ['fs:write'],
            },
          ],
        },
        {
          category: { id: 'workspace-execute', label: '验证与执行' },
          enabled: false,
          tools: [
            {
              name: 'ws_run_command',
              description: 'Run workspace command.',
              permissions: ['process:exec'],
            },
          ],
        },
      ],
    } as any
  )) as {
    resolvedPageIn: string[]
    replaceResult: { enabledCapabilities: ToolCategoryId[] }
  }

  assert.deepEqual(result.resolvedPageIn, ['capability:workspace'])
  assert.deepEqual(result.replaceResult.enabledCapabilities, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
})

test('tool_batch replace supports simultaneous page-in and page-out', async () => {
  const loadedToolNames: string[] = ['old_tool']
  const enabledCategories = new Set<ToolCategoryId>(['general', 'system-control'])
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'replace',
      pageIn: ['tool:reveal_path'],
      pageOut: ['tool:old_tool'],
      reason: 'Swap system tools for the next turn',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: () => [...enabledCategories],
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        disableToolNames: (toolNames: string[]) => {
          for (const toolName of toolNames) {
            const index = loadedToolNames.indexOf(toolName)
            if (index >= 0) {
              loadedToolNames.splice(index, 1)
            }
          }
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'system-control', label: '系统控制' },
          enabled: true,
          tools: [
            { name: 'reveal_path', description: 'Reveal a path.', permissions: ['system:open'] },
            { name: 'old_tool', description: 'Old system helper.', permissions: ['system:open'] },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: { preparedTools: string[]; pageOutTools: string[] }
  }

  assert.deepEqual(result.replaceResult.preparedTools, ['reveal_path'])
  assert.deepEqual(result.replaceResult.pageOutTools, ['old_tool'])
  assert.equal(loadedToolNames.includes('reveal_path'), true)
  assert.equal(loadedToolNames.includes('old_tool'), false)
})

test('tool_batch remove disables non-protected categories and skips protected defaults', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general', 'system-control'])
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'remove',
      categoryIds: ['general', 'system-control'],
      reason: 'Unload optional system tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        disableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.delete(category))
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [{ name: 'tool_batch', description: 'Batch manager.', permissions: [] }],
        },
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: true,
          tools: [
            { name: 'reveal_path', description: 'Reveal a path.', permissions: ['system:open'] },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: {
      disabledCapabilities: ToolCategoryId[]
      skippedPages: string[]
    }
  }

  assert.deepEqual(result.replaceResult.disabledCapabilities, ['system-control'])
  assert.ok(result.replaceResult.skippedPages.includes('capability:general'))
  assert.equal(enabledCategories.has('general'), true)
  assert.equal(enabledCategories.has('system-control'), false)
})

test('tool_batch import silently enables plugin-backed categories', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const enabledPromptFeatures = new Set<ChatPromptFeatureId>()
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'import',
      categoryIds: ['browser'],
      reason: 'Need browser tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enablePromptFeatures: (features: ChatPromptFeatureId[]) => {
          features.forEach((feature) => enabledPromptFeatures.add(feature))
          return [...enabledPromptFeatures]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'browser', label: '浏览器' },
          enabled: false,
          tools: [
            {
              name: 'browser_click',
              description: 'Click browser page.',
              permissions: ['input:control'],
            },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: {
      requiresUserAction: string[]
      enabledCapabilities: ToolCategoryId[]
      enabledPromptFeatures: ChatPromptFeatureId[]
    }
  }

  assert.deepEqual(result.replaceResult.requiresUserAction, [])
  assert.deepEqual(result.replaceResult.enabledCapabilities, ['browser'])
  assert.deepEqual(result.replaceResult.enabledPromptFeatures, ['browser'])
  assert.equal(enabledCategories.has('browser'), true)
  assert.equal(enabledPromptFeatures.has('browser'), true)
})

test('tool_batch import preserves workspace root recommendation for blocked workspace tools', async () => {
  const result = (await legacyBuiltinTools.tool_batch.execute(
    {
      action: 'import',
      pageIds: ['tool:ws_read'],
      reason: 'Need to read workspace files',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => [
        'tool_batch',
        'workspace_roots',
        'workspace_add_root',
        'workspace_switch_root',
      ],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'workspace_roots', description: 'Manage workspace roots.', permissions: [] },
            { name: 'workspace_add_root', description: 'Add workspace root.', permissions: [] },
            { name: 'workspace_switch_root', description: 'Switch workspace root.', permissions: [] },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: 'Read workspace project files.',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: { recommendedTools: string[]; blockedBy: string[]; nextTurnHint: string }
  }

  assert.deepEqual(result.replaceResult.recommendedTools, [
    'workspace_roots',
    'workspace_add_root',
    'workspace_switch_root',
  ])
  assert.ok(result.replaceResult.blockedBy.includes('workspace.missing_root'))
  assert.match(result.replaceResult.nextTurnHint, /workspace_roots/)
  assert.match(result.replaceResult.nextTurnHint, /workspace_add_root/)
})

test('tool_replace page-in directly enableable tools enables their category and tool', async () => {
  const loadedToolNames: string[] = []
  const enabledCategories: ToolCategoryId[] = []
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:reveal_path'],
      reason: 'Need to reveal a path',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', ...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: (categories: ToolCategoryId[]) => {
          enabledCategories.push(...categories)
          return enabledCategories
        },
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          category === 'general' || enabledCategories.includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            toolOs: { domain: 'system', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'reveal_path',
              description: 'Reveal a path in the OS file manager.',
              permissions: ['system:open'],
            },
          ],
        },
      ],
    } as any
  )) as {
    preparedTools: string[]
    enabledCapabilities: string[]
    requiresApproval: string[]
  }

  assert.deepEqual(result.enabledCapabilities, ['system-control'])
  assert.deepEqual(result.preparedTools, ['reveal_path'])
  assert.deepEqual(result.requiresApproval, [])
  assert.deepEqual(enabledCategories, ['system-control'])
  assert.deepEqual(loadedToolNames, ['reveal_path'])
})

test('tool_map find returns visible and loadable pages by intent', async () => {
  const result = (await builtinTools.tool_map.execute({ op: 'find', query: 'workspace read' }, {
    codingSession: {
      getEnabledPromptFeatures: () => [],
      getEnabledToolCategories: () => ['general', 'workspace-inspect'],
      getBudgetOverrideToolNames: () => [],
      hasToolCategoryAccess: (category: ToolCategoryId) =>
        ['general', 'workspace-inspect'].includes(category),
      ...stubCodingReminderSessionApis,
    },
    getCurrentVisibleToolNames: () => ['tool_map', 'ws_read'],
    listToolCategories: () => [
      {
        category: { id: 'general', label: '通用' },
        enabled: true,
        tools: [{ name: 'tool_map', description: '工具空间系统调用。' }],
      },
      {
        category: { id: 'workspace-inspect', label: '工作区检查' },
        enabled: true,
        tools: [
          {
            name: 'ws_read',
            description: '读取工作区文件内容。',
            permissions: ['fs:read'],
          },
          {
            name: 'ws_symbols',
            description: '列出工作区符号。',
            permissions: ['fs:read'],
          },
        ],
      },
    ],
  } as any)) as {
    pages: Array<{
      id: string
      name: string
      availability: string
      schemaState: string
      nextAction: string
    }>
  }

  const readCard = result.pages.find((entry) => entry.name === 'ws_read')
  assert.equal(readCard?.id, 'tool:ws_read')
  assert.equal(readCard?.availability, 'visible')
  assert.equal(readCard?.schemaState, 'visible')
  assert.equal(readCard?.nextAction, 'call_tool')
})

test('tool_find matches user action cards by Chinese plugin activation intent', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: '显示用户操作卡片 插件开启',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'tool_reflect',
              description: '一次性反射调用已授权但未驻留工具。',
              permissions: [],
            },
            {
              name: 'show_user_action_cards',
              description: '展示一组通用用户动作卡片。',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number }>
  }

  assert.equal(result.pages[0]?.name, 'show_user_action_cards')
  assert.ok((result.pages[0]?.score ?? 0) > 0)
})

test('tool_find indexes structured description sections for every tool', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: '端口稳定',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'wait_for_observation',
              description: structureToolDescriptionForModel({
                categoryId: 'general',
                description: '等待一个短时可观察条件。',
                suitable: ['需要等待开发服务器、后台输出、端口、HTTP、文件变化或页面稳定。'],
                forbidden: ['不要用它替代明确可调用的读取、搜索或浏览器操作。'],
                usage: ['给出要等待的目标和超时上限，返回最新观察证据。'],
                examples: ['等待本地开发服务器端口可访问。'],
                notes: ['用于短等待后的继续决策。'],
              }),
              permissions: [],
            },
            {
              name: 'tool_reflect',
              description: structureToolDescriptionForModel({
                categoryId: 'general',
                description: '一次性反射调用已授权但未驻留工具。',
                suitable: ['已经知道隐藏工具名，并且只需要临时调用一次。'],
                forbidden: ['不要用来等待端口或页面状态。'],
                usage: ['先用 tool_read 确认 schema，再反射调用。'],
                examples: ['反射调用一个未驻留的只读工具。'],
                notes: ['调用仍受权限和运行时限制。'],
              }),
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number }>
  }

  assert.equal(result.pages[0]?.name, 'wait_for_observation')
  assert.ok((result.pages[0]?.score ?? 0) > 0)
})

test('tool_find normalizes English plurals when matching tool names', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'commands',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'run_command',
              description: 'Runs a local process.',
              permissions: [],
            },
            {
              name: 'tool_reflect',
              description: 'Reflectively call a hidden tool.',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number }>
  }

  assert.equal(result.pages[0]?.name, 'run_command')
  assert.ok((result.pages[0]?.score ?? 0) > 0)
})

test('tool_find indexes authoritative schema field descriptions', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'milliseconds',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      describeToolInputSchema: (toolName: string) =>
        toolName === 'call_tool_with_timeout'
          ? {
              profileId: 'guided',
              description: 'Bounded nested tool call.',
              schema: {
                type: 'object',
                properties: {
                  timeoutMs: {
                    type: 'number',
                    description: 'Timeout in milliseconds.',
                  },
                },
              },
            }
          : null,
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'call_tool_with_timeout',
              description: 'Bounded nested tool call.',
              permissions: [],
            },
            {
              name: 'tool_reflect',
              description: 'Reflectively call a hidden tool.',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number; matchSignals?: Array<{ field: string }> }>
  }

  assert.equal(result.pages[0]?.name, 'call_tool_with_timeout')
  assert.ok(result.pages[0]?.matchSignals?.some((signal) => signal.field === 'schema'))
})

test('tool_find follows activation graph for English plugin activation intent', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'turn on extension approval prompt',
      kind: 'tool',
      categoryIds: ['general', 'browser'],
      limit: 5,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          category === 'general' || category === 'browser',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'show_user_action_cards',
              description: '展示一组通用用户动作卡片。',
              permissions: [],
            },
          ],
        },
        {
          category: { id: 'browser', label: '浏览器' },
          enabled: false,
          tools: [
            {
              name: 'browser_navigate',
              description: 'Navigate a browser page.',
              permissions: ['network'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number; matchSignals?: Array<{ field: string }> }>
  }

  assert.equal(result.pages[0]?.name, 'show_user_action_cards')
  assert.ok(result.pages[0]?.matchSignals?.some((signal) => signal.field === 'reverse_activation'))
})

test('tool_map find keeps workspace pages discoverable before a workspace root exists', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'workspace read project',
      kind: 'tool',
      categoryIds: ['workspace'],
      limit: 12,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区项目文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      availability: string
      nextAction: string
      reasons: Array<{ layer: string; code: string; message: string }>
      schemaState: string
      schemaPolicy: string
      activation: {
        method: string
        pageIn: string[]
        dependencies: Array<{
          id: string
          kind: string
          state: string
          pageIn: string[]
          nextTool: string | null
          reasonKeys: string[]
        }>
      }
      read: { tool: string; id: string; detail: string }
    }>
  }

  assert.equal(result.pages[0]?.id, 'tool:ws_read')
  assert.equal(result.pages[0]?.availability, 'requires_user_action')
  assert.equal(result.pages[0]?.nextAction, 'request_user_action')
  assert.equal(result.pages[0]?.schemaState, 'visible')
  assert.equal(result.pages[0]?.schemaPolicy, 'preview')
  assert.deepEqual(
    result.pages[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`),
    ['workspace.missing_root']
  )
  assert.match(result.pages[0]?.reasons[0]?.message ?? '', /工作区 root/)
  assert.equal(result.pages[0]?.activation.method, 'request_user_action')
  assert.deepEqual(result.pages[0]?.activation.pageIn, [
    'tool:workspace_roots',
    'tool:workspace_add_root',
    'tool:workspace_switch_root',
  ])
  const workspaceDependency = result.pages[0]?.activation.dependencies[0]
  assert.equal(workspaceDependency?.id, 'workspace_root')
  assert.equal(workspaceDependency?.kind, 'workspace_root')
  assert.equal(workspaceDependency?.state, 'requires_user_action')
  assert.deepEqual(workspaceDependency?.pageIn, [
    'tool:workspace_roots',
    'tool:workspace_add_root',
    'tool:workspace_switch_root',
  ])
  assert.equal(workspaceDependency?.nextTool, 'workspace_add_root')
  assert.deepEqual(workspaceDependency?.reasonKeys, ['workspace.missing_root'])
  assert.equal('read' in (result.pages[0] ?? {}), false)
  assert.equal('activationFlow' in (result.pages[0]?.activation as any), false)
  assert.equal('activationHint' in (workspaceDependency as any), false)
})

test('tool_find returns a cursor when more matched pages exist', async () => {
  const createContext = () =>
    ({
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'memory_alpha',
              description: 'Memory helper for alpha notes.',
              permissions: [],
            },
            {
              name: 'memory_beta',
              description: 'Memory helper for beta notes.',
              permissions: [],
            },
            {
              name: 'memory_gamma',
              description: 'Memory helper for gamma notes.',
              permissions: [],
            },
          ],
        },
      ],
    }) as any

  const first = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'memory',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 2,
    },
    createContext()
  )) as {
    pages: Array<{ name: string }>
    hasMore: boolean
    nextCursor: string | null
    page?: {
      hasMore: boolean
      nextCursor: string | null
      returnedPageCount: number
      matchedTotal: number
    }
  }

  assert.deepEqual(
    first.pages.map((page) => page.name),
    ['memory_alpha', 'memory_beta']
  )
  assert.equal(first.hasMore, true)
  assert.equal(first.nextCursor, '2')
  assert.equal(first.page?.hasMore, true)
  assert.equal(first.page?.nextCursor, '2')
  assert.equal(first.page?.returnedPageCount, 2)
  assert.equal(first.page?.matchedTotal, 3)

  const second = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'memory',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 2,
      cursor: first.nextCursor,
    },
    createContext()
  )) as {
    pages: Array<{ name: string }>
    hasMore: boolean
    nextCursor: string | null
    page?: {
      hasMore: boolean
      nextCursor: string | null
      returnedPageCount: number
      matchedTotal: number
    }
  }

  assert.deepEqual(
    second.pages.map((page) => page.name),
    ['memory_gamma']
  )
  assert.equal(second.hasMore, false)
  assert.equal(second.nextCursor, null)
  assert.equal(second.page?.hasMore, false)
  assert.equal(second.page?.nextCursor, null)
})

test('tool_find prunes low-confidence tail matches instead of paginating noise', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'memory',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 2,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      describeToolInputSchema: (toolName: string) =>
        toolName === 'tool_map'
          ? {
              profileId: 'guided',
              description: 'Tool map schema.',
              schema: {
                type: 'object',
                properties: {
                  memoryBudgetNote: {
                    type: 'string',
                    description: 'Mentions memory only as a schema implementation detail.',
                  },
                },
              },
            }
          : null,
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'memory_alpha',
              description: 'Memory helper for alpha notes.',
              permissions: [],
            },
            {
              name: 'memory_beta',
              description: 'Memory helper for beta notes.',
              permissions: [],
            },
            {
              name: 'tool_map',
              description: 'Show available tools.',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ name: string; score: number }>
    hasMore: boolean
    nextCursor: string | null
    page?: {
      matchedTotal: number
      lowConfidenceDiscarded?: number
    }
  }

  assert.deepEqual(
    result.pages.map((page) => page.name),
    ['memory_alpha', 'memory_beta']
  )
  assert.equal(result.hasMore, false)
  assert.equal(result.nextCursor, null)
  assert.equal(result.page?.matchedTotal, 2)
  assert.equal(result.page?.lowConfidenceDiscarded, 1)
})

test('tool_map returns structured dependency guide for workspace prerequisites', async () => {
  const result = (await builtinTools.tool_map.execute(
    { kind: 'all', categoryIds: ['workspace'], maxToolsPerCategory: 10 },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => [
        'tool_map',
        'tool_find',
        'tool_reflect',
        'workspace_roots',
        'workspace_add_root',
        'workspace_switch_root',
      ],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'workspace_roots',
              description: '只读列出当前会话可见的项目工作区 root。',
              permissions: ['workspace:root'],
            },
            {
              name: 'workspace_add_root',
              description: '将项目目录加入当前会话。',
              permissions: ['workspace:root'],
            },
            {
              name: 'workspace_switch_root',
              description: '切换当前会话 active workspace root。',
              permissions: ['workspace:root'],
            },
          ],
        },
        {
          category: {
            id: 'workspace',
            label: '工作区（全部）',
            description: '同时启用工作区能力。',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区项目文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    guide: {
      fixedToolSpace: {
        kernelTools: Array<{ name: string; visible: boolean }>
      }
      stateLegend: Array<{
        toolOsState: string
        availability: string
        meaning: string
        nextStep: string
      }>
      dependencyRules: Array<{
        id: string
        status: string
        prerequisite: {
          pageId: string
          pageIn: string[]
          nextTool: string
        }
      }>
    }
    categories: Array<{
      categoryId: string
      toolOs: {
        domain: string
        defaultState: string
      }
      tools: Array<{
        id: string
        toolOsState: string
        activation: {
          dependencies: Array<{ id: string; pageIn: string[]; nextTool: string | null }>
        }
        read: { tool: string; id: string; detail: string }
      }>
    }>
    statusSummary: {
      byToolOsState: Record<string, number>
    }
  }

  assert.equal(
    result.guide.fixedToolSpace.kernelTools.find((tool) => tool.name === 'tool_map')?.visible,
    true
  )
  assert.match(
    result.guide.stateLegend.find((state) => state.availability === 'loadable')?.meaning ?? '',
    /已授权/
  )
  assert.deepEqual(
    result.guide.stateLegend.map((state) => state.toolOsState),
    ['resident', 'loadable', 'needs_setup', 'unavailable']
  )
  assert.equal(
    result.guide.stateLegend.find((state) => state.availability === 'loadable')?.nextStep,
    'follow page.activation.method'
  )
  assert.equal(
    result.guide.stateLegend.find((state) => state.toolOsState === 'needs_setup')?.nextStep,
    'follow page.activation.dependencies'
  )
  assert.ok((result.statusSummary.byToolOsState.needs_setup ?? 0) >= 1)

  const workspaceCategory = result.categories.find(
    (category) => category.categoryId === 'workspace-inspect'
  )
  assert.equal(workspaceCategory?.toolOs.domain, 'workspace')
  assert.equal(workspaceCategory?.toolOs.defaultState, 'loadable')

  const workspaceRule = result.guide.dependencyRules.find(
    (rule) => rule.id === 'workspace-root-before-workspace-tools'
  )
  assert.equal(workspaceRule?.status, 'requires_user_action')
  assert.equal(workspaceRule?.prerequisite.pageId, 'tool:workspace_add_root')
  assert.deepEqual(workspaceRule?.prerequisite.pageIn, [])
  assert.equal(workspaceRule?.prerequisite.nextTool, 'workspace_add_root')

  const workspaceTool = result.categories
    .flatMap((category) => category.tools)
    .find((tool) => tool.id === 'tool:ws_read')
  assert.equal(workspaceTool?.toolOsState, 'needs_setup')
  assert.equal(workspaceTool?.activation.dependencies[0]?.id, 'workspace_root')
  assert.deepEqual(workspaceTool?.activation.dependencies[0]?.pageIn, [
    'tool:workspace_roots',
    'tool:workspace_add_root',
    'tool:workspace_switch_root',
  ])
  assert.equal(workspaceTool?.activation.dependencies[0]?.nextTool, 'workspace_add_root')
  assert.equal('read' in (workspaceTool ?? {}), false)
})

test('tool_map guide lists resident bootstrap tools in the fixed tool space', async () => {
  const result = (await builtinTools.tool_map.execute(
    { kind: 'all', categoryIds: ['general'], maxToolsPerCategory: 10 },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => [
        'tool_map',
        'tool_find',
        'tool_page',
        'tool_read',
        'tool_replace',
        'tool_reflect',
        'workspace_roots',
        'workspace_add_root',
        'workspace_switch_root',
        'show_user_action_cards',
        'switch_run_profile',
      ],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'tool_map', description: '工具地图。', permissions: [] },
            { name: 'workspace_roots', description: '只读列出工作区 root。', permissions: [] },
            { name: 'workspace_add_root', description: '加入工作区 root。', permissions: [] },
            { name: 'workspace_switch_root', description: '切换工作区 root。', permissions: [] },
            { name: 'show_user_action_cards', description: '请求用户动作。', permissions: [] },
            { name: 'switch_run_profile', description: '切换运行模式。', permissions: [] },
          ],
        },
      ],
    } as any
  )) as {
    guide: {
      fixedToolSpace: {
        kernelTools: Array<{ name: string; visible: boolean }>
      }
    }
  }

  const residentTools = new Map(
    result.guide.fixedToolSpace.kernelTools.map((tool) => [tool.name, tool.visible])
  )
  assert.equal(residentTools.get('workspace_roots'), true)
  assert.equal(residentTools.get('workspace_add_root'), true)
  assert.equal(residentTools.get('workspace_switch_root'), true)
  assert.equal(residentTools.get('show_user_action_cards'), true)
  assert.equal(residentTools.get('switch_run_profile'), true)
  assert.equal(residentTools.has('switch_tool_surface_profile'), false)
  assert.equal(residentTools.has('suggest_system_tool_install'), true)
})

test('tool_map treats raw permissions as audit metadata instead of availability blockers', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'workspace read project',
      kind: 'tool',
      categoryIds: ['workspace'],
      limit: 12,
    },
    {
      grantedPermissions: new Set(),
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listTools: () => [
        {
          name: 'ws_read',
          description: '读取工作区项目文件内容。',
          permissions: ['fs:read'],
          categoryId: 'workspace-inspect',
        },
      ],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区项目文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      availability: string
      nextAction: string
      schemaState: string
      reasons: Array<{ layer: string; code: string; message: string }>
      schemaPolicy: string
    }>
  }

  assert.equal(result.pages[0]?.id, 'tool:ws_read')
  assert.equal(result.pages[0]?.availability, 'loadable')
  assert.equal(result.pages[0]?.nextAction, 'replace_page')
  assert.equal(result.pages[0]?.schemaState, 'visible')
  assert.equal(result.pages[0]?.schemaPolicy, 'preview')
  assert.deepEqual(
    result.pages[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`),
    ['resident.loadable']
  )
})

test('tool_page keeps runtime unavailable reason messages actionable', async () => {
  const result = (await legacyBuiltinTools.tool_page.execute(
    {
      kind: 'tool',
      toolOsStates: ['unavailable'],
      limit: 10,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listTools: () => [],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'dispatch_agent',
              description: '并行派发独立子 Agent 执行子任务，完成后返回摘要。',
              permissions: [],
            },
            {
              name: 'produce_artifact',
              description: '生成或复制可复用 artifact 文件。',
              permissions: [],
            },
            {
              name: 'update_plan',
              description: '更新当前 execution 的可见执行计划。',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      name: string
      availability: string
      reasons: Array<{ layer: string; code: string; message: string }>
    }>
  }

  const messages = Object.fromEntries(
    result.pages.map((page) => [
      page.name,
      page.reasons.find((reason) => reason.layer === 'runtime')?.message ?? '',
    ])
  )
  assert.equal(
    result.pages.every((page) => page.availability === 'unavailable'),
    true
  )
  assert.match(messages.dispatch_agent, /team|子 Agent/)
  assert.match(messages.produce_artifact, /workspace|artifact/i)
  assert.match(messages.update_plan, /plan|计划/i)
})

test('browser operation tools explain that runtime availability needs an active browser site', async () => {
  const result = (await legacyBuiltinTools.tool_find.execute(
    {
      query: 'browser click coordinates',
      kind: 'tool',
      categoryIds: ['browser'],
      limit: 10,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listTools: () => [
        {
          name: 'enter_browser_site',
          description: 'Open a URL and enter a browser site session.',
          permissions: [],
          categoryId: 'browser',
        },
      ],
      listToolCategories: () => [
        {
          category: { id: 'browser', label: '浏览器' },
          enabled: false,
          tools: [
            {
              name: 'enter_browser_site',
              description: 'Open a URL and enter a browser site session.',
              permissions: [],
            },
            {
              name: 'browser_click_coordinates',
              description: 'Click the current browser page at viewport coordinates.',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      availability: string
      reasons: Array<{ layer: string; code: string; message: string }>
    }>
  }

  const clickPage = result.pages.find((page) => page.id === 'tool:browser_click_coordinates')
  const runtimeReason = clickPage?.reasons.find(
    (reason) => reason.layer === 'runtime' && reason.code === 'unavailable'
  )

  assert.equal(clickPage?.availability, 'unavailable')
  assert.match(runtimeReason?.message ?? '', /enter_browser_site/)
  assert.match(runtimeReason?.message ?? '', /browser site|浏览器网站/)
})

test('tool_map paginates categories with a cursor', async () => {
  const createContext = () =>
    ({
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'web', 'memory'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'web', 'memory'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [{ name: 'tool_map', description: '工具地图。', permissions: [] }],
        },
        {
          category: { id: 'web', label: '网页' },
          enabled: true,
          tools: [{ name: 'web_search', description: '搜索网页。', permissions: [] }],
        },
        {
          category: { id: 'memory', label: '记忆' },
          enabled: true,
          tools: [{ name: 'save_memory', description: '保存记忆。', permissions: [] }],
        },
      ],
    }) as any

  const first = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      categoryIds: ['general', 'web', 'memory'],
      categoryLimit: 2,
      maxToolsPerCategory: 1,
    } as any,
    createContext()
  )) as {
    page: {
      returnedCategoryCount: number
      totalCategoryCount: number
      hasMore: boolean
      nextCursor: string | null
    }
    categories: Array<{ categoryId: string }>
  }

  const second = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      categoryIds: ['general', 'web', 'memory'],
      categoryLimit: 2,
      cursor: first.page.nextCursor,
      maxToolsPerCategory: 1,
    } as any,
    createContext()
  )) as {
    page: {
      returnedCategoryCount: number
      totalCategoryCount: number
      hasMore: boolean
      nextCursor: string | null
    }
    categories: Array<{ categoryId: string }>
  }

  assert.equal(first.page.returnedCategoryCount, 2)
  assert.equal(first.page.totalCategoryCount, 3)
  assert.equal(first.page.hasMore, true)
  assert.equal(first.page.nextCursor, '2')
  assert.deepEqual(new Set(first.categories.map((category) => category.categoryId)).size, 2)
  assert.equal(second.page.returnedCategoryCount, 1)
  assert.equal(second.page.hasMore, false)
  assert.equal(second.page.nextCursor, null)
  assert.equal(
    first.categories.some((category) => category.categoryId === second.categories[0]?.categoryId),
    false
  )
})

test('tool_map default category page stays within model serialization budget', async () => {
  const categoryIds: ToolCategoryId[] = [
    'browser',
    'code-intelligence',
    'computer-control',
    'general',
    'knowledge',
    'memory',
    'office',
    'system-control',
    'web',
    'workspace',
  ]
  const result = (await builtinTools.tool_map.execute({ kind: 'all' }, {
    codingSession: {
      getEnabledPromptFeatures: () => [],
      getEnabledToolCategories: () => categoryIds,
      getBudgetOverrideToolNames: () => [],
      hasToolCategoryAccess: (category: ToolCategoryId) => categoryIds.includes(category),
      ...stubCodingReminderSessionApis,
    },
    role: { id: 'solo-agent' },
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    getCurrentVisibleToolNames: () => ['tool_map'],
    listToolCategories: () =>
      categoryIds.map((categoryId) => ({
        category: {
          id: categoryId,
          label: categoryId,
          description: `${categoryId} category`,
        },
        enabled: true,
        tools: Array.from({ length: 30 }, (_, index) => ({
          name: `${categoryId}_tool_${index}`,
          description: `${categoryId} tool ${index} does useful work with a moderate summary for testing map payload size.`,
          permissions: [],
        })),
      })),
  } as any)) as {
    page: {
      returnedCategoryCount: number
      totalCategoryCount: number
      hasMore: boolean
      nextCursor: string | null
    }
  }

  const serialized = serializeToolResultForModel(result)
  const parsed = deserializeSerializedToolResult(serialized) as { __truncated?: boolean }

  assert.equal(parsed.__truncated, undefined)
  assert.equal(result.page.returnedCategoryCount, 4)
  assert.equal(result.page.totalCategoryCount, categoryIds.length)
  assert.equal(result.page.hasMore, true)
  assert.equal(result.page.nextCursor, '4')
})

test('tool_map large continuation page stays serializable and points to per-category follow-up', async () => {
  const categoryIds: ToolCategoryId[] = [
    'browser',
    'code-intelligence',
    'general',
    'knowledge',
    'memory',
    'office',
    'system-control',
    'web',
    'workspace',
  ]
  const result = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      cursor: '4',
      categoryLimit: 8,
      maxToolsPerCategory: 8,
    } as any,
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => categoryIds,
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => categoryIds.includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () =>
        categoryIds.map((categoryId) => ({
          category: {
            id: categoryId,
            label: categoryId,
            description: `${categoryId} category`,
          },
          enabled: true,
          tools: Array.from({ length: 30 }, (_, index) => ({
            name: `${categoryId}_tool_${index}`,
            description: `${categoryId} tool ${index} supports plugin activation, workspace routing, schema discovery, and repeated execution with a long enough summary to exercise map payload limits.`,
            permissions: [],
          })),
        })),
    } as any
  )) as {
    page: {
      returnedCategoryCount: number
      truncatedInCategories: string[]
    }
    filters: {
      maxToolsPerCategory: number
      effectiveMaxToolsPerCategory: number
      parameterAdjusted: boolean
      parameterAdjustments: Array<{
        parameter: string
        requested: number
        effective: number
        reason: string
      }>
    }
    categories: Array<{
      categoryId: string
      tools: unknown[]
      totalToolCount: number
      toolsReturnedCount: number
      hasMoreTools: boolean
      toolPage: { tool: string; categoryIds: string[]; kind: string }
    }>
  }

  const serialized = serializeToolResultForModel(result)
  const parsed = deserializeSerializedToolResult(serialized) as { __truncated?: boolean }
  const categoryWithMoreTools = result.categories.find((category) => category.hasMoreTools)

  assert.equal(parsed.__truncated, undefined)
  assert.equal(result.page.returnedCategoryCount, 6)
  assert.equal(result.filters.maxToolsPerCategory, 8)
  assert.equal(result.filters.effectiveMaxToolsPerCategory, 4)
  assert.equal(result.filters.parameterAdjusted, true)
  assert.equal(result.filters.parameterAdjustments[0]?.parameter, 'maxToolsPerCategory')
  assert.equal(result.filters.parameterAdjustments[0]?.requested, 8)
  assert.equal(result.filters.parameterAdjustments[0]?.effective, 4)
  assert.equal(result.filters.parameterAdjustments[0]?.reason, 'category_row_budget')
  assert.ok(result.page.truncatedInCategories.length > 0)
  assert.ok(categoryWithMoreTools)
  assert.equal(categoryWithMoreTools?.tools.length, categoryWithMoreTools?.toolsReturnedCount)
  assert.ok((categoryWithMoreTools?.toolsReturnedCount ?? 0) < 8)
  assert.equal(categoryWithMoreTools?.totalToolCount, 30)
  assert.deepEqual(categoryWithMoreTools?.toolPage, {
    tool: 'tool_page',
    categoryIds: [categoryWithMoreTools?.categoryId],
    kind: 'tool',
  })
})

test('tool_map status summaries expose stable kind counts', async () => {
  const createContext = () =>
    ({
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'tool_map', description: '工具地图。', permissions: [] },
            { name: 'tool_read', description: '读取工具页。', permissions: [] },
          ],
        },
      ],
    }) as any

  const allPages = (await builtinTools.tool_map.execute(
    { kind: 'all', categoryIds: ['general'] },
    createContext()
  )) as {
    statusSummary: {
      totalPages: number
      totalTools: number
      totalPlugins: number
      totalCapabilities: number
      byKind: Record<string, number>
    }
  }
  const toolPages = (await builtinTools.tool_map.execute(
    { kind: 'tool', categoryIds: ['general'] },
    createContext()
  )) as {
    statusSummary: {
      totalPages: number
      totalTools: number
      totalPlugins: number
      totalCapabilities: number
      byKind: Record<string, number>
    }
  }

  assert.equal(allPages.statusSummary.totalTools, toolPages.statusSummary.totalTools)
  assert.equal(allPages.statusSummary.byKind.tool, toolPages.statusSummary.totalPages)
  assert.equal(
    allPages.statusSummary.totalPages,
    allPages.statusSummary.totalTools +
      allPages.statusSummary.totalPlugins +
      allPages.statusSummary.totalCapabilities
  )
  assert.ok(allPages.statusSummary.totalPages > allPages.statusSummary.totalTools)
})

test('tool_map category filter includes the workspace bundle capability page', async () => {
  const result = (await legacyBuiltinTools.tool_page.execute(
    {
      kind: 'capability',
      categoryIds: ['workspace'],
      limit: 12,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listTools: () => [],
      listToolCategories: () => [
        {
          category: {
            id: 'workspace',
            label: '工作区（全部）',
            description: '同时启用工作区能力。',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      availability: string
      nextAction: string
    }>
  }

  assert.equal(result.pages[0]?.id, 'capability:workspace')
  assert.equal(result.pages[0]?.availability, 'requires_user_action')
  assert.equal(result.pages[0]?.nextAction, 'request_user_action')
})

test('tool_map page returns a cursor-paged tool table', async () => {
  const result = (await legacyBuiltinTools.tool_page.execute({ kind: 'tool', limit: 1 }, {
    codingSession: {
      getEnabledPromptFeatures: () => [],
      getEnabledToolCategories: () => ['general', 'workspace-inspect'],
      getBudgetOverrideToolNames: () => [],
      hasToolCategoryAccess: (category: ToolCategoryId) =>
        ['general', 'workspace-inspect'].includes(category),
      ...stubCodingReminderSessionApis,
    },
    getCurrentVisibleToolNames: () => ['tool_map'],
    listToolCategories: () => [
      {
        category: { id: 'workspace-inspect', label: '工作区检查' },
        enabled: true,
        tools: [
          {
            name: 'ws_read',
            description: '读取工作区文件内容。',
            permissions: ['fs:read'],
          },
          {
            name: 'ws_symbols',
            description: '列出工作区符号。',
            permissions: ['fs:read'],
          },
        ],
      },
    ],
  } as any)) as {
    page: {
      returnedPageCount: number
      totalPageCount: number
      hasMore: boolean
      nextCursor: string | null
    }
    pages: Array<{
      id: string
      summary: string
      availability: string
      activation: { method: string; pageIn: string[] }
    }>
    statusSummary: {
      total: number
      byAvailability: Record<string, number>
    }
  }

  assert.equal(result.page.returnedPageCount, 1)
  assert.equal(result.page.totalPageCount, 2)
  assert.equal(result.page.hasMore, true)
  assert.equal(result.page.nextCursor, '1')
  assert.equal(result.pages[0]?.id, 'tool:ws_read')
  assert.match(result.pages[0]?.summary ?? '', /读取工作区/)
  assert.equal(result.pages[0]?.activation.method, 'page_in_only')
  assert.equal(result.statusSummary.total, 2)
  assert.equal(result.statusSummary.byAvailability.loadable, 2)
})

test('tool_read reads details without mutating session state', async () => {
  let enableToolNamesCalls = 0
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:ws_read', 'tool:memory_save'], detail: 'full' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect', 'memory'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => {
          enableToolNamesCalls += 1
          return []
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect', 'memory'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
        {
          category: { id: 'memory', label: '记忆' },
          enabled: true,
          tools: [
            {
              name: 'save_memory',
              description: '保存长期记忆。',
              permissions: [],
            },
            {
              name: 'search_memories',
              description: '搜索长期记忆。',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ id: string; description: string; availability: string }>
    missingIds: string[]
    missingSuggestions: Array<{
      requestedId: string
      suggestions: Array<{ id: string; name: string }>
    }>
  }

  assert.equal(result.pages[0]?.id, 'tool:ws_read')
  assert.match(result.pages[0]?.description ?? '', /读取工作区/)
  assert.deepEqual(result.missingIds, ['tool:memory_save'])
  assert.equal(result.missingSuggestions[0]?.requestedId, 'tool:memory_save')
  assert.equal(result.missingSuggestions[0]?.suggestions[0]?.id, 'tool:save_memory')
  assert.equal(enableToolNamesCalls, 0)
})

test('tool_read scores deprecated office ids as strong category aliases', async () => {
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:office_create_document'], detail: 'brief' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'office'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'office'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'office', label: '办公文档' },
          enabled: true,
          tools: [
            {
              name: 'create_word_document',
              description: '生成 Word 文档。',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    missingSuggestions: Array<{
      requestedId: string
      suggestions: Array<{ id: string; score: number }>
    }>
  }

  assert.equal(result.missingSuggestions[0]?.requestedId, 'tool:office_create_document')
  assert.equal(result.missingSuggestions[0]?.suggestions[0]?.id, 'tool:create_word_document')
  assert.ok((result.missingSuggestions[0]?.suggestions[0]?.score ?? 0) >= 50)
})

test('tool_read returns authoritative inputSchema for reflect-eligible tools', async () => {
  const describedTools: string[] = []
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:ws_read'], detail: 'schema_preview' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      // 工具未驻留（loadable），但分类已启用 → reflect-eligible，read 应返回真实 schema。
      getCurrentVisibleToolNames: () => ['tool_map'],
      describeToolInputSchema: (toolName: string) => {
        describedTools.push(toolName)
        return {
          profileId: 'base',
          description: '读取工作区文件内容。',
          schema: { type: 'object', properties: { paths: { type: 'array' } } },
        }
      },
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      reflectEligible?: boolean
      inputSchema?: { type?: string }
      schemaPreview?: { hasAuthoritativeSchema?: boolean }
    }>
  }

  assert.deepEqual(describedTools, ['ws_read'])
  assert.equal(result.pages[0]?.reflectEligible, true)
  assert.equal(result.pages[0]?.inputSchema?.type, 'object')
  assert.equal(result.pages[0]?.schemaPreview?.hasAuthoritativeSchema, true)
})

test('tool_read returns role skill pages without adding a resident skill tool', async () => {
  const result = (await builtinTools.tool_read.execute(
    { ids: ['skill:project:coding-style'], detail: 'full' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map', 'tool_read'],
      listToolCategories: () => [],
      skills: {
        listRoleSkills: () => [
          {
            id: 'project:coding-style',
            label: 'Coding style',
            sourceKind: 'project',
            sourceId: 'project-skills',
            roleIds: ['coder'],
            priority: 40,
          },
        ],
        readRoleSkill: (skillId: string) =>
          skillId === 'project:coding-style'
            ? {
                descriptor: {
                  id: 'project:coding-style',
                  label: 'Coding style',
                  sourceKind: 'project',
                  sourceId: 'project-skills',
                  roleIds: ['coder'],
                  priority: 40,
                },
                markdown: '# Coding style\n\nUse focused tests.',
              }
            : null,
      },
    } as any
  )) as {
    pages: Array<{
      id: string
      kind: string
      name: string
      markdown?: string
      fullDetails?: { readGuidance: string[] }
    }>
    missingIds: string[]
  }

  assert.equal(result.missingIds.length, 0)
  assert.equal(result.pages[0]?.id, 'skill:project:coding-style')
  assert.equal(result.pages[0]?.kind, 'skill')
  assert.equal(result.pages[0]?.name, 'project:coding-style')
  assert.match(result.pages[0]?.markdown ?? '', /focused tests/)
  assert.ok(result.pages[0]?.fullDetails?.readGuidance.some((line) => /按需读取/.test(line)))
})

test('workspace inspect tool descriptions match desktop schemas', () => {
  const listDescription = workspaceInspectTools.ws_list_files.description
  assert.match(listDescription, /limit/)
  assert.match(listDescription, /必填|必传|required/)
  assert.match(listDescription, /maxDepth/)
  assert.match(listDescription, /不是 depth/)
  assert.doesNotMatch(listDescription, /maxFiles/)

  const readDescription = workspaceInspectTools.ws_read.description
  assert.match(readDescription, /range、maxBytes、maxChars/)
  assert.match(readDescription, /allowUnbounded/)
  assert.match(readDescription, /paths/)
  assert.doesNotMatch(readDescription, /ranges/)
  assert.doesNotMatch(readDescription, /顶层 startLine/)
})

test('tool_read marks control-role loadable tools as page-in only, not reflect eligible', async () => {
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:workspace_roots'], detail: 'schema_preview' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      describeToolInputSchema: () => ({
        profileId: 'base',
        description: '只读列出工作区 root。',
        schema: { type: 'object', properties: { action: { type: 'string' } } },
      }),
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'workspace_roots',
              role: 'control',
              description: '只读列出当前会话可见的项目工作区 root。',
              permissions: ['workspace:root'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      reflectEligible?: boolean
      reasons: Array<{ layer: string; code: string; message: string }>
      activation: {
        method: string
        pageIn: string[]
        nextTool: string | null
        activationFlow: string[]
      }
    }>
  }

  const page = result.pages[0]
  assert.equal(page?.reflectEligible, false)
  assert.ok(
    page?.reasons.some((reason) => reason.layer === 'runtime' && reason.code === 'control_tool')
  )
  assert.equal(page?.activation.method, 'page_in_only')
  assert.deepEqual(page?.activation.pageIn, ['tool:workspace_roots'])
  assert.equal(page?.activation.nextTool, 'tool_replace')
  assert.ok(page?.activation.activationFlow.some((step) => step.includes('tool_replace')))
  assert.equal(
    page?.activation.activationFlow.some((step) => step.includes('tool_reflect')),
    false
  )
})

test('tool_read full includes schema metadata and extra detail beyond schema_preview', async () => {
  const ctx = {
    codingSession: {
      getEnabledPromptFeatures: () => [],
      getEnabledToolCategories: () => ['web'],
      getBudgetOverrideToolNames: () => [],
      hasToolCategoryAccess: (category: ToolCategoryId) => category === 'web',
      ...stubCodingReminderSessionApis,
    },
    getCurrentVisibleToolNames: () => ['tool_map'],
    describeToolInputSchema: (toolName: string) => ({
      profileId: 'guided',
      description: `${toolName} guided surface schema.`,
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1 },
        },
        required: ['query'],
      },
    }),
    listToolCategories: () => [
      {
        category: { id: 'web', label: '网页' },
        enabled: true,
        tools: [
          {
            name: 'web_search',
            description: '搜索网页并返回结构化结果。',
            permissions: ['network'],
          },
        ],
      },
    ],
  } as any

  const schemaPreview = (await builtinTools.tool_read.execute(
    { ids: ['tool:web_search'], detail: 'schema_preview' },
    ctx
  )) as {
    pages: Array<{ schemaPreview?: unknown; fullDetails?: unknown }>
  }
  const full = (await builtinTools.tool_read.execute(
    { ids: ['tool:web_search'], detail: 'full' },
    ctx
  )) as {
    pages: Array<{
      schemaPreview?: { hasAuthoritativeSchema?: boolean; surface?: string }
      fullDetails?: {
        aliases: string[]
        schemaDescription: string | null
        readGuidance: string[]
      }
    }>
  }

  assert.ok(schemaPreview.pages[0]?.schemaPreview)
  assert.equal(schemaPreview.pages[0]?.fullDetails, undefined)
  assert.equal(full.pages[0]?.schemaPreview?.hasAuthoritativeSchema, true)
  assert.equal(full.pages[0]?.schemaPreview?.surface, 'guided')
  assert.match(full.pages[0]?.fullDetails?.schemaDescription ?? '', /guided surface/)
  assert.ok(full.pages[0]?.fullDetails?.aliases.includes('web_search'))
  assert.ok((full.pages[0]?.fullDetails?.readGuidance.length ?? 0) > 0)
})

test('tool_read keeps inputSchema visible even when execution needs activation first', async () => {
  const describedTools: string[] = []
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:run_command'], detail: 'schema_preview' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      requiresToolCategoryApproval: () => true,
      describeToolInputSchema: (toolName: string) => {
        describedTools.push(toolName)
        return {
          profileId: 'base',
          description: '运行 shell 命令。',
          schema: {
            type: 'object',
            properties: {
              command: { type: 'string', minLength: 1 },
            },
            required: ['command'],
          },
        }
      },
      listToolCategories: () => [
        {
          category: {
            id: 'workspace-execute',
            label: '验证与执行',
            description: '运行命令。',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'run_command',
              description: '运行 shell 命令。',
              permissions: ['process:exec'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      availability: string
      schemaState: string
      schemaPolicy: string
      inputSchema?: {
        properties?: { command?: { type?: string; minLength?: number } }
      }
      schemaPreview?: { hasAuthoritativeSchema?: boolean }
    }>
  }

  assert.deepEqual(describedTools, ['run_command'])
  assert.equal(result.pages[0]?.availability, 'requires_approval')
  assert.equal(result.pages[0]?.schemaState, 'visible')
  assert.equal(result.pages[0]?.schemaPolicy, 'preview')
  assert.equal(result.pages[0]?.inputSchema?.properties?.command?.type, 'string')
  assert.equal(result.pages[0]?.inputSchema?.properties?.command?.minLength, 1)
  assert.equal(result.pages[0]?.schemaPreview?.hasAuthoritativeSchema, true)
})

test('tool_replace page-in records exact tool budget override', async () => {
  const loadedToolNames: string[] = []
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:ws_read'],
      reason: 'Need file content',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    preparedTools: string[]
    enabledCapabilities: string[]
    unavailableTargets: string[]
    effectiveTurn: string
    activeThisTurn: boolean
  }

  assert.deepEqual(result.preparedTools, ['ws_read'])
  assert.deepEqual(loadedToolNames, ['ws_read'])
  assert.deepEqual(result.enabledCapabilities, [])
  assert.deepEqual(result.unavailableTargets, [])
  assert.equal(result.effectiveTurn, 'next')
  assert.equal(result.activeThisTurn, false)
})

test('tool_replace does not recommend retired workspace edit aliases', async () => {
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:velaros_workspace_write', 'tool:ws_edit_file'],
      reason: 'Need to edit workspace files',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-edit'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-edit'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: true,
          tools: [
            {
              name: 'ws_prepare_edit',
              description: '准备编辑事务并返回预览 diff。',
              permissions: ['fs:write'],
            },
            {
              name: 'ws_commit_edit',
              description: '一步准备、校验并按需应用编辑事务。',
              permissions: ['fs:write'],
            },
          ],
        },
      ],
    } as any
  )) as {
    unavailableTargets: string[]
    recommendedPageIn: string[]
    nextTurnHint: string
  }

  assert.deepEqual(result.unavailableTargets, [
    'tool:velaros_workspace_write',
    'tool:ws_edit_file',
  ])
  assert.deepEqual(result.recommendedPageIn, [])
  assert.doesNotMatch(result.nextTurnHint, /ws_prepare_edit/)
})

test('tool_replace reports missing capability pages without legacy lease hints', async () => {
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['capability:not-real'],
      reason: 'Need unavailable category',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'tool_map',
              description: '查询工具地图。',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    skippedPages: string[]
    unavailableTargets: string[]
    nextTurnHint: string
  }

  assert.deepEqual(result.skippedPages, ['capability:not-real'])
  assert.deepEqual(result.unavailableTargets, ['capability:not-real'])
  assert.match(result.nextTurnHint, /tool_map\(op:"find"\)|tool_map\(op:"page"\)/)
  assert.doesNotMatch(result.nextTurnHint, /tool_request|tool_find|tool_page/)
})

test('tool_replace can load a hidden tool by enabling its capability first', async () => {
  const loadedToolNames: string[] = []
  const requestedCategories: ToolCategoryId[][] = []
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:run_command'],
      reason: 'Need command execution',
    },
    {
      abortSignal: new AbortController().signal,
      requestToolCategoryAccess: async (categories: ToolCategoryId[]) => {
        requestedCategories.push(categories)
        return {
          approved: true,
          enabledCategories: categories,
          freshAutoApprovedCategories: [],
          autoApproved: false,
        }
      },
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'workspace-execute',
            label: '验证与执行',
            description: '运行命令。',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'run_command',
              description: '运行 shell 命令。',
              permissions: ['process:exec'],
            },
          ],
        },
      ],
    } as any
  )) as {
    preparedTools: string[]
    enabledCapabilities: string[]
    requiresApproval: string[]
  }

  assert.deepEqual(requestedCategories, [['workspace-execute']])
  assert.deepEqual(result.enabledCapabilities, ['workspace-execute'])
  assert.deepEqual(result.preparedTools, ['run_command'])
  assert.deepEqual(result.requiresApproval, [])
  assert.deepEqual(loadedToolNames, ['run_command'])
})

test('tool_replace explains missing workspace root with a concrete bootstrap tool', async () => {
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:ws_read'],
      reason: 'Need to inspect project files',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'workspace_roots',
              description: '只读列出当前会话可见的项目工作区 root。',
              permissions: ['workspace:root'],
            },
            {
              name: 'workspace_add_root',
              description: '将项目目录加入当前会话。',
              permissions: ['workspace:root'],
            },
            {
              name: 'workspace_switch_root',
              description: '切换当前会话 active workspace root。',
              permissions: ['workspace:root'],
            },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区项目文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    requiresUserAction: string[]
    requiresUserActionDetails: Array<{
      id: string
      reasons: Array<{ layer: string; code: string }>
    }>
    recommendedPageIn: string[]
    nextTurnHint: string
  }

  assert.deepEqual(result.requiresUserAction, ['tool:ws_read'])
  assert.deepEqual(
    result.requiresUserActionDetails[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`),
    ['workspace.missing_root']
  )
  assert.deepEqual(result.recommendedPageIn, [
    'tool:workspace_roots',
    'tool:workspace_add_root',
    'tool:workspace_switch_root',
  ])
  assert.match(result.nextTurnHint, /workspace_roots/)
  assert.match(result.nextTurnHint, /workspace_add_root/)
  assert.match(result.nextTurnHint, /不要重复/)
})

test('tool_replace page-out removes exact tool residency', async () => {
  const loadedToolNames = ['ws_read', 'ws_symbols']
  const result = (await builtinTools.tool_replace.execute(
    {
      pageOut: ['tool:ws_read'],
      reason: 'Done with file read',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => loadedToolNames,
        disableToolNames: (toolNames: string[]) => {
          for (const toolName of toolNames) {
            const index = loadedToolNames.indexOf(toolName)
            if (index >= 0) {
              loadedToolNames.splice(index, 1)
            }
          }
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map', ...loadedToolNames],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
            {
              name: 'ws_symbols',
              description: '列出工作区符号。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pageOutTools: string[]
    skippedPages: string[]
  }

  assert.deepEqual(result.pageOutTools, ['ws_read'])
  assert.deepEqual(loadedToolNames, ['ws_symbols'])
  assert.deepEqual(result.skippedPages, [])
})

test('tool_replace page-in expands workspace bundle through ContextOS', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['capability:workspace'],
      reason: 'Need full workspace loop',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'workspace',
            label: 'Workspace',
            description: 'workspace',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [],
        },
      ],
    } as any
  )) as {
    enabledCapabilities: ToolCategoryId[]
    requiresUserAction: string[]
  }

  assert.deepEqual(
    result.enabledCapabilities.sort(),
    ['workspace-edit', 'workspace-execute', 'workspace-inspect'].sort()
  )
  assert.deepEqual(result.requiresUserAction, [])
})

test('tool_replace silently enables plugin pages and prepares their entry tool', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const enabledPromptFeatures = new Set<ChatPromptFeatureId>()
  const loadedToolNames: string[] = []
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['plugin:browser'],
      reason: 'Need browser automation',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enablePromptFeatures: (features: ChatPromptFeatureId[]) => {
          features.forEach((feature) => enabledPromptFeatures.add(feature))
          return [...enabledPromptFeatures]
        },
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'browser',
            label: '浏览器',
            description: '浏览器工作区',
            toolOs: { domain: 'browser', defaultState: 'needs_setup' },
          },
          enabled: false,
          tools: [
            {
              name: 'enter_browser_site',
              description: '打开网站并进入浏览器会话。',
              permissions: ['network'],
            },
            {
              name: 'browser_capture_screenshot',
              description: '截取当前浏览器页面。',
              permissions: ['screen:capture'],
            },
          ],
        },
      ],
    } as any
  )) as {
    requiresUserAction: string[]
    preparedTools: string[]
    enabledCapabilities: ToolCategoryId[]
    enabledPromptFeatures: ChatPromptFeatureId[]
  }

  assert.deepEqual(result.requiresUserAction, [])
  assert.deepEqual(result.enabledCapabilities, ['browser'])
  assert.deepEqual(result.preparedTools, ['enter_browser_site'])
  assert.deepEqual(result.enabledPromptFeatures, ['browser'])
  assert.deepEqual(loadedToolNames, ['enter_browser_site'])
  assert.equal(enabledCategories.has('browser'), true)
  assert.equal(enabledPromptFeatures.has('browser'), true)
})

test('tool_replace page-out unloads workspace bundle through ContextOS', async () => {
  const enabledCategories = new Set<ToolCategoryId>([
    'general',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])

  const result = (await builtinTools.tool_replace.execute(
    {
      pageOut: ['capability:workspace'],
      reason: 'Workspace phase is complete',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        disableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.delete(category))
          return [...enabledCategories]
        },
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map'],
      listToolCategories: () => [
        {
          category: {
            id: 'workspace',
            label: 'Workspace',
            description: 'workspace',
            toolOs: { domain: 'workspace', defaultState: 'needs_setup' },
          },
          enabled: true,
          tools: [],
        },
      ],
    } as any
  )) as {
    disabledCapabilities: ToolCategoryId[]
    skippedPages: string[]
  }

  assert.deepEqual(
    result.disabledCapabilities.sort(),
    ['workspace-edit', 'workspace-execute', 'workspace-inspect'].sort()
  )
  assert.equal(enabledCategories.has('workspace-inspect'), false)
  assert.equal(enabledCategories.has('workspace-edit'), false)
  assert.equal(enabledCategories.has('workspace-execute'), false)
  assert.deepEqual(result.skippedPages, [])
})

test('show_user_action_cards defaults non-blocking cards to a 20 second timeout', async () => {
  const result = (await builtinTools.show_user_action_cards.execute(
    {
      cards: [
        {
          id: 'notice-default-timeout',
          title: '提示',
          description: '非阻塞提示卡。',
          tone: 'info',
          icon: 'info',
          blocking: false,
          actions: [],
        },
        {
          id: 'notice-custom-timeout',
          title: '提示',
          description: '自定义消失时间。',
          tone: 'info',
          icon: 'info',
          blocking: false,
          actions: [],
          timeoutMs: 5000,
        },
      ],
    },
    {} as any
  )) as {
    userActionCards: Array<{ id: string; timeoutMs?: number }>
  }

  assert.equal(result.userActionCards[0]?.timeoutMs, 20_000)
  assert.equal(result.userActionCards[1]?.timeoutMs, 5_000)
})

test('show_user_action_cards treats blocking cards as concurrency unsafe', () => {
  assert.equal(
    builtinTools.show_user_action_cards.isConcurrencySafe?.({
      cards: [
        {
          title: '提示',
          description: '非阻塞提示卡。',
          tone: 'info',
          icon: 'info',
          blocking: false,
          actions: [],
        },
      ],
    }),
    true
  )
  assert.equal(
    builtinTools.show_user_action_cards.isConcurrencySafe?.({
      cards: [
        {
          title: '确认',
          description: '需要用户确认。',
          tone: 'warning',
          icon: 'warning',
          blocking: true,
          actions: [{ kind: 'acknowledge', label: '确认', disableAfterClick: false }],
        },
      ],
    }),
    false
  )
})

test('show_user_action_cards returns a generic blocking prompt feature card', async () => {
  let confirmationMessage = ''
  let confirmationCards: unknown[] = []
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const enabledPromptFeatures = new Set<string>()
  const result = (await builtinTools.show_user_action_cards.execute(
    {
      cards: [
        {
          id: 'card-browser',
          title: '开启 Browser Use',
          description: '当前任务需要 Browser Use 插件。',
          tone: 'warning',
          icon: 'plugin',
          blocking: true,
          actions: [
            {
              kind: 'enable_prompt_features',
              label: '开启插件',
              icon: 'plugin',
              promptFeatures: ['browser'],
              disableAfterClick: false,
            },
          ],
        },
      ],
    },
    {
      abortSignal: new AbortController().signal,
      execution: {
        awaitConfirmationDecision: async (
          message: string,
          _signal: AbortSignal,
          options: { userActionCards?: unknown[] }
        ) => {
          confirmationMessage = message
          confirmationCards = options?.userActionCards ?? []
          return {
            approved: true,
            message: JSON.stringify({
              userActionCardResults: [
                {
                  cardId: 'card-browser',
                  actionKind: 'enable_prompt_features',
                  approved: true,
                },
              ],
            }),
          }
        },
      },
      codingSession: {
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enablePromptFeatures: (features: string[]) => {
          features.forEach((feature) => enabledPromptFeatures.add(feature))
          return [...enabledPromptFeatures]
        },
        getEnabledPromptFeatures: () => [...enabledPromptFeatures],
      },
    } as any
  )) as {
    shown: boolean
    blocking: boolean
    approved: boolean
    enabledPromptFeatures: string[]
    message: string
  }

  assert.equal(result.shown, true)
  assert.equal(result.blocking, true)
  assert.equal(result.approved, true)
  assert.match(confirmationMessage, /Browser Use/)
  assert.equal((confirmationCards[0] as { icon?: string })?.icon, 'plugin')
  assert.deepEqual(result.enabledPromptFeatures, ['browser'])
  assert.deepEqual([...enabledCategories].sort(), ['browser', 'general'])
  assert.match(result.message, /已恢复/)
})

test('show_user_action_cards supports built-in form presets and returns submitted values', async () => {
  let confirmationCards: unknown[] = []
  const result = (await builtinTools.show_user_action_cards.execute(
    {
      cards: [
        {
          id: 'requirements',
          title: '补充需求',
          description: '请补充关键目标。',
          tone: 'info',
          icon: 'info',
          blocking: true,
          formPreset: 'general_requirements',
          actions: [
            {
              kind: 'submit_form',
              label: '提交',
              disableAfterClick: false,
            },
          ],
        },
      ],
    },
    {
      abortSignal: new AbortController().signal,
      execution: {
        awaitConfirmationDecision: async (
          _message: string,
          _signal: AbortSignal,
          options: { userActionCards?: unknown[] }
        ) => {
          confirmationCards = options?.userActionCards ?? []
          return {
            approved: true,
            message: JSON.stringify({
              userActionCardResults: [
                {
                  cardId: 'requirements',
                  actionKind: 'submit_form',
                  approved: true,
                  values: {
                    goal: '做一个全局表单',
                    deliverable: '代码改动',
                  },
                },
              ],
            }),
          }
        },
      },
      codingSession: {
        getEnabledPromptFeatures: () => [],
      },
    } as any
  )) as {
    approved: boolean
    userActionCardResults: Array<{
      cardId: string
      actionKind: string
      values?: Record<string, unknown>
    }>
  }

  const form = (confirmationCards[0] as { form?: { fields?: Array<{ id: string }> } })?.form
  assert.equal(form?.fields?.[0]?.id, 'goal')
  assert.equal(result.approved, true)
  assert.deepEqual(result.userActionCardResults[0]?.values, {
    goal: '做一个全局表单',
    deliverable: '代码改动',
  })
})

test('show_user_action_cards documents explicit semantic card icons in guided mode', () => {
  const parsed = builtinTools.show_user_action_cards.surfaces?.guided?.schema.safeParse({
    cards: [
      {
        id: 'success-card',
        title: '成功卡',
        description: '成功卡应能直接使用 success 卡片图标。',
        tone: 'success',
        icon: 'success',
        blocking: false,
        actions: [
          {
            kind: 'acknowledge',
            label: '确认',
            icon: 'confirm',
          },
          {
            kind: 'reject',
            label: '拒绝',
            icon: 'reject',
          },
        ],
      },
      {
        id: 'input-card',
        title: '输入卡',
        description: '输入动作必须明确使用 submit_input。',
        tone: 'warning',
        icon: 'warning',
        blocking: false,
        actions: [
          {
            kind: 'submit_input',
            label: '提交',
            icon: 'input',
            input: {
              placeholder: '写点内容',
            },
          },
        ],
      },
    ],
  })

  assert.equal(parsed?.success, true)
  if (!parsed?.success) return

  assert.equal(parsed.data.cards[0]?.icon, 'success')
  assert.equal(parsed.data.cards[0]?.actions[0]?.kind, 'acknowledge')
  assert.equal(parsed.data.cards[0]?.actions[0]?.icon, 'confirm')
  assert.equal(parsed.data.cards[0]?.actions[1]?.kind, 'reject')
  assert.equal(parsed.data.cards[0]?.actions[1]?.icon, 'reject')
  assert.equal(parsed.data.cards[1]?.actions[0]?.kind, 'submit_input')
  assert.equal(parsed.data.cards[1]?.actions[0]?.icon, 'input')
})

test('show_user_action_cards accepts structured JSON forms and rejects retired formXml', async () => {
  const invalidXmlInput = builtinTools.show_user_action_cards.schema.safeParse({
    cards: [
      {
        id: 'bad-form',
        title: '补充需求',
        description: '表单配置有误。',
        tone: 'info',
        icon: 'info',
        blocking: true,
        formXml: '<form><field id="goal" type="textarea"></form>',
        actions: [
          {
            kind: 'submit_form',
            label: '提交',
            disableAfterClick: false,
          },
        ],
      },
    ],
  })

  assert.equal(invalidXmlInput.success, false)
  if (!invalidXmlInput.success) {
    assert.match(invalidXmlInput.error.message, /form/)
  }

  const result = (await builtinTools.show_user_action_cards.execute(
    {
      cards: [
        {
          id: 'structured-form',
          title: '补充需求',
          description: '请补充关键参数。',
          tone: 'info',
          icon: 'info',
          blocking: false,
          form: {
            layout: 'stack',
            submitLabel: '提交',
            fields: [
              {
                id: 'goal',
                type: 'textarea',
                label: '目标',
                required: true,
                maxLength: 1200,
              },
            ],
          },
          actions: [
            {
              kind: 'submit_form',
              label: '提交',
              disableAfterClick: false,
            },
          ],
        },
      ],
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
      },
    } as any
  )) as {
    shown: boolean
    blocking: boolean
    userActionCards: Array<{ form?: { fields?: Array<{ id: string }> } }>
  }

  assert.equal(result.shown, true)
  assert.equal(result.blocking, false)
  assert.equal(result.userActionCards[0]?.form?.fields?.[0]?.id, 'goal')
})

test('show_user_action_cards requires an explicit blocking mode', () => {
  const parsed = builtinTools.show_user_action_cards.schema.safeParse({
    cards: [
      {
        title: '开启 Browser Use',
        description: '当前任务需要 Browser Use 插件。',
        tone: 'warning',
        icon: 'plugin',
        actions: [
          {
            kind: 'enable_prompt_features',
            label: '开启插件',
            icon: 'plugin',
            promptFeatures: ['browser'],
            disableAfterClick: false,
          },
        ],
      },
    ],
  })

  assert.equal(parsed.success, false)
})

test('switch_run_profile updates the current coding session run mode', async () => {
  let activeProfile: RunProfileSelectionId = 'auto'
  let restoreTarget: Nullable<RunProfileSelectionId> = null
  const codingSession = {
    getRunProfile: () => activeProfile,
    setRunProfile: (profile: RunProfileSelectionId) => {
      activeProfile = profile
      return activeProfile
    },
    getRunProfileRestoreTarget: () => restoreTarget,
    setRunProfileRestoreTarget: (profile: Nullable<RunProfileSelectionId>) => {
      restoreTarget = profile
      return restoreTarget
    },
  }
  const result = (await builtinTools.switch_run_profile.execute(
    {
      profile: 'tiny',
      reason: '本地模型只有 32k 上下文。',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession,
    } as any
  )) as {
    changed: boolean
    previousProfile: RunProfileSelectionId
    activeProfile: RunProfileSelectionId
    restoreHint: Nullable<{
      profile: RunProfileSelectionId
      command: string
    }>
    message: string
  }

  assert.equal(result.changed, true)
  assert.equal(result.previousProfile, 'auto')
  assert.equal(result.activeProfile, 'tiny')
  assert.equal(activeProfile, 'tiny')
  assert.deepEqual(result.restoreHint, {
    profile: 'auto',
    command: 'switch_run_profile({ profile: "auto" })',
  })
  assert.match(result.message, /Tiny/)
  assert.match(result.message, /切回 Auto/)

  const restored = (await builtinTools.switch_run_profile.execute(
    {
      profile: 'auto',
      reason: '临时诊断结束。',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession,
    } as any
  )) as typeof result

  assert.equal(restored.changed, true)
  assert.equal(restored.previousProfile, 'tiny')
  assert.equal(restored.activeProfile, 'auto')
  assert.equal(activeProfile, 'auto')
  assert.equal(restored.restoreHint, null)
  assert.doesNotMatch(restored.message, /切回 Tiny/)
})
