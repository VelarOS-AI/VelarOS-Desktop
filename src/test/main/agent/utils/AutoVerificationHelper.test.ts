/**
 * @test-meta
 * title: 自动验证辅助逻辑
 * summary: 主进程 · 智能体：验证自动验证辅助逻辑的核心行为与回归场景。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  runAutomaticVerification,
  shouldAutoRunVerification,
  shouldBlockOnVerificationState,
  shouldRequestVerificationReminder,
} from '@velaros/agent-runtime'
import type {
  AutoVerificationMode,
  StreamToolCallPayload,
  StreamToolResultPayload,
  ThinkingDepth,
  ToolCategoryId,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'

import type { CodingSessionSnapshot, ToolContext } from '../../../../main/tools/ToolTypes'

function createSnapshot(overrides: Partial<CodingSessionSnapshot> = {}): CodingSessionSnapshot {
  return {
    modifiedPaths: ['src/main.ts'],
    hasWorkspaceEdits: true,
    hasWorkspaceInspection: true,
    needsChangeInspection: false,
    needsVerificationCommand: true,
    reminderIssuedForCurrentEdits: false,
    verificationReminderIssuedForCurrentEdits: false,
    latestVerificationStatus: null,
    activeVerificationFailure: null,
    ...overrides,
  }
}

function createToolContext(args: {
  snapshot: CodingSessionSnapshot
  hasExecuteAccess?: boolean
  thinkingDepth?: ThinkingDepth
  runVerificationPlan?: () => Promise<WorkspaceVerificationRunResult>
  onRecordVerificationPlanResult?: (result: WorkspaceVerificationRunResult) => void
}): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'session-1',
    locale: 'zh-CN',
    grantedPermissions: new Set(),
    planningMode: false,
    selectedSkillIds: [],
    skills: {
      listRoleSkills: () => [],
      readRoleSkill: () => null,
    },
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    codingSession: {
      getSnapshot: () => args.snapshot,
      buildReminderInput: (options?: { autoVerificationMode?: AutoVerificationMode }) => ({
        toolContext: null as any,
        snapshot: args.snapshot,
        editVersion: 1,
        autoVerificationMode: options?.autoVerificationMode,
        thinkingDepth: args.thinkingDepth,
        capabilityToolNames: () => [],
      }),
      getReminderScheduler: () => ({
        consume: () => null,
      }),
      finalizeReminderConsumeResult: () => undefined,
      hasToolCategoryAccess: (category: ToolCategoryId) =>
        category === 'workspace-execute' ? (args.hasExecuteAccess ?? true) : true,
      recordVerificationPlanResult: (result: WorkspaceVerificationRunResult) => {
        args.snapshot.needsVerificationCommand = false
        args.snapshot.latestVerificationStatus = result.overallStatus
        args.snapshot.activeVerificationFailure = null
        args.onRecordVerificationPlanResult?.(result)
      },
      recordVerificationReminderIssued: () => {
        args.snapshot.verificationReminderIssuedForCurrentEdits = true
      },
      recordVerificationFailure: (
        command: string,
        status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>,
        issues: string[]
      ) => {
        args.snapshot.needsVerificationCommand = false
        args.snapshot.latestVerificationStatus = status
        args.snapshot.activeVerificationFailure = { command, status, issues }
      },
    } as any,
    memory: {} as any,
    knowledge: {} as any,
    workspace: {
      runVerificationPlan: args.runVerificationPlan ?? (async () => createPassedVerificationRun()),
    } as any,
    browser: {} as any,
    system: {
      getOverview: () => ({
        providers: [],
        workspaceRoots: [],
        activeWorkspaceRoot: null,
      }),
      summarizeCurrentDevEnvironment: async () => {
        throw new Error('dev environment summary unavailable in this unit test')
      },
    } as any,
    computer: {} as any,
    governance: {} as any,
    activeContext: {} as any,
    conversation: {} as any,
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    execution: null,
    listTools: () => [],
    listToolCategories: () => [],
    getEnabledToolCategories: () => [],
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    query: async () => '',
  }
}

function createPassedVerificationRun(): WorkspaceVerificationRunResult {
  return {
    plan: {
      goal: 'quick',
      notes: [],
      suggestions: [],
    },
    overallStatus: 'passed',
    steps: [],
    stoppedEarly: false,
  }
}

test('auto verification predicates keep remind mode as a follow-up gate', () => {
  const snapshot = createSnapshot()

  assert.equal(shouldRequestVerificationReminder('remind', snapshot), true)
  assert.equal(shouldAutoRunVerification('remind', snapshot), false)
  assert.equal(shouldAutoRunVerification('quick', snapshot), true)
  assert.equal(shouldBlockOnVerificationState('off', snapshot), false)
})

test('auto verification predicates ignore non-code artifact changes', () => {
  const snapshot = createSnapshot({
    modifiedPaths: ['我的第一份文档.docx'],
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['previous code failure'],
    },
  })

  assert.equal(shouldRequestVerificationReminder('remind', snapshot), false)
  assert.equal(shouldAutoRunVerification('quick', snapshot), false)
  assert.equal(shouldBlockOnVerificationState('standard', snapshot), false)
})

test('runAutomaticVerification does not request code verification for non-code artifacts', async () => {
  const snapshot = createSnapshot({
    modifiedPaths: ['我的第一份文档.docx'],
  })
  let verificationRan = false
  const result = await runAutomaticVerification({
    mode: 'quick',
    toolContext: createToolContext({
      snapshot,
      runVerificationPlan: async () => {
        verificationRan = true
        return createPassedVerificationRun()
      },
    }),
  })

  assert.equal(verificationRan, false)
  assert.equal(result.followupMessage, null)
  assert.equal(result.result, null)
})

test('runAutomaticVerification returns a follow-up reminder in remind mode', async () => {
  const snapshot = createSnapshot()
  let verificationRan = false
  const result = await runAutomaticVerification({
    mode: 'remind',
    toolContext: createToolContext({
      snapshot,
      runVerificationPlan: async () => {
        verificationRan = true
        return createPassedVerificationRun()
      },
    }),
  })

  assert.equal(verificationRan, false)
  assert.equal(result.result, null)
  assert.match(result.followupMessage ?? '', /收尾检查/)
  assert.match(result.followupMessage ?? '', /src\/main\.ts/)
})

test('runAutomaticVerification suppresses remind-mode follow-up at low run strategy', async () => {
  const snapshot = createSnapshot()
  let verificationRan = false
  const result = await runAutomaticVerification({
    mode: 'remind',
    toolContext: createToolContext({
      snapshot,
      thinkingDepth: 'fast',
      runVerificationPlan: async () => {
        verificationRan = true
        return createPassedVerificationRun()
      },
    }),
  })

  assert.equal(verificationRan, false)
  assert.equal(result.result, null)
  assert.equal(result.followupMessage, null)
  assert.equal(snapshot.verificationReminderIssuedForCurrentEdits, false)
})

test('runAutomaticVerification only emits the remind-mode follow-up once per edit version', async () => {
  const snapshot = createSnapshot()
  const toolContext = createToolContext({ snapshot })

  const first = await runAutomaticVerification({
    mode: 'remind',
    toolContext,
  })
  const second = await runAutomaticVerification({
    mode: 'remind',
    toolContext,
  })

  assert.match(first.followupMessage ?? '', /收尾检查/)
  assert.equal(snapshot.verificationReminderIssuedForCurrentEdits, true)
  assert.equal(second.followupMessage, null)
  assert.equal(second.result, null)
})

test('runAutomaticVerification only emits the missing-permission follow-up once per edit version', async () => {
  const snapshot = createSnapshot()
  const toolContext = createToolContext({ snapshot, hasExecuteAccess: false })

  const first = await runAutomaticVerification({
    mode: 'quick',
    toolContext,
  })
  const second = await runAutomaticVerification({
    mode: 'quick',
    toolContext,
  })

  assert.match(first.followupMessage ?? '', /自动验证未能运行/)
  assert.equal(snapshot.verificationReminderIssuedForCurrentEdits, true)
  assert.equal(second.followupMessage, null)
  assert.equal(second.result, null)
})

test('runAutomaticVerification executes verification when mode and tool access allow it', async () => {
  const snapshot = createSnapshot()
  const toolEvents: string[] = []
  let recordedStatus: Nullable<WorkspaceVerificationStatus> = null
  const result = await runAutomaticVerification({
    mode: 'quick',
    toolContext: createToolContext({
      snapshot,
      onRecordVerificationPlanResult: (verificationRun) => {
        recordedStatus = verificationRun.overallStatus
      },
    }),
    events: {
      emitToolStart: (payload: StreamToolCallPayload) => {
        toolEvents.push(`start:${payload.toolName}`)
      },
      emitToolDone: (payload: StreamToolResultPayload) => {
        toolEvents.push(`done:${payload.toolCallId}`)
      },
    } as any,
  })

  assert.equal(result.followupMessage, null)
  assert.equal(result.result?.overallStatus, 'passed')
  assert.equal(recordedStatus, 'passed')
  assert.equal(snapshot.needsVerificationCommand, false)
  assert.deepEqual(
    toolEvents.map((event) => event.split(':')[0]),
    ['start', 'done']
  )
})

test('runAutomaticVerification blocks completion while a verification failure is active', async () => {
  const snapshot = createSnapshot({
    needsVerificationCommand: false,
    latestVerificationStatus: 'failed',
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['expected true to be false'],
    },
  })
  let verificationRan = false
  const result = await runAutomaticVerification({
    mode: 'standard',
    toolContext: createToolContext({
      snapshot,
      runVerificationPlan: async () => {
        verificationRan = true
        return createPassedVerificationRun()
      },
    }),
  })

  assert.equal(verificationRan, false)
  assert.equal(result.result, null)
  assert.match(result.followupMessage ?? '', /最近一次验证没有通过/)
  assert.match(result.followupMessage ?? '', /bun test/)
  assert.match(result.followupMessage ?? '', /expected true to be false/)
})

test('runAutomaticVerification suppresses active failure follow-up at low run strategy', async () => {
  const snapshot = createSnapshot({
    needsVerificationCommand: false,
    latestVerificationStatus: 'failed',
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['expected true to be false'],
    },
  })
  let verificationRan = false
  const result = await runAutomaticVerification({
    mode: 'standard',
    toolContext: createToolContext({
      snapshot,
      thinkingDepth: 'fast',
      runVerificationPlan: async () => {
        verificationRan = true
        return createPassedVerificationRun()
      },
    }),
  })

  assert.equal(verificationRan, false)
  assert.equal(result.result, null)
  assert.equal(result.followupMessage, null)
})

test('runAutomaticVerification short-circuits when abortSignal is already aborted', async () => {
  const snapshot = createSnapshot()
  let verificationRan = false
  const controller = new AbortController()
  controller.abort()

  // 把 createToolContext 出来的 ToolContext 的 abortSignal 替换成已取消的，
  // 模拟 SoloLoop 在 turn 收尾后用户取消的情况：
  // gate 不应该再发起 verification plan（也不应该 push followupMessage）。
  const toolContext = createToolContext({
    snapshot,
    runVerificationPlan: async () => {
      verificationRan = true
      return createPassedVerificationRun()
    },
  })
  Object.assign(toolContext, { abortSignal: controller.signal })

  const result = await runAutomaticVerification({
    mode: 'quick',
    toolContext,
  })

  assert.equal(verificationRan, false)
  assert.equal(result.followupMessage, null)
  assert.equal(result.result, null)
})
