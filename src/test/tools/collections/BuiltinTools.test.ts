/**
 * @test-meta
 * title: 内置工具
 * summary: 工具 · 集合工具集合：内置工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { RuntimeReminderScheduler } from '@velaros/agent-runtime'

import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '../../../shared/types'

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
  getBudgetOverrideToolNames: () => [] as string[],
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

test('call_tool_with_timeout is registered as a builtin control tool', () => {
  assert.ok(builtinTools.call_tool_with_timeout)

  const parseResult = builtinTools.call_tool_with_timeout.schema.safeParse({
    toolName: 'wait_for_observation',
    args: { reason: 'short wait', target: { kind: 'duration' }, timeoutMs: 10 },
    timeoutMs: 100,
    reason: 'bound an explicit nested wait',
  })

  assert.equal(parseResult.success, true)
})

test('call_tool_chain is registered as a builtin control tool', () => {
  assert.ok(builtinTools.call_tool_chain)

  const parseResult = builtinTools.call_tool_chain.schema.safeParse({
    steps: [
      {
        id: 'read-package',
        toolName: 'velaros_workspace_read',
        args: { paths: ['package.json'], maxChars: 20_000 },
        timeoutMs: 1000,
      },
      {
        toolName: 'velaros_workspace_search',
        args: { query: 'ToolExecutor' },
      },
    ],
    defaultTimeoutMs: 5000,
    stopOnError: true,
    reason: 'batch independent inspection calls',
  })

  assert.equal(parseResult.success, true)
})

test('list_available_tools only returns tools exposed in the current model turn', async () => {
  const result = (await builtinTools.list_available_tools.execute({}, {
    codingSession: {},
    getCurrentVisibleToolNames: () => ['list_available_tools', 'velaros_workspace_read'],
    listToolCategories: () => [
      {
        category: { id: 'general', label: '通用' },
        enabled: true,
        tools: [
          {
            name: 'list_available_tools',
            description: '列出工具。',
          },
        ],
      },
      {
        category: { id: 'workspace-inspect', label: '工作区检查' },
        enabled: true,
        tools: [
          {
            name: 'velaros_workspace_read',
            description: '读取文件。',
          },
          {
            name: 'velaros_workspace_symbols',
            description: '列符号。',
          },
        ],
      },
    ],
  } as any)) as {
    categories: Array<{ id: ToolCategoryId; tools: Array<{ name: string }> }>
    toolCount: number
  }

  assert.deepEqual(
    result.categories.flatMap((category) => category.tools.map((tool) => tool.name)),
    ['list_available_tools', 'velaros_workspace_read']
  )
  assert.equal(result.toolCount, 2)
})

test('list_available_tools supports category, prefix, limit and cursor pagination', async () => {
  const makeTools = (prefix: string, count: number, categoryId: ToolCategoryId) =>
    Array.from({ length: count }, (_, i) => ({
      name: `${prefix}_${String(i).padStart(2, '0')}`,
      description: `Description for ${prefix} ${i}`,
      categoryId,
    }))

  const visibleToolNames = [
    ...makeTools('read_alpha', 5, 'workspace-inspect').map((tool) => tool.name),
    ...makeTools('edit_alpha', 3, 'workspace-edit').map((tool) => tool.name),
  ]

  const listToolCategories = () => [
    {
      category: { id: 'workspace-inspect', label: '工作区检查' },
      enabled: true,
      tools: [
        ...makeTools('read_alpha', 5, 'workspace-inspect'),
        ...makeTools('read_beta', 5, 'workspace-inspect'),
      ],
    },
    {
      category: { id: 'workspace-edit', label: '工作区编辑' },
      enabled: true,
      tools: makeTools('edit_alpha', 3, 'workspace-edit'),
    },
  ]

  const firstPage = (await builtinTools.list_available_tools.execute(
    {
      categoryIds: ['workspace-inspect'],
      toolNamePrefix: 'read_alpha',
      limit: 2,
    },
    {
      codingSession: {},
      getCurrentVisibleToolNames: () => visibleToolNames,
      listToolCategories,
    } as any
  )) as {
    categories: Array<{ id: ToolCategoryId; tools: Array<{ name: string }> }>
    page: {
      returnedToolCount: number
      totalToolCount: number
      hasMore: boolean
      nextCursor: string | null
    }
    toolCount: number
  }

  assert.deepEqual(
    firstPage.categories.flatMap((category) => category.tools.map((tool) => tool.name)),
    ['read_alpha_00', 'read_alpha_01']
  )
  assert.equal(firstPage.toolCount, 2)
  assert.deepEqual(firstPage.page, {
    returnedToolCount: 2,
    totalToolCount: 5,
    hasMore: true,
    nextCursor: '2',
  })

  const secondPage = (await builtinTools.list_available_tools.execute(
    {
      categoryIds: ['workspace-inspect'],
      toolNamePrefix: 'read_alpha',
      limit: 2,
      cursor: firstPage.page.nextCursor,
    },
    {
      codingSession: {},
      getCurrentVisibleToolNames: () => visibleToolNames,
      listToolCategories,
    } as any
  )) as {
    categories: Array<{ id: ToolCategoryId; tools: Array<{ name: string }> }>
    page: {
      returnedToolCount: number
      totalToolCount: number
      hasMore: boolean
      nextCursor: string | null
    }
    toolCount: number
  }

  assert.deepEqual(
    secondPage.categories.flatMap((category) => category.tools.map((tool) => tool.name)),
    ['read_alpha_02', 'read_alpha_03']
  )
  assert.equal(secondPage.toolCount, 2)
  assert.deepEqual(secondPage.page, {
    returnedToolCount: 2,
    totalToolCount: 5,
    hasMore: true,
    nextCursor: '4',
  })
})

test('enable_tool_categories refuses plugin-backed categories and points to user action cards', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const approvedCategories = new Set<ToolCategoryId>()
  const confirmationMessages: string[] = []

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: ['office'],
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
        getSnapshot: () => ({}) as any,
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
    } as any
  )) as {
    approved: boolean
    pluginActivationRequired: boolean
    skippedPluginCategories: ToolCategoryId[]
    message: string
  }

  assert.equal(result.approved, false)
  assert.equal(result.pluginActivationRequired, true)
  assert.deepEqual(result.skippedPluginCategories, ['office'])
  assert.deepEqual([...approvedCategories], [])
  assert.equal(confirmationMessages.length, 0)
  assert.match(result.message, /show_user_action_cards/)
})

test('list_inactive_plugins returns descriptions and suggested prompt features', async () => {
  const result = (await builtinTools.list_inactive_plugins.execute(
    {
      intent: 'browser',
      includeEnabled: false,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
      },
    } as any
  )) as {
    plugins: Array<{ id: string; description: string; enabled: boolean }>
    inactivePluginIds: string[]
    suggestedPromptFeatures: string[]
    message: string
  }

  assert.deepEqual(result.inactivePluginIds, ['browser'])
  assert.equal(result.plugins[0]?.enabled, false)
  assert.match(result.plugins[0]?.description ?? '', /网页|browser|页面/i)
  assert.deepEqual(result.suggestedPromptFeatures, ['browser'])
  assert.match(result.message, /show_user_action_cards/)
})

test('list_inactive_plugins supports plugin filters and cursor pagination', async () => {
  const firstPage = (await builtinTools.list_inactive_plugins.execute(
    {
      intent: 'all',
      includeEnabled: false,
      pluginIdPrefix: 'office-',
      limit: 2,
      includeDescriptions: false,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => ['office-document'],
      },
    } as any
  )) as {
    plugins: Array<{ id: string; description?: string; enabled: boolean }>
    inactivePluginIds: string[]
    suggestedPromptFeatures: string[]
    page: {
      returnedPluginCount: number
      totalPluginCount: number
      totalInactivePluginCount: number
      hasMore: boolean
      nextCursor: string | null
    }
  }

  assert.deepEqual(
    firstPage.plugins.map((plugin) => plugin.id),
    ['office-spreadsheet', 'office-presentation']
  )
  assert.equal(firstPage.plugins[0]?.description, undefined)
  assert.deepEqual(firstPage.inactivePluginIds, ['office-spreadsheet', 'office-presentation'])
  assert.deepEqual(firstPage.suggestedPromptFeatures, ['office-spreadsheet', 'office-presentation'])
  assert.deepEqual(firstPage.page, {
    returnedPluginCount: 2,
    totalPluginCount: 5,
    totalInactivePluginCount: 5,
    hasMore: true,
    nextCursor: '2',
  })

  const secondPage = (await builtinTools.list_inactive_plugins.execute(
    {
      intent: 'all',
      includeEnabled: false,
      pluginIdPrefix: 'office-',
      limit: 2,
      cursor: firstPage.page.nextCursor,
      includeDescriptions: false,
    },
    {
      codingSession: {
        getEnabledPromptFeatures: () => ['office-document'],
      },
    } as any
  )) as {
    plugins: Array<{ id: string; description?: string; enabled: boolean }>
    inactivePluginIds: string[]
    suggestedPromptFeatures: string[]
    page: {
      returnedPluginCount: number
      totalPluginCount: number
      totalInactivePluginCount: number
      hasMore: boolean
      nextCursor: string | null
    }
  }

  assert.deepEqual(
    secondPage.plugins.map((plugin) => plugin.id),
    ['office-pdf-convert', 'office-pdf-edit']
  )
  assert.equal(secondPage.plugins[0]?.description, undefined)
  assert.deepEqual(secondPage.page, {
    returnedPluginCount: 2,
    totalPluginCount: 5,
    totalInactivePluginCount: 5,
    hasMore: true,
    nextCursor: '4',
  })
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
  if (!parsed?.success) {
    return
  }

  assert.equal(parsed.data.cards[0]?.icon, 'success')
  assert.equal(parsed.data.cards[0]?.actions[0]?.kind, 'acknowledge')
  assert.equal(parsed.data.cards[0]?.actions[0]?.icon, 'confirm')
  assert.equal(parsed.data.cards[0]?.actions[1]?.kind, 'reject')
  assert.equal(parsed.data.cards[0]?.actions[1]?.icon, 'reject')
  assert.equal(parsed.data.cards[1]?.actions[0]?.kind, 'submit_input')
  assert.equal(parsed.data.cards[1]?.actions[0]?.icon, 'input')
})

test('show_user_action_cards reports invalid form XML to the model', async () => {
  const result = (await builtinTools.show_user_action_cards.execute(
    {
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
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
      },
    } as any
  )) as {
    shown: boolean
    error: string
    reason: string
    details: string[]
  }

  assert.equal(result.shown, false)
  assert.equal(result.error, 'invalid_form_xml')
  assert.match(result.reason, /表单 XML/)
  assert.ok(result.details.length > 0)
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

test('switch_tool_surface_profile updates the current coding session surface', async () => {
  let activeProfile: ToolSurfaceProfileId = 'guided'
  const result = (await builtinTools.switch_tool_surface_profile.execute(
    {
      profile: 'expert',
      reason: '需要自定义表单 XML。',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getToolSurfaceProfile: () => activeProfile,
        setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => {
          activeProfile = profile
          return activeProfile
        },
      },
    } as any
  )) as {
    changed: boolean
    previousProfile: ToolSurfaceProfileId
    activeProfile: ToolSurfaceProfileId
    message: string
  }

  assert.equal(result.changed, true)
  assert.equal(result.previousProfile, 'guided')
  assert.equal(result.activeProfile, 'expert')
  assert.equal(activeProfile, 'expert')
  assert.match(result.message, /Advanced/)
})

test('switch_run_profile updates the current coding session run mode', async () => {
  let activeProfile: RunProfileSelectionId = 'auto'
  const result = (await builtinTools.switch_run_profile.execute(
    {
      profile: 'tiny',
      reason: '本地模型只有 32k 上下文。',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getRunProfile: () => activeProfile,
        setRunProfile: (profile: RunProfileSelectionId) => {
          activeProfile = profile
          return activeProfile
        },
      },
    } as any
  )) as {
    changed: boolean
    previousProfile: RunProfileSelectionId
    activeProfile: RunProfileSelectionId
    message: string
  }

  assert.equal(result.changed, true)
  assert.equal(result.previousProfile, 'auto')
  assert.equal(result.activeProfile, 'tiny')
  assert.equal(activeProfile, 'tiny')
  assert.match(result.message, /Tiny/)
})

test('enable_tool_categories returns an auto approval notice when full access approves', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])

  const result = (await builtinTools.enable_tool_categories.execute(
    {
      categories: ['workspace-execute'],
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
        getSnapshot: () => ({}) as any,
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
    } as any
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
        getSnapshot: () => ({}) as any,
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
    } as any
  )) as { approved: boolean; enabled: boolean }

  assert.equal(result.approved, true)
  assert.equal(result.enabled, true)
  assert.ok(enabledCategories.has('workspace-inspect'))
  assert.ok(enabledCategories.has('workspace-edit'))
  assert.ok(enabledCategories.has('workspace-execute'))
  assert.equal(enabledCategories.has('workspace'), false)
})

test('enable_tool_categories schema exposes workspace bundle instead of workspace child categories', () => {
  assert.equal(
    builtinTools.enable_tool_categories.schema.safeParse({
      categories: ['workspace'],
      reason: 'Need workspace tools',
    }).success,
    true
  )

  for (const category of [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ] as ToolCategoryId[]) {
    assert.equal(
      builtinTools.enable_tool_categories.schema.safeParse({
        categories: [category],
        reason: 'Need one workspace child category',
      }).success,
      false,
      `${category} should not be model-requestable directly`
    )
  }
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
        getSnapshot: () => ({}) as any,
      },
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories,
    } as any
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

test('view_tool_map uses workspace as the requestable id while preserving workspace subgroups', async () => {
  const makeTool = (name: string, categoryId: ToolCategoryId) => ({
    name,
    description: 'omitted from manifest',
    permissions: ['fs:read'] as const,
    categoryId,
    systemEnabled: true,
  })

  const result = (await builtinTools.view_tool_map.execute(
    {
      categoryIds: ['workspace'],
      limit: 20,
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      listToolCategories: () => [
        {
          category: {
            id: 'workspace-inspect',
            label: 'Inspect',
            description: 'inspect',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: true,
          tools: [makeTool('velaros_workspace_read', 'workspace-inspect')],
        },
        {
          category: {
            id: 'workspace-edit',
            label: 'Edit',
            description: 'edit',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: false,
          tools: [makeTool('velaros_workspace_apply_edit', 'workspace-edit')],
        },
        {
          category: {
            id: 'workspace-execute',
            label: 'Execute',
            description: 'execute',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: false,
          tools: [makeTool('velaros_workspace_run_command', 'workspace-execute')],
        },
      ],
    } as any
  )) as {
    enabled: Array<{ categoryId: string; toolNames: string[] }>
    requestableCategoryIds: string[]
  }

  assert.deepEqual(result.enabled, [
    {
      categoryId: 'workspace-inspect',
      toolNames: ['velaros_workspace_read'],
    },
  ])
  assert.deepEqual(result.requestableCategoryIds, ['workspace'])
})

test('view_tool_map returns category ids and tool names without prose fields', async () => {
  const longDesc = 'd'.repeat(500)
  const tools = Array.from({ length: 50 }, (_, i) => ({
    name: `tool_${i}`,
    description: longDesc,
    permissions: ['fs:read'] as const,
    categoryId: 'web' as ToolCategoryId,
    systemEnabled: true,
  }))

  const result = (await builtinTools.view_tool_map.execute({}, {
    abortSignal: new AbortController().signal,
    log: Log.tag('Test'),
    listToolCategories: () => [
      {
        category: {
          id: 'web',
          label: 'Web',
          description: 'c'.repeat(400),
          defaultEnabled: false,
          requiresExplicitEnable: true,
        },
        enabled: true,
        tools,
      },
    ],
  } as any)) as {
    viewMapHint?: string
    enabled?: Array<{
      categoryId: string
      toolNames: string[]
    }>
    requestableCategoryIds?: string[]
  }

  assert.ok(result.viewMapHint)
  const webEntry = result.enabled?.find((e) => e.categoryId === 'web')
  assert.ok(webEntry)
  assert.equal(webEntry?.toolNames.length, 50)
  assert.equal(webEntry?.toolNames[0], 'tool_0')
  assert.deepEqual(result.requestableCategoryIds ?? [], [])
})

test('view_tool_map supports category, prefix, limit and cursor pagination', async () => {
  const makeTools = (prefix: string, count: number, categoryId: ToolCategoryId) =>
    Array.from({ length: count }, (_, i) => ({
      name: `${prefix}_${String(i).padStart(2, '0')}`,
      description: 'omitted from manifest',
      permissions: ['fs:read'] as const,
      categoryId,
      systemEnabled: true,
    }))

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
        ...makeTools('read_alpha', 4, 'workspace-inspect'),
        ...makeTools('write_beta', 4, 'workspace-inspect'),
      ],
    },
    {
      category: {
        id: 'workspace-edit',
        label: 'Edit',
        description: 'edit',
        defaultEnabled: false,
        requiresExplicitEnable: true,
      },
      enabled: true,
      tools: makeTools('edit_alpha', 4, 'workspace-edit'),
    },
    {
      category: {
        id: 'web',
        label: 'Web',
        description: 'web',
        defaultEnabled: false,
        requiresExplicitEnable: true,
      },
      enabled: false,
      tools: makeTools('read_alpha_web', 2, 'web'),
    },
  ]

  const firstPage = (await builtinTools.view_tool_map.execute(
    {
      categoryIds: ['workspace-inspect', 'web'],
      toolNamePrefix: 'read_alpha',
      limit: 3,
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      listToolCategories,
    } as any
  )) as {
    enabled: Array<{ categoryId: string; toolNames: string[] }>
    requestableCategoryIds: string[]
    page: {
      returnedToolCount: number
      totalToolCount: number
      hasMore: boolean
      nextCursor: string | null
    }
  }

  assert.deepEqual(firstPage.enabled, [
    {
      categoryId: 'workspace-inspect',
      toolNames: ['read_alpha_00', 'read_alpha_01', 'read_alpha_02'],
    },
  ])
  assert.deepEqual(firstPage.requestableCategoryIds, ['web'])
  assert.deepEqual(firstPage.page, {
    returnedToolCount: 3,
    totalToolCount: 4,
    hasMore: true,
    nextCursor: '3',
  })

  const secondPage = (await builtinTools.view_tool_map.execute(
    {
      categoryIds: ['workspace-inspect', 'web'],
      toolNamePrefix: 'read_alpha',
      limit: 3,
      cursor: firstPage.page.nextCursor,
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      listToolCategories,
    } as any
  )) as {
    enabled: Array<{ categoryId: string; toolNames: string[] }>
    requestableCategoryIds: string[]
    page: {
      returnedToolCount: number
      totalToolCount: number
      hasMore: boolean
      nextCursor: string | null
    }
  }

  assert.deepEqual(secondPage.enabled, [
    {
      categoryId: 'workspace-inspect',
      toolNames: ['read_alpha_03'],
    },
  ])
  assert.deepEqual(secondPage.requestableCategoryIds, ['web'])
  assert.deepEqual(secondPage.page, {
    returnedToolCount: 1,
    totalToolCount: 4,
    hasMore: false,
    nextCursor: null,
  })
})

test('load_tool_schemas requests exact tools for next-turn schema injection', async () => {
  const activatedCategories: ToolCategoryId[][] = []
  const loadedToolNames: string[][] = []
  const result = (await builtinTools.load_tool_schemas.execute(
    {
      toolNames: ['velaros_workspace_build_evidence', 'missing_tool'],
      reason: 'Need evidence pack details.',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      getCurrentVisibleToolNames: () => ['list_available_tools', 'view_tool_map'],
      codingSession: {
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          activatedCategories.push(categories)
          return ['general', ...categories]
        },
        enableToolNames: (names: string[]) => {
          loadedToolNames.push(names)
          return names
        },
        hasToolCategoryAccess: () => true,
        getEnabledPromptFeatures: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as any,
      },
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [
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
              description: 'read',
              permissions: ['fs:read'],
              categoryId: 'workspace-inspect' as ToolCategoryId,
              systemEnabled: true,
            },
            {
              name: 'velaros_workspace_build_evidence',
              description: 'build evidence',
              permissions: ['fs:read'],
              categoryId: 'workspace-inspect' as ToolCategoryId,
              systemEnabled: true,
            },
          ],
        },
      ],
    } as any
  )) as {
    loadedToolNames: string[]
    alreadyVisibleToolNames: string[]
    missingToolNames: string[]
    activatedCategoryIds: string[]
    nextTurnHint: string
  }

  assert.deepEqual(result.loadedToolNames, ['velaros_workspace_build_evidence'])
  assert.deepEqual(result.alreadyVisibleToolNames, [])
  assert.deepEqual(result.missingToolNames, ['missing_tool'])
  assert.deepEqual(result.activatedCategoryIds, ['workspace-inspect'])
  assert.deepEqual(activatedCategories, [['workspace-inspect']])
  assert.deepEqual(loadedToolNames, [['velaros_workspace_build_evidence']])
  assert.match(result.nextTurnHint, /下一轮|next/i)
  assert.equal((result as any).description, undefined)
  assert.equal((result as any).schema, undefined)
})

test('load_tool_schemas refuses plugin-backed tools without enabling their categories', async () => {
  const activatedCategories: ToolCategoryId[][] = []
  const loadedToolNames: string[][] = []
  const result = (await builtinTools.load_tool_schemas.execute(
    {
      toolNames: ['create_word_document'],
      reason: 'Need document authoring.',
    },
    {
      abortSignal: new AbortController().signal,
      log: Log.tag('Test'),
      grantedPermissions: new Set(),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      isToolSystemEnabled: () => true,
      getCurrentVisibleToolNames: () => ['load_tool_schemas'],
      codingSession: {
        getEnabledToolCategories: () => ['general'],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          activatedCategories.push(categories)
          return ['general', ...categories]
        },
        enableToolNames: (names: string[]) => {
          loadedToolNames.push(names)
          return names
        },
        hasToolCategoryAccess: () => true,
        getEnabledPromptFeatures: () => [],
        recordToolResult: () => undefined,
        ...stubCodingReminderSessionApis,
        recordVerificationPlanResult: () => undefined,
        recordVerificationFailure: () => undefined,
        getSnapshot: () => ({}) as any,
      },
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [
        {
          category: {
            id: 'office',
            label: 'Office',
            description: 'office',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: false,
          tools: [
            {
              name: 'create_word_document',
              description: 'create doc',
              permissions: ['fs:write'],
              categoryId: 'office' as ToolCategoryId,
              systemEnabled: true,
            },
          ],
        },
      ],
    } as any
  )) as {
    loadedToolNames: string[]
    pluginToolNames: string[]
    activatedCategoryIds: string[]
    nextTurnHint: string
  }

  assert.deepEqual(result.loadedToolNames, [])
  assert.deepEqual(result.pluginToolNames, ['create_word_document'])
  assert.deepEqual(result.activatedCategoryIds, [])
  assert.deepEqual(activatedCategories, [])
  assert.deepEqual(loadedToolNames, [])
  assert.match(result.nextTurnHint, /list_inactive_plugins|插件/)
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
        getSnapshot: () => ({}) as any,
      },
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as any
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
        getSnapshot: () => ({}) as any,
      },
      execution: undefined,
      role: {
        id: 'coder',
        label: 'coder',
        description: 'coder',
        nextAllowedRoles: [],
      },
      listToolCategories: () => [],
    } as any
  )) as {
    disabled: boolean
    skippedProtectedCategories: ToolCategoryId[]
  }

  assert.equal(result.disabled, false)
  assert.deepEqual(result.skippedProtectedCategories, ['general'])
})
