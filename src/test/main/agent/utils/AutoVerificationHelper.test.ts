/**
 * @test-meta
 * title: 自动验证辅助逻辑
 * summary: 主进程 · 智能体：验证收尾验证「只提醒、不代跑」的核心行为与回归场景。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  runAutomaticVerification,
  shouldBlockOnVerificationState,
  shouldRequestVerificationReminder,
} from '@velaros/agent-runtime'
import type { ThinkingDepth } from '@velaros/core/types'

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
  thinkingDepth?: ThinkingDepth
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
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    codingSession: {
      getSnapshot: () => args.snapshot,
      buildReminderInput: () => ({
        toolContext: null as any,
        snapshot: args.snapshot,
        editVersion: 1,
        thinkingDepth: args.thinkingDepth,
        capabilityToolNames: () => [],
      }),
      getReminderScheduler: () => ({
        consume: () => null,
      }),
      finalizeReminderConsumeResult: () => undefined,
      hasToolCategoryAccess: () => true,
      recordVerificationReminderIssued: () => {
        args.snapshot.verificationReminderIssuedForCurrentEdits = true
      },
    } as any,
    memory: {} as any,
    knowledge: {} as any,
    workspace: {} as any,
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

test('verification predicates flag unverified code edits and active failures', () => {
  const snapshot = createSnapshot()

  assert.equal(shouldRequestVerificationReminder(snapshot), true)
  assert.equal(shouldBlockOnVerificationState(snapshot), false)
})

test('verification predicates ignore non-code artifact changes', () => {
  const snapshot = createSnapshot({
    modifiedPaths: ['我的第一份文档.docx'],
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['previous code failure'],
    },
  })

  assert.equal(shouldRequestVerificationReminder(snapshot), false)
  assert.equal(shouldBlockOnVerificationState(snapshot), false)
})

test('runAutomaticVerification does not request code verification for non-code artifacts', async () => {
  const snapshot = createSnapshot({
    modifiedPaths: ['我的第一份文档.docx'],
  })
  const result = await runAutomaticVerification({
    toolContext: createToolContext({ snapshot }),
  })

  assert.equal(result.followupMessage, null)
  assert.equal(result.result, null)
})

test('runAutomaticVerification no longer nags to verify unverified edits', async () => {
  // 按用户决策：移除「你还没验证」的收尾催促——改了代码但没验证，收尾不再发提醒。
  const snapshot = createSnapshot()
  const result = await runAutomaticVerification({
    toolContext: createToolContext({ snapshot }),
  })

  assert.equal(result.result, null)
  assert.equal(result.followupMessage, null)
})

test('runAutomaticVerification surfaces an active verification failure as a follow-up', async () => {
  const snapshot = createSnapshot({
    needsVerificationCommand: false,
    latestVerificationStatus: 'failed',
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['expected true to be false'],
    },
  })
  const result = await runAutomaticVerification({
    toolContext: createToolContext({ snapshot }),
  })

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
  const result = await runAutomaticVerification({
    toolContext: createToolContext({ snapshot, thinkingDepth: 'fast' }),
  })

  assert.equal(result.result, null)
  assert.equal(result.followupMessage, null)
})
