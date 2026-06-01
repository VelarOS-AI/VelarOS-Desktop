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

test('tool_reflect is registered as a hidden reflection proxy', () => {
  assert.ok(builtinTools.tool_reflect)

  const parseResult = builtinTools.tool_reflect.schema.safeParse({
    toolName: 'velaros_workspace_read',
    args: { paths: ['package.json'], maxChars: 20_000 },
    timeoutMs: 10_000,
    reason: 'one-shot hidden tool call',
  })

  assert.equal(parseResult.success, true)
})

test('tool space protocol replaces retired discovery tools', () => {
  assert.ok(builtinTools.tool_map)
  assert.ok(builtinTools.tool_find)
  assert.ok(builtinTools.tool_page)
  assert.ok(builtinTools.tool_read)
  assert.ok(builtinTools.tool_replace)
  assert.equal('tool_search' in builtinTools, false)
  assert.equal('tool_describe' in builtinTools, false)
  assert.equal('tool_prepare' in builtinTools, false)
  assert.equal('list_available_tools' in builtinTools, false)
  assert.equal('load_tool_schemas' in builtinTools, false)
  assert.equal('list_inactive_plugins' in builtinTools, false)
  assert.equal('enable_tool_categories' in builtinTools, false)
  assert.equal('disable_tool_categories' in builtinTools, false)
})

