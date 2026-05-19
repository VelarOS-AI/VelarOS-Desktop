import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { RuntimeReminderScheduler } from '@velaros/agent-runtime'

import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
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

test('enable_tool_categories refuses plugin startup and returns a manual enable suggestion', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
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
        getEnabledPromptFeatures: () => [],
        enablePromptFeatures: () => {
          throw new Error('plugins must not be enabled by enable_tool_categories')
        },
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
  )) as {
    approved: boolean
    pluginActivationRequired: boolean
    pluginEnableSuggestion?: LooseOptional<{ promptFeatures: string[] }>
    message: string
  }

  assert.equal(result.approved, false)
  assert.equal(result.pluginActivationRequired, true)
  assert.deepEqual(result.pluginEnableSuggestion?.promptFeatures, ['office-document'])
  assert.deepEqual([...approvedCategories], [])
  assert.equal(confirmationMessages.length, 0)
  assert.match(result.message, /手动开启/)
})

test('list_inactive_plugins returns descriptions and optional enable card payload', async () => {
  const result = (await builtinTools.list_inactive_plugins.execute(
    {
      intent: 'browser',
      includeEnabled: false,
      suggestToUser: true,
      reason: 'Need to inspect a webpage',
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
      },
    } as never
  )) as {
    plugins: Array<{ id: string; description: string; enabled: boolean }>
    inactivePluginIds: string[]
    pluginEnableSuggestion?: LooseOptional<{ promptFeatures: string[] }>
    message: string
  }

  assert.deepEqual(result.inactivePluginIds, ['browser'])
  assert.equal(result.plugins[0]?.enabled, false)
  assert.match(result.plugins[0]?.description ?? '', /网页|browser|页面/i)
  assert.deepEqual(result.pluginEnableSuggestion?.promptFeatures, ['browser'])
  assert.match(result.message, /手动开启/)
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
    capabilityAutoApprovalNotice?: LooseOptional<{
      categories: ToolCategoryId[]
      promptFeatures: string[]
      message: string
    }>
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

test('enable_tool_categories categories payload lists tool names without descriptions', async () => {
  const longDesc = 'z'.repeat(400)
  const listToolCategories = () => [
    {
      category: {
        id: 'workspace-inspect',
        label: 'Inspect',
        description: 'inspect',
        defaultEnabled: false,
        requiresExplicitEnable: true,
      },
      enabled: true,
      tools: [
        {
          name: 'velaros_workspace_read',
          description: longDesc,
          permissions: ['fs:read'],
          categoryId: 'workspace-inspect' as ToolCategoryId,
          systemEnabled: true,
        },
      ],
    },
  ]

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: ['workspace-inspect'],
      promptFeatures: [],
      reason: 'already enabled snapshot shape',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      codingSession: {
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        enableToolCategories: (categories: ToolCategoryId[]) => categories,
        hasToolCategoryAccess: () => true,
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
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories,
    } as never
  )) as {
    categories: Array<{ id: string; tools: unknown[]; toolsOmitted?: number }>
    toolMapHint?: string
  }

  assert.match(result.toolMapHint ?? '', /schema/)
  const snap = result.categories.find((c) => c.id === 'workspace-inspect')
  assert.ok(snap)
  assert.equal('label' in (snap ?? {}), false)
  assert.deepEqual(snap?.tools, ['velaros_workspace_read'])
})

test('view_tool_map returns category ids and tool names without prose fields', async () => {
  const longDesc = 'd'.repeat(500)
  const tools = Array.from({ length: 50 }, (_, i) => ({
    name: `tool_${i}`,
    description: longDesc,
    permissions: ['fs:read'] as const,
    categoryId: 'browser' as ToolCategoryId,
    systemEnabled: true,
  }))

  const result = (await builtinTools.view_tool_map.execute(
    {},
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      listToolCategories: () => [
        {
          category: {
            id: 'browser',
            label: 'Browser',
            description: 'c'.repeat(400),
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: true,
          tools,
        },
      ],
    } as never
  )) as {
    viewMapHint?: string
    enabled?: Array<{
      categoryId: string
      toolNames: string[]
    }>
    requestableCategoryIds?: string[]
  }

  assert.ok(result.viewMapHint)
  const browserEntry = result.enabled?.find((e) => e.categoryId === 'browser')
  assert.ok(browserEntry)
  assert.equal(browserEntry?.toolNames.length, 50)
  assert.equal(browserEntry?.toolNames[0], 'tool_0')
  assert.deepEqual(result.requestableCategoryIds ?? [], [])
})

test('disable_tool_categories expands workspace bundle and removes workspace categories', async () => {
  const enabledCategories = new Set<ToolCategoryId>([
    'general',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])

  const result = (await builtinTools.disable_tool_categories.execute(
    {
      categories: ['workspace'],
      promptFeatures: [],
      reason: 'Done editing',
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
        disableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((c) => enabledCategories.delete(c))
          return [...enabledCategories]
        },
        enableToolCategories: () => [...enabledCategories],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        getEnabledPromptFeatures: () => [],
        enablePromptFeatures: () => [],
        disablePromptFeatures: () => [],
        hasSessionToolCategoryApproval: () => false,
        grantSessionToolCategoryApproval: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as never,
      },
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as never
  )) as { disabled: boolean }

  assert.equal(result.disabled, true)
  assert.equal(enabledCategories.has('workspace-inspect'), false)
  assert.equal(enabledCategories.has('workspace-edit'), false)
  assert.equal(enabledCategories.has('workspace-execute'), false)
})

test('disable_tool_categories lists protected categories in skippedProtectedCategories', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])

  const result = (await builtinTools.disable_tool_categories.execute(
    {
      categories: ['general'],
      promptFeatures: [],
      reason: 'Try unload general',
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
        disableToolCategories: () => [...enabledCategories],
        enableToolCategories: () => [...enabledCategories],
        hasToolCategoryAccess: () => true,
        getEnabledPromptFeatures: () => [],
        enablePromptFeatures: () => [],
        disablePromptFeatures: () => [],
        hasSessionToolCategoryApproval: () => false,
        grantSessionToolCategoryApproval: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as never,
      },
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as never
  )) as {
    disabled: boolean
    skippedProtectedCategories: ToolCategoryId[]
  }

  assert.equal(result.disabled, false)
  assert.deepEqual(result.skippedProtectedCategories, ['general'])
})
