import assert from 'node:assert/strict'
import test from 'node:test'
import { builtinTools } from '../../../main/tools/collections/BuiltinTools'
import { RuntimeReminderScheduler } from '../../../main/agent/reminders'
import type { ToolCategoryId } from '../../../shared/types'

const stubCodingReminderSessionApis = {
  getReminderScheduler: () => new RuntimeReminderScheduler([]),
  buildReminderInput: () => ({
    toolContext: null as never,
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

test('enable_tool_categories grants session approval for Office plugins', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general', 'office'])
  const approvedCategories = new Set<ToolCategoryId>()
  const confirmationMessages: string[] = []

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: [],
      promptFeatures: ['office-document'],
      reason: 'Need Word output',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      codingSession: {
        getEnabledToolCategories: () => [...enabledCategories],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        getEnabledPromptFeatures: () => ['office-document'],
        enablePromptFeatures: () => ['office-document'],
        hasSessionToolCategoryApproval: (category: ToolCategoryId) =>
          approvedCategories.has(category),
        grantSessionToolCategoryApproval: (category: ToolCategoryId) => {
          approvedCategories.add(category)
          return [...approvedCategories]
        },
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as never,
      },
      execution: {
        awaitConfirmationDecision: async (message: string) => {
          confirmationMessages.push(message)
          return { approved: true, message: null }
        },
      },
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as never
  )) as { approved: boolean; enabledPromptFeatures: string[] }

  assert.equal(result.approved, true)
  assert.deepEqual([...approvedCategories], ['office'])
  assert.equal(confirmationMessages.length, 1)
  assert.match(confirmationMessages[0] ?? '', /Office|Word|办公/)
})

test('enable_tool_categories returns an auto approval notice when full access approves', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: ['workspace-execute'],
      promptFeatures: [],
      reason: 'Need command execution',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      codingSession: {
        getEnabledToolCategories: () => [...enabledCategories],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        getEnabledPromptFeatures: () => [],
        enablePromptFeatures: () => [],
        hasSessionToolCategoryApproval: () => false,
        grantSessionToolCategoryApproval: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as never,
      },
      execution: {
        awaitConfirmationDecision: async () => ({
          approved: true,
          message: null,
          autoApproved: true,
        }),
      },
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as never
  )) as {
    autoApproved: boolean
    capabilityAutoApprovalNotice?: {
      categories: ToolCategoryId[]
      promptFeatures: string[]
      message: string
    } | null
  }

  assert.equal(result.autoApproved, true)
  assert.deepEqual(result.capabilityAutoApprovalNotice?.categories, ['workspace-execute'])
  assert.deepEqual(result.capabilityAutoApprovalNotice?.promptFeatures, [])
  assert.match(result.capabilityAutoApprovalNotice?.message ?? '', /自动批准/)
})

test('enable_tool_categories expands workspace bundle to all three workspace categories', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const enabledViaSession: ToolCategoryId[] = []

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: ['workspace'],
      promptFeatures: [],
      reason: 'Need full workspace loop',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      codingSession: {
        getEnabledToolCategories: () => [...enabledCategories],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((c) => {
            enabledCategories.add(c)
            enabledViaSession.push(c)
          })
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        getEnabledPromptFeatures: () => [],
        enablePromptFeatures: () => [],
        hasSessionToolCategoryApproval: () => false,
        grantSessionToolCategoryApproval: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as never,
      },
      execution: {
        awaitConfirmationDecision: async () => ({
          approved: true,
          message: null,
          autoApproved: false,
        }),
      },
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as never
  )) as { approved: boolean; enabled: boolean }

  assert.equal(result.approved, true)
  assert.equal(result.enabled, true)
  assert.ok(enabledCategories.has('workspace-inspect'))
  assert.ok(enabledCategories.has('workspace-edit'))
  assert.ok(enabledCategories.has('workspace-execute'))
  assert.equal(enabledCategories.has('workspace'), false)
})