test('tool_map find returns visible and loadable pages by intent', async () => {
  const result = (await builtinTools.tool_find.execute(
    { query: 'workspace read', availability: 'all' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_map', 'velaros_workspace_read'],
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
              name: 'velaros_workspace_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
            {
              name: 'velaros_workspace_symbols',
              description: '列出工作区符号。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{
      id: string
      name: string
      availability: string
      schemaState: string
      nextAction: string
    }>
  }

  const readCard = result.pages.find((entry) => entry.name === 'velaros_workspace_read')
  assert.equal(readCard?.id, 'tool:velaros_workspace_read')
  assert.equal(readCard?.availability, 'visible')
  assert.equal(readCard?.schemaState, 'visible')
  assert.equal(readCard?.nextAction, 'call_tool')
})

test('tool_map find keeps workspace pages discoverable before a workspace root exists', async () => {
  const result = (await builtinTools.tool_find.execute(
    {
      query: 'workspace read project',
      kind: 'tool',
      availability: 'all',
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
              name: 'velaros_workspace_read',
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
      reasons: Array<{ layer: string; code: string }>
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
        activationFlow: string[]
      }
    }>
  }

  assert.equal(result.pages[0]?.id, 'tool:velaros_workspace_read')
  assert.equal(result.pages[0]?.availability, 'requires_user_action')
  assert.equal(result.pages[0]?.nextAction, 'request_user_action')
  assert.equal(result.pages[0]?.schemaPolicy, 'hidden')
  assert.deepEqual(result.pages[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`), [
    'workspace.missing_root',
  ])
  assert.equal(result.pages[0]?.activation.method, 'request_user_action')
  assert.deepEqual(result.pages[0]?.activation.pageIn, ['tool:manage_workspace_roots'])
  const workspaceDependency = result.pages[0]?.activation.dependencies[0]
  assert.equal(workspaceDependency?.id, 'workspace_root')
  assert.equal(workspaceDependency?.kind, 'workspace_root')
  assert.equal(workspaceDependency?.state, 'requires_user_action')
  assert.deepEqual(workspaceDependency?.pageIn, ['tool:manage_workspace_roots'])
  assert.equal(workspaceDependency?.nextTool, 'manage_workspace_roots')
  assert.deepEqual(workspaceDependency?.reasonKeys, ['workspace.missing_root'])
  assert.match(result.pages[0]?.activation.activationFlow.join('\n') ?? '', /manage_workspace_roots/)
})

test('tool_map returns structured dependency guide for workspace prerequisites', async () => {
  const result = (await builtinTools.tool_map.execute(
    { kind: 'all', availability: 'all', categoryIds: ['workspace'], maxToolsPerCategory: 10 },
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
      getCurrentVisibleToolNames: () => ['tool_map', 'tool_find', 'tool_reflect'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'manage_workspace_roots',
              description: '管理当前会话的工作区根目录。',
              permissions: ['workspace:root'],
            },
          ],
        },
        {
          category: {
            id: 'workspace',
            label: '工作区（全部）',
            description: '同时启用工作区能力。',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: false,
          tools: [],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: false,
          tools: [
            {
              name: 'velaros_workspace_read',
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
      tools: Array<{
        id: string
        activation: {
          dependencies: Array<{ id: string; pageIn: string[]; nextTool: string | null }>
          activationFlow: string[]
        }
      }>
    }>
  }

  assert.equal(
    result.guide.fixedToolSpace.kernelTools.find((tool) => tool.name === 'tool_map')
      ?.visible,
    true
  )
  const workspaceRule = result.guide.dependencyRules.find(
    (rule) => rule.id === 'workspace-root-before-workspace-tools'
  )
  assert.equal(workspaceRule?.status, 'requires_user_action')
  assert.equal(workspaceRule?.prerequisite.pageId, 'tool:manage_workspace_roots')
  assert.deepEqual(workspaceRule?.prerequisite.pageIn, ['tool:manage_workspace_roots'])
  assert.equal(workspaceRule?.prerequisite.nextTool, 'manage_workspace_roots')

  const workspaceTool = result.categories
    .flatMap((category) => category.tools)
    .find((tool) => tool.id === 'tool:velaros_workspace_read')
  assert.equal(workspaceTool?.activation.dependencies[0]?.id, 'workspace_root')
  assert.deepEqual(workspaceTool?.activation.dependencies[0]?.pageIn, ['tool:manage_workspace_roots'])
  assert.equal(workspaceTool?.activation.dependencies[0]?.nextTool, 'manage_workspace_roots')
  assert.match(workspaceTool?.activation.activationFlow.join('\n') ?? '', /manage_workspace_roots/)
})

test('tool_map marks permission-filtered catalog tools unavailable', async () => {
  const result = (await builtinTools.tool_find.execute(
    {
      query: 'workspace read project',
      kind: 'tool',
      availability: 'all',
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
      listTools: () => [],
      listToolCategories: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: true,
          tools: [
            {
              name: 'velaros_workspace_read',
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
      reasons: Array<{ layer: string; code: string }>
      schemaPolicy: string
    }>
  }

  assert.equal(result.pages[0]?.id, 'tool:velaros_workspace_read')
  assert.equal(result.pages[0]?.availability, 'unavailable')
  assert.equal(result.pages[0]?.nextAction, 'none')
  assert.equal(result.pages[0]?.schemaState, 'hidden')
  assert.equal(result.pages[0]?.schemaPolicy, 'hidden')
  assert.deepEqual(result.pages[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`), [
    'permission.missing',
  ])
})

test('tool_map category filter includes the workspace bundle capability page', async () => {
  const result = (await builtinTools.tool_page.execute(
    {
      kind: 'capability',
      availability: 'all',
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
            defaultEnabled: false,
            requiresExplicitEnable: true,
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
  const result = (await builtinTools.tool_page.execute(
    { kind: 'tool', availability: 'all', limit: 1 },
    {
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
              name: 'velaros_workspace_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
            {
              name: 'velaros_workspace_symbols',
              description: '列出工作区符号。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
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
      activation: { method: string; summary: string; pageIn: string[] }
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
  assert.equal(result.pages[0]?.id, 'tool:velaros_workspace_read')
  assert.match(result.pages[0]?.summary ?? '', /读取工作区/)
  assert.equal(result.pages[0]?.activation.method, 'reflect_or_page_in')
  assert.equal(result.statusSummary.total, 2)
  assert.equal(result.statusSummary.byAvailability.loadable, 2)
})

test('tool_read reads details without mutating session state', async () => {
  let enableToolNamesCalls = 0
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:velaros_workspace_read', 'tool:missing'], detail: 'full' },
    {
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        enableToolNames: () => {
          enableToolNamesCalls += 1
          return []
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
              name: 'velaros_workspace_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    pages: Array<{ id: string; description: string; availability: string }>
    missingIds: string[]
  }

  assert.equal(result.pages[0]?.id, 'tool:velaros_workspace_read')
  assert.match(result.pages[0]?.description ?? '', /读取工作区/)
  assert.deepEqual(result.missingIds, ['tool:missing'])
  assert.equal(enableToolNamesCalls, 0)
})

test('tool_read returns authoritative inputSchema for reflect-eligible tools', async () => {
  const describedTools: string[] = []
  const result = (await builtinTools.tool_read.execute(
    { ids: ['tool:velaros_workspace_read'], detail: 'schema_preview' },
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
              name: 'velaros_workspace_read',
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

  assert.deepEqual(describedTools, ['velaros_workspace_read'])
  assert.equal(result.pages[0]?.reflectEligible, true)
  assert.equal(result.pages[0]?.inputSchema?.type, 'object')
  assert.equal(result.pages[0]?.schemaPreview?.hasAuthoritativeSchema, true)
})

test('tool_replace page-in records exact tool budget override', async () => {
  const loadedToolNames: string[] = []
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['tool:velaros_workspace_read'],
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
              name: 'velaros_workspace_read',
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
  }

  assert.deepEqual(result.preparedTools, ['velaros_workspace_read'])
  assert.deepEqual(loadedToolNames, ['velaros_workspace_read'])
  assert.deepEqual(result.enabledCapabilities, [])
  assert.deepEqual(result.unavailableTargets, [])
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
            defaultEnabled: false,
            requiresExplicitEnable: true,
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
      pageIn: ['tool:velaros_workspace_read'],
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
              name: 'manage_workspace_roots',
              description: '管理当前会话的工作区根目录。',
              permissions: ['workspace:root'],
            },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检查' },
          enabled: false,
          tools: [
            {
              name: 'velaros_workspace_read',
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

  assert.deepEqual(result.requiresUserAction, ['tool:velaros_workspace_read'])
  assert.deepEqual(
    result.requiresUserActionDetails[0]?.reasons.map((reason) => `${reason.layer}.${reason.code}`),
    ['workspace.missing_root']
  )
  assert.deepEqual(result.recommendedPageIn, ['tool:manage_workspace_roots'])
  assert.match(result.nextTurnHint, /manage_workspace_roots/)
  assert.match(result.nextTurnHint, /不要重复/)
})

test('tool_replace page-out removes exact tool residency', async () => {
  const loadedToolNames = ['velaros_workspace_read', 'velaros_workspace_symbols']
  const result = (await builtinTools.tool_replace.execute(
    {
      pageOut: ['tool:velaros_workspace_read'],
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
              name: 'velaros_workspace_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
            },
            {
              name: 'velaros_workspace_symbols',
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

  assert.deepEqual(result.pageOutTools, ['velaros_workspace_read'])
  assert.deepEqual(loadedToolNames, ['velaros_workspace_symbols'])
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
            defaultEnabled: false,
            requiresExplicitEnable: true,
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

  assert.deepEqual(result.enabledCapabilities.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ].sort())
  assert.deepEqual(result.requiresUserAction, [])
})

test('tool_replace reports plugin pages without enabling them', async () => {
  const result = (await builtinTools.tool_replace.execute(
    {
      pageIn: ['plugin:browser'],
      reason: 'Need browser automation',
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
          category: {
            id: 'workspace',
            label: 'Workspace',
            description: 'workspace',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: true,
          tools: [],
        },
      ],
    } as any
  )) as {
    requiresUserAction: string[]
    preparedTools: string[]
  }

  assert.deepEqual(result.requiresUserAction, ['plugin:browser'])
  assert.deepEqual(result.preparedTools, [])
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
            defaultEnabled: false,
            requiresExplicitEnable: true,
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

  assert.deepEqual(result.disabledCapabilities.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ].sort())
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
