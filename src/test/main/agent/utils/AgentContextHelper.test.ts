/**
 * @test-meta
 * title: 智能体上下文辅助逻辑
 * summary: 主进程 · 智能体：验证智能体上下文辅助逻辑的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { CodingSessionTracker } from '../../../../main/agent/CodingSessionTracker'
import { ToolContextBuilder } from '../../../../main/agent/context/ToolContext'
import type { ToolExecutionApi } from '../../../../main/tools/ToolTypes'

Reflect.set(globalThis, 'Log', {
  tag: (scope: string) => ({
    scope,
    debug: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    error: () => undefined,
  }),
})

const fakeActiveContextStore = {
  listActive: () => [],
  upsert: () => {
    throw new Error('Unexpected active context upsert in this test')
  },
  archive: () => {
    throw new Error('Unexpected active context archive in this test')
  },
  assessGovernance: () => ({
    allowed: true,
    reason: null,
    warnings: [],
  }),
} as unknown as ConstructorParameters<typeof ToolContextBuilder>[1]

const fakePayloadStore = {
  loadSessionPayloads: async (sessionId: string) => ({
    sessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  }),
  saveSessionPayloads: async () => undefined,
} as unknown as ConstructorParameters<typeof ToolContextBuilder>[2]

const fakeContextRetrievalService = {
  searchConversationHistory: async () => {
    throw new Error('Unexpected conversation history search in this test')
  },
  readEvidence: async () => {
    throw new Error('Unexpected evidence read in this test')
  },
  readToolPayload: async () => {
    throw new Error('Unexpected tool payload read in this test')
  },
  retrieveContextPayload: async () => {
    throw new Error('Unexpected context payload retrieval in this test')
  },
  searchTerminalOutput: async () => {
    throw new Error('Unexpected terminal output search in this test')
  },
} as unknown as ConstructorParameters<typeof ToolContextBuilder>[3]

function createToolContextBuilder(): ToolContextBuilder {
  return new ToolContextBuilder(
    {
      listAvailable: () => [],
      listCategories: () => [],
      getOverviewWithDisabledTools: () => [],
    } as any,
    fakeActiveContextStore,
    fakePayloadStore,
    fakeContextRetrievalService
  )
}

type TestPermissionConfirmationMode = 'standard-open' | 'never-ask' | 'ask-every-time'

function createToolContext(
  permissionConfirmationMode: TestPermissionConfirmationMode,
  execution?: ToolExecutionApi,
  configOverrides: Record<string, unknown> = {},
  extraContextArgs: Record<string, unknown> = {}
) {
  const helper = createToolContextBuilder()

  return helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
      permissionConfirmationMode,
      ...configOverrides,
    } as any,
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution,
    query: async () => '',
    ...extraContextArgs,
  } as any)
}

test('ToolContext enters planning mode only for explicit plan prompt feature', () => {
  const normalContext = createToolContext('standard-open')
  const planningContext = createToolContext('standard-open', undefined, {
    promptFeatures: ['plan'],
  })

  assert.equal(normalContext.planningMode, false)
  assert.equal(planningContext.planningMode, true)
})

test('ToolContext forwards workspace crew control hook when provided', () => {
  const workspaceCrew = {
    isPrincipal: () => true,
    delegate: async () => {
      throw new Error('Unexpected workspace crew delegate in this test')
    },
  }

  const context = createToolContext('standard-open', undefined, {}, { workspaceCrew })

  assert.equal(context.workspaceCrew, workspaceCrew)
  assert.equal(createToolContext('standard-open').workspaceCrew, undefined)
})

test('ToolContext scopes memory queries to the active session', async () => {
  const receivedOptions: unknown[] = []
  const memoryDomainService = {
    listMemories: async (options: unknown) => {
      receivedOptions.push(options)
      return []
    },
    searchMemories: async (_query: string, options: unknown) => {
      receivedOptions.push(options)
      return []
    },
  }
  const sessionLineage = {
    sessionId: 'session-1',
    activeBranchId: 'branch-main',
    visibleBranchIds: ['branch-main'],
  }
  const context = createToolContext(
    'standard-open',
    undefined,
    {
      sessionLineage,
    },
    {
      memoryDomainService,
    }
  )

  await context.memory.listMemories({ limit: 3 })
  await context.memory.searchMemories('alpha', { limit: 4 })

  // 空间作用域：注入当前空间派生的 scope（无 space 声明 + 无项目根 → system 池）。
  assert.deepEqual(receivedOptions, [
    {
      limit: 3,
      sessionLineage,
      scope: 'system',
    },
    {
      limit: 4,
      sessionLineage,
      scope: 'system',
    },
  ])
})

test('memory-manager surface recalls all memories without a scope filter', async () => {
  const receivedOptions: unknown[] = []
  const memoryDomainService = {
    listMemories: async (options: unknown) => {
      receivedOptions.push(options)
      return []
    },
    searchMemories: async (_query: string, options: unknown) => {
      receivedOptions.push(options)
      return []
    },
  }
  const context = createToolContext(
    'standard-open',
    undefined,
    { developerContext: 'memory-manager' },
    { memoryDomainService }
  )

  await context.memory.listMemories({ limit: 3 })
  await context.memory.searchMemories('alpha', { limit: 4 })

  // 管理透镜：不注入 scope，跨所有空间可见。
  assert.deepEqual(receivedOptions, [{ limit: 3 }, { limit: 4 }])
})

test('memory-manager surface bound to a folder scopes recall to its member sessions', async () => {
  const receivedOptions: unknown[] = []
  const memoryDomainService = {
    listMemories: async (options: unknown) => {
      receivedOptions.push(options)
      return []
    },
    searchMemories: async (_query: string, options: unknown) => {
      receivedOptions.push(options)
      return []
    },
  }
  const context = createToolContext(
    'standard-open',
    undefined,
    { developerContext: 'memory-manager', memoryFolderSessionIds: ['member-1', 'member-2'] },
    { memoryDomainService }
  )

  await context.memory.listMemories({ limit: 3 })

  // 绑定文件夹的管理透镜：注入 sourceSessionIds，限到本文件夹产出 + 全局。
  assert.deepEqual(receivedOptions, [{ limit: 3, sourceSessionIds: ['member-1', 'member-2'] }])
})

test('ToolContext scopes conversation retrieval by execution id', async () => {
  const receivedInputs: unknown[] = []
  const contextRetrievalService = {
    searchConversationHistory: async (input: unknown) => {
      receivedInputs.push(input)
      return {} as any
    },
    readEvidence: async (input: unknown) => {
      receivedInputs.push(input)
      return {} as any
    },
    readToolPayload: async (input: unknown) => {
      receivedInputs.push(input)
      return {} as any
    },
    retrieveContextPayload: async (input: unknown) => {
      receivedInputs.push(input)
      return {} as any
    },
    searchTerminalOutput: async (input: unknown) => {
      receivedInputs.push(input)
      return {} as any
    },
  }
  const context = createToolContext(
    'standard-open',
    { executionId: 'execution-1' } as any,
    {},
    {
      contextRetrievalService,
    }
  )

  await context.conversation?.searchConversationHistory({ query: 'alpha' } as any)
  await context.conversation?.readEvidence({ evidenceId: 'evidence-1' } as any)
  await context.conversation?.readToolPayload({ toolCallId: 'tool-1' } as any)
  await context.conversation?.retrieveContextPayload({ handleId: 'message:0' } as any)
  await context.conversation?.searchTerminalOutput({ query: 'alpha logs' } as any)

  // member=session：检索请求不再携带 workspaceContextId，按 execution id 划 retrieval scope。
  assert.deepEqual(
    receivedInputs.map((input) => (input as { retrievalScopeId?: string }).retrievalScopeId),
    ['execution-1', 'execution-1', 'execution-1', 'execution-1', 'execution-1']
  )
})

test('browser context switches tool categories into and out of browser mode', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker([
    'general',
    'system-control',
    'workspace-inspect',
    'workspace-edit',
  ])
  let browserContext: Nullable<{ url: string; workspaceRoot: string }> = null

  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => !!browserContext,
      getBrowserSiteContext: () => browserContext,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
      enterBrowserSiteContext: (_sessionId: string, url: string) => {
        browserContext = { url, workspaceRoot: '/tmp/browser-workspace' }
        return browserContext
      },
      clearBrowserSiteContext: () => {
        browserContext = null
      },
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    browserRuntime: {
      closeSession: async () => undefined,
    } as any,
    query: async () => '',
  })

  await context.browser.enterSite('https://example.com')

  assert.equal(tracker.hasToolCategoryAccess('browser'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)

  await context.browser.leaveSite()

  assert.equal(tracker.hasToolCategoryAccess('browser'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-execute'), true)
  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)
})

test('standard-open mode does not auto-approve high-risk confirmations', async () => {
  const calls: string[] = []
  let askedUser = false
  const context = createToolContext(
    'standard-open',
    {
      executionId: 'execution-1',
      awaitConfirmation: async () => {
        calls.push('confirm:dangerous action')
      },
      awaitConfirmationDecision: async () => {
        calls.push('decision:dangerous action')
        return { approved: false, message: 'needs confirmation' }
      },
      awaitUserInput: async () => {
        askedUser = true
        return 'user answer'
      },
    } as any
  )

  await context.execution?.awaitConfirmation('dangerous action', undefined, { approvalRisk: 'high' })
  assert.deepEqual(
    await context.execution?.awaitConfirmationDecision('dangerous action', undefined, {
      approvalRisk: 'high',
    }),
    {
      approved: false,
      message: 'needs confirmation',
    }
  )
  assert.deepEqual(calls, ['confirm:dangerous action', 'decision:dangerous action'])
  assert.equal(await context.execution?.awaitUserInput('actual question'), 'user answer')
  assert.equal(askedUser, true)
  assert.equal(context.system.canRefreshShellEnvironment(), true)
  assert.equal(context.system.canStartBackgroundCommands(), true)
})

test('ToolContext records only visible confirmation cards in session telemetry', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async (message: string) => {
        calls.push(`confirm:${message}`)
      },
      awaitConfirmationDecision: async (message: string) => {
        calls.push(`decision:${message}`)
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  await context.execution?.awaitConfirmation('safe action', undefined, { approvalRisk: 'low' })
  await context.execution?.awaitConfirmation('dangerous action', undefined, {
    approvalRisk: 'high',
  })
  await context.execution?.awaitConfirmationDecision('manual decision', undefined, {
    requireManualApproval: true,
  })

  assert.deepEqual(calls, ['confirm:dangerous action', 'decision:manual decision'])
  assert.equal(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession, 2)
})

test('ToolContext ask-every-time mode confirms low-risk actions', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
      permissionConfirmationMode: 'ask-every-time',
    } as any,
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async (message: string) => {
        calls.push(`confirm:${message}`)
      },
      awaitConfirmationDecision: async (message: string) => {
        calls.push(`decision:${message}`)
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  await context.execution?.awaitConfirmation('safe action', undefined, { approvalRisk: 'low' })

  assert.deepEqual(calls, ['confirm:safe action'])
  assert.equal(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession, 1)
})

test('ToolContext requireManualApproval is never auto-approved, even in never-ask mode', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
      permissionConfirmationMode: 'never-ask',
    } as any,
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async (message: string) => {
        calls.push(`confirm:${message}`)
      },
      awaitConfirmationDecision: async (message: string) => {
        calls.push(`decision:${message}`)
        return { approved: false, message: 'user rejected' }
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  await context.execution?.awaitConfirmation('dangerous action', undefined, {
    approvalRisk: 'high',
    requireManualApproval: true,
  })
  const decision = await context.execution?.awaitConfirmationDecision(
    'manual gate',
    undefined,
    { approvalRisk: 'high', requireManualApproval: true }
  )

  // requireManualApproval 的硬门禁即便在 never-ask 下也不自动放行：底层确认被真正调用，拒绝结果透传。
  assert.deepEqual(calls, ['confirm:dangerous action', 'decision:manual gate'])
  assert.deepEqual(decision, { approved: false, message: 'user rejected' })
  assert.ok(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession >= 1)
})

test('ToolContext remembers approved confirmation risk scopes within the session', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async (message: string) => {
        calls.push(`confirm:${message}`)
      },
      awaitConfirmationDecision: async (message: string) => {
        calls.push(`decision:${message}`)
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  const first = await context.execution?.awaitConfirmationDecision(
    'dangerous command',
    undefined,
    { approvalRisk: 'high', riskScope: 'command:dangerous' } as any
  )
  const second = await context.execution?.awaitConfirmationDecision(
    'another dangerous command',
    undefined,
    { approvalRisk: 'high', riskScope: 'command:dangerous' } as any
  )
  await context.execution?.awaitConfirmation('same class dangerous command', undefined, {
    approvalRisk: 'high',
    riskScope: 'command:dangerous',
  } as any)

  assert.deepEqual(first, { approved: true, message: null })
  assert.deepEqual(second, {
    approved: true,
    message: null,
    autoApproved: true,
  })
  assert.deepEqual(calls, ['decision:dangerous command'])
  assert.equal(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession, 1)
})

test('ToolContext coalesces concurrent confirmation decisions with the same risk scope', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  let resolveDecision: (decision: { approved: boolean; message: Nullable<string> }) => void = () => {
    throw new Error('pending decision resolver was not initialized')
  }
  const pendingDecision = new Promise<{ approved: boolean; message: Nullable<string> }>((resolve) => {
    resolveDecision = resolve
  })
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async (message: string) => {
        calls.push(message)
        return pendingDecision
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  const first = context.execution!.awaitConfirmationDecision('dangerous command one', undefined, {
    approvalRisk: 'high',
    riskScope: 'command:dangerous',
  } as any)
  const second = context.execution!.awaitConfirmationDecision('dangerous command two', undefined, {
    approvalRisk: 'high',
    riskScope: 'command:dangerous',
  } as any)

  await Promise.resolve()
  assert.deepEqual(calls, ['dangerous command one'])
  assert.equal(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession, 1)

  resolveDecision({ approved: true, message: null })
  assert.deepEqual(await Promise.all([first, second]), [
    { approved: true, message: null },
    { approved: true, message: null },
  ])
})

test('ToolContext does not let remembered risk scopes bypass manual confirmations', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker(['general'])
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async (message: string) => {
        calls.push(message)
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  await context.execution?.awaitConfirmationDecision('remember scope', undefined, {
    approvalRisk: 'high',
    riskScope: 'command:dangerous',
  } as any)
  const manual = await context.execution?.awaitConfirmationDecision('manual gate', undefined, {
    approvalRisk: 'high',
    requireManualApproval: true,
    riskScope: 'command:dangerous',
  } as any)

  assert.deepEqual(manual, { approved: true, message: null })
  assert.deepEqual(calls, ['remember scope', 'manual gate'])
  assert.equal(tracker.getToolLayerTelemetryMetrics().confirmCardsPerSession, 2)
})

test('system runCommand defaults to the host execution sandbox cwd', async () => {
  const helper = createToolContextBuilder()
  const calls: Array<{ command: string; options: any; allowDangerous?: boolean }> = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {
      runCommand: async (command: string, options: any, allowDangerous?: boolean) => {
        calls.push({ command, options, allowDangerous })
        return { command, cwd: options.cwd, success: true }
      },
    } as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => false,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    hostSandbox: {
      current: {
        id: 'host-sandbox-1',
        root: '/tmp/host-sandbox-1',
        sessionId: 'session-1',
        ownerExecutionId: 'execution-1',
        ownerAgentId: null,
        ownerTaskId: null,
        parentSandboxId: null,
        createdAt: 1,
      },
      createChildSandbox: async () => {
        throw new Error('unexpected child sandbox')
      },
      cleanupSandbox: async () => undefined,
    },
    query: async () => '',
  })

  await context.system.runCommand('pwd', { timeoutMs: 1000 }, true)
  await context.system.runCommand('pwd', { cwd: '/tmp/explicit', timeoutMs: 1000 }, false)

  assert.equal(calls[0]?.options.cwd, '/tmp/host-sandbox-1')
  assert.equal(calls[0]?.options.sessionId, 'session-1')
  assert.equal(calls[0]?.allowDangerous, true)
  assert.equal(calls[1]?.options.cwd, '/tmp/explicit')
})

test('ToolContext catalog-scope category listing exposes the full tool catalog', () => {
  const calls: Array<{ method: string; allowList?: string[] }> = []
  const helper = new ToolContextBuilder(
    {
      listAvailable: (_ctx: unknown, allowList?: string[]) => {
        calls.push({ method: 'listAvailable', allowList })
        return []
      },
      listCategories: (_ctx: unknown, allowList?: string[]) => {
        calls.push({ method: 'listCategories', allowList })
        return []
      },
      getOverviewWithDisabledTools: () => [
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'ws_read',
              description: '读取工作区文件内容。',
              permissions: ['fs:read'],
              categoryId: 'workspace-inspect',
              systemEnabled: true,
            },
          ],
        },
      ],
    } as any,
    fakeActiveContextStore,
    fakePayloadStore,
    fakeContextRetrievalService
  )

  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => ['general'],
      hasToolCategoryAccess: (categoryId: string) => categoryId === 'general',
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => ['tool_map'],
      getEnabledToolCategories: () => ['general'],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => false,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    query: async () => '',
  })

  assert.deepEqual(
    context.listToolCategories('catalog').flatMap((entry) => entry.tools.map((tool) => tool.name)),
    ['ws_read']
  )
  assert.deepEqual(calls, [])

  context.listToolCategories('all')
  assert.deepEqual(calls, [{ method: 'listCategories', allowList: undefined }])

  context.listToolCategories('enabled')
  assert.deepEqual(calls, [
    { method: 'listCategories', allowList: undefined },
    { method: 'listCategories', allowList: ['tool_map'] },
  ])
})

test('ToolContext all-scope category listing is not narrowed by the current visible allow-list', () => {
  const calls: Array<{ method: string; allowList?: string[] }> = []
  const helper = new ToolContextBuilder(
    {
      listAvailable: (_ctx: unknown, allowList?: string[]) => {
        calls.push({ method: 'listAvailable', allowList })
        return []
      },
      listCategories: (_ctx: unknown, allowList?: string[]) => {
        calls.push({ method: 'listCategories', allowList })
        return []
      },
      getOverviewWithDisabledTools: () => [],
    } as any,
    fakeActiveContextStore,
    fakePayloadStore,
    fakeContextRetrievalService
  )

  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => ['general', 'workspace-inspect'],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => ['tool_map'],
      getEnabledToolCategories: () => ['general'],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => null,
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    query: async () => '',
  })

  context.listToolCategories('all')
  assert.deepEqual(calls, [{ method: 'listCategories', allowList: undefined }])
})

test('ToolContext active context defaults to the current project root without overriding session scope', async () => {
  const calls: Array<{ method: string; payload: unknown }> = []
  const helper = new ToolContextBuilder(
    {
      listAvailable: () => [],
      listCategories: () => [],
      getOverviewWithDisabledTools: () => [],
    } as any,
    {
      listActive: async (_sessionId: string, options: unknown) => {
        calls.push({ method: 'listActive', payload: options })
        return []
      },
      upsert: async (_sessionId: string, input: any) => {
        calls.push({ method: 'upsert', payload: input })
        return {
          id: input.id ?? 'artifact-1',
          kind: input.kind,
          scope: input.scope ?? 'session',
          status: input.status ?? 'active',
          sessionId: 'session-1',
          workspaceRoot: input.workspaceRoot ?? null,
          title: input.title,
          content: input.content,
          metadata: input.metadata ?? {},
          createdAt: 1,
          updatedAt: 1,
        }
      },
      archive: async (_sessionId: string, filter: unknown) => {
        calls.push({ method: 'archive', payload: filter })
        return []
      },
      assessGovernance: async (_sessionId: string, options: unknown) => {
        calls.push({ method: 'assessGovernance', payload: options })
        return {
          sessionId: 'session-1',
          generatedAt: 1,
          activeCount: 0,
          completedCount: 0,
          archivedCount: 0,
          maxActiveArtifacts: 12,
          suggestions: [],
          summary: '',
        }
      },
    } as any,
    fakePayloadStore,
    fakeContextRetrievalService
  )
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => '/repo/alpha',
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    query: async () => '',
  } as any)

  await context.activeContext.listActiveContextArtifacts({ status: 'active' })
  await context.activeContext.upsertActiveContextArtifact({
    kind: 'plan',
    scope: 'workspace',
    title: 'Alpha plan',
    content: 'Only for alpha',
  })
  await context.activeContext.upsertActiveContextArtifact({
    kind: 'requirement',
    scope: 'session',
    title: 'Session directive',
    content: 'Applies to the whole session',
  })
  await context.activeContext.assessActiveContextGovernance()
  await context.activeContext.archiveActiveContextArtifacts({ ids: ['session-directive'] })

  assert.deepEqual(calls, [
    {
      method: 'listActive',
      payload: {
        status: 'active',
        workspaceRoot: '/repo/alpha',
      },
    },
    {
      method: 'upsert',
      payload: {
        kind: 'plan',
        scope: 'workspace',
        title: 'Alpha plan',
        content: 'Only for alpha',
        workspaceRoot: '/repo/alpha',
      },
    },
    {
      method: 'upsert',
      payload: {
        kind: 'requirement',
        scope: 'session',
        title: 'Session directive',
        content: 'Applies to the whole session',
      },
    },
    {
      method: 'assessGovernance',
      payload: {
        workspaceRoot: '/repo/alpha',
      },
    },
    {
      method: 'archive',
      payload: {
        ids: ['session-directive'],
      },
    },
  ])
})

test('standard-open mode does not auto-approve manual confirmation decisions', async () => {
  let manualConfirmationMessage: Nullable<string> = null
  const context = createToolContext(
    'standard-open',
    {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async (message: string) => {
        manualConfirmationMessage = message
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as any
  )

  const decision = await context.execution?.awaitConfirmationDecision(
    'dev-only confirmation',
    undefined,
    { requireManualApproval: true }
  )

  assert.deepEqual(decision, { approved: true, message: null })
  assert.equal(manualConfirmationMessage, 'dev-only confirmation')
})

test('standard-open mode does not auto-approve unclassified confirmation decisions', async () => {
  const calls: string[] = []
  const context = createToolContext(
    'standard-open',
    {
      executionId: 'execution-1',
      awaitConfirmation: async (message: string) => {
        calls.push(`confirm:${message}`)
      },
      awaitConfirmationDecision: async (message: string) => {
        calls.push(`decision:${message}`)
        return { approved: false, message: 'needs explicit risk classification' }
      },
      awaitUserInput: async () => '',
    } as any
  )

  await context.execution?.awaitConfirmation('unclassified action', undefined)
  const decision = await context.execution?.awaitConfirmationDecision(
    'unclassified decision',
    undefined
  )

  assert.deepEqual(calls, [
    'confirm:unclassified action',
    'decision:unclassified decision',
  ])
  assert.deepEqual(decision, {
    approved: false,
    message: 'needs explicit risk classification',
  })
})

test('workspace root admission (action=add) only registers the root and never activates/switches', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => false,
      hasWorkspaceSwitchAuthorization: () => false,
      isPathInSystemWorkspace: () => false,
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => {
        throw new Error('workspace admission should not require a confirmation card')
      },
      awaitUserInput: async () => '',
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-b', '继续使用 repo-b')

  // 只登记 root：approved（无需确认卡），但绝不激活/切换——不调 setActiveRoot。
  assert.equal(decision.approved, true)
  assert.equal(decision.switched, false)
  assert.equal(decision.workspaceAutoApprovalNotice ?? null, null)
  assert.deepEqual(calls, [])
})

test('shell refresh and background commands are always allowed', () => {
  const context = createToolContext('standard-open')

  assert.equal(context.system.canRefreshShellEnvironment(), true)
  assert.equal(context.system.canStartBackgroundCommands(), true)
})

test('explicit cwd mutation into a non-active workspace requests a switch instead of entering', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceAuthorizationRootPath: () => '/repo-b',
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => true,
      hasWorkspaceSwitchAuthorization: () => false,
      hasWorkspaceMutationAuthorization: () => false,
      grantWorkspaceSwitchAuthorization: () => calls.push('grant-switch'),
      grantWorkspaceMutationAuthorization: () => calls.push('grant-mutation'),
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => ({ approved: true, message: null }),
      awaitUserInput: async () => {
        throw new Error('mutation authorization scope should not be requested')
      },
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareMutationWorkspace({
    cwd: '/repo-b',
    operation: '编辑文件',
  })

  // 系统不再支持 agent 切换工作区：进入非激活工作区直接拒绝，引导改用子 agent，绝不 set-active。
  assert.equal(decision.approved, false)
  assert.equal(decision.rootPath, '/repo-b')
  assert.equal(decision.switched, false)
  assert.equal(decision.authorizationScope, 'workspace')
  assert.deepEqual(calls, [])
  assert.match(decision.message, /dispatch_agent|子 agent|手动切换/)
})

test('explicit cwd mutation into a non-active workspace stays workspace-scoped but requires approval', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceAuthorizationRootPath: () => '/repo-b',
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => true,
      hasWorkspaceSwitchAuthorization: () => false,
      hasWorkspaceMutationAuthorization: () => false,
      grantWorkspaceSwitchAuthorization: () => calls.push('grant-switch'),
      grantWorkspaceMutationAuthorization: () => calls.push('grant-mutation'),
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => ({ approved: true, message: null }),
      awaitUserInput: async () => {
        throw new Error('single-operation mutation scope should not be requested')
      },
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareMutationWorkspace({
    cwd: '/repo-b',
    operation: '运行可能修改文件的命令',
  })

  assert.equal(decision.approved, false)
  assert.equal(decision.authorizationScope, 'workspace')
  assert.equal(decision.switched, false)
  assert.deepEqual(calls, [])
  assert.match(decision.message, /dispatch_agent|子 agent|手动切换/)
})

test('prepareWorkspaceSwitch only registers the root without a confirmation channel', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => false,
      hasWorkspaceSwitchAuthorization: () => false,
      isPathInSystemWorkspace: () => false,
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: undefined,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-b', '进入项目目录')

  // add-only 语义：登记 root 即 approved，无需确认通道，且绝不激活/切换（不 set-active）。
  assert.equal(decision.approved, true)
  assert.equal(decision.rootPath, '/repo-b')
  assert.equal(decision.switched, false)
  assert.deepEqual(calls, [])
})

test('sandbox execution root is treated as the active mutation workspace', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceAuthorizationRootPath: () => '/repo-sandbox',
      resolveWorkspaceRootPath: () => '/repo-sandbox',
      getActiveRootPath: () => '/repo',
      getExecutionRootPath: () => '/repo-sandbox',
      isWorkspaceRootRegistered: () => false,
      hasWorkspaceSwitchAuthorization: () => false,
      isPathInSystemWorkspace: () => false,
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => {
        throw new Error('sandbox mutation should not request confirmation')
      },
      awaitConfirmationDecision: async () => {
        throw new Error('sandbox mutation should not switch workspace')
      },
      awaitUserInput: async () => {
        throw new Error('sandbox mutation should not request input')
      },
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareMutationWorkspace({
    cwd: '/repo-sandbox',
    operation: '编辑文件',
  })

  assert.equal(decision.approved, true)
  assert.equal(decision.rootPath, '/repo-sandbox')
  assert.equal(decision.switched, false)
  assert.deepEqual(calls, [])
})

test('workspace switch out of browser isolation requests a foreground switch instead of exiting directly', async () => {
  const helper = createToolContextBuilder()
  const tracker = new CodingSessionTracker([
    'general',
    'workspace-inspect',
    'workspace-edit',
    'browser',
  ])
  tracker.enterBrowserToolMode('enter browser')
  let browserActive = true
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: tracker,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => browserActive,
      getBrowserSiteContext: () =>
        browserActive
          ? { url: 'https://example.com', workspaceRoot: '/tmp/browser-workspace' }
          : null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo',
      getActiveRootPath: () => '/repo',
      isWorkspaceRootRegistered: () => true,
      hasWorkspaceSwitchAuthorization: () => true,
      setActiveRoot: () => {
        calls.push('set-active')
        browserActive = false
      },
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo', '切回项目工作区')

  // add-only 语义：登记 root 即 approved，但绝不切换/退出浏览器隔离（不 set-active、不退浏览器模式）。
  assert.equal(decision.approved, true)
  assert.equal(decision.switched, false)
  assert.deepEqual(calls, [])
  assert.equal(browserActive, true)
  assert.equal(tracker.hasToolCategoryAccess('browser'), true)
})

test('prepareWorkspaceSwitch on an authorized existing root still only registers it', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => true,
      hasWorkspaceSwitchAuthorization: () => true,
      hasProjectRoot: () => true,
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-b', '继续使用 repo-b')

  // 即便目标根已注册/已授权，add-only 语义也只登记，不直接 set-active。
  assert.equal(decision.approved, true)
  assert.equal(decision.deferred, false)
  assert.equal(decision.switched, false)
  assert.deepEqual(calls, [])
})

test('workspace add of a new root registers it without switching or activating', async () => {
  const helper = createToolContextBuilder()
  const calls: string[] = []
  const confirmationMessages: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as any,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as any,
    },
    memoryDomainService: {} as any,
    knowledgeDomainService: {} as any,
    disabledToolNames: [],
    systemDomainService: {} as any,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-c',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => false,
      hasWorkspaceSwitchAuthorization: () => false,
      hasProjectRoot: () => true,
      isPathInSystemWorkspace: () => false,
      setActiveRoot: () => calls.push('set-active'),
    } as any,
    workspaceDomainService: {} as any,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    execution: {
      awaitConfirmationDecision: async (message: string) => {
        confirmationMessages.push(message)
        return { approved: false, message: 'should not ask' }
      },
    } as any,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-c', '继续使用 repo-c')

  // add-only：登记但不切换/激活；不调 setActiveRoot，不弹确认卡。
  assert.equal(decision.approved, true)
  assert.equal(decision.switched, false)
  assert.equal(decision.alreadyAuthorized, false)
  assert.deepEqual(calls, [])
  assert.deepEqual(confirmationMessages, [])
})
