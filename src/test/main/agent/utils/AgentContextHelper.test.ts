import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ToolContextBuilder } from '../../../../main/agent/context/ToolContext'
import type { ToolExecutionApi } from '../../../../main/tools/ToolTypes'
import type { SystemPermissionConfig } from '../../../../shared/types'

Reflect.set(globalThis, 'Log', {
  tag: (scope: string) => ({
    scope,
    debug: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    error: () => undefined,
  }),
})

function createToolContext(permissions: SystemPermissionConfig, execution?: ToolExecutionApi) {
  const helper = new ToolContextBuilder({
    listAvailable: () => [],
    listCategories: () => [],
  } as never)

  return helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    permissions,
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as never,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as never,
    },
    memoryDomainService: {} as never,
    knowledgeDomainService: {} as never,
    disabledToolNames: [],
    systemDomainService: {} as never,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
    } as never,
    workspaceDomainService: {} as never,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as never,
    execution,
    query: async () => '',
  })
}

test('full access only auto-approves confirmations', async () => {
  let askedUser = false
  const context = createToolContext(
    {
      allowFullAccess: true,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    {
      executionId: 'execution-1',
      awaitConfirmation: async () => {
        throw new Error('confirmation should be auto-approved')
      },
      awaitConfirmationDecision: async () => {
        throw new Error('confirmation decision should be auto-approved')
      },
      awaitUserInput: async () => {
        askedUser = true
        return 'user answer'
      },
    } as unknown as ToolExecutionApi
  )

  await context.execution?.awaitConfirmation('dangerous action')
  assert.deepEqual(await context.execution?.awaitConfirmationDecision('dangerous action'), {
    approved: true,
    message: null,
    autoApproved: true,
  })
  assert.equal(await context.execution?.awaitUserInput('actual question'), 'user answer')
  assert.equal(askedUser, true)
  assert.equal(context.system.canRefreshShellEnvironment(), true)
  assert.equal(context.system.canStartBackgroundCommands(), true)
})

test('full access does not auto-approve manual confirmation decisions', async () => {
  let manualConfirmationMessage: Nullable<string> = null
  const context = createToolContext(
    {
      allowFullAccess: true,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async (message: string) => {
        manualConfirmationMessage = message
        return { approved: true, message: null }
      },
      awaitUserInput: async () => '',
    } as unknown as ToolExecutionApi
  )

  const decision = await context.execution?.awaitConfirmationDecision(
    'dev-only confirmation',
    undefined,
    { requireManualApproval: true }
  )

  assert.deepEqual(decision, { approved: true, message: null })
  assert.equal(manualConfirmationMessage, 'dev-only confirmation')
})

test('workspace root admission returns an auto-approval notice when full access is enabled', async () => {
  const helper = new ToolContextBuilder({
    listAvailable: () => [],
    listCategories: () => [],
  } as never)
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    permissions: {
      allowFullAccess: true,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as never,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as never,
    },
    memoryDomainService: {} as never,
    knowledgeDomainService: {} as never,
    disabledToolNames: [],
    systemDomainService: {} as never,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => false,
      hasWorkspaceSwitchAuthorization: () => false,
      setActiveRoot: () => calls.push('set-active'),
    } as never,
    workspaceDomainService: {} as never,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as never,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => {
        throw new Error('full access should auto-approve workspace admission')
      },
      awaitUserInput: async () => '',
    } as unknown as ToolExecutionApi,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-b', '继续使用 repo-b', {
    action: 'add',
  })

  assert.equal(decision.approved, true)
  assert.equal(decision.autoApproved, true)
  assert.equal(decision.switched, true)
  assert.equal(decision.workspaceAutoApprovalNotice?.path, '/repo-b')
  assert.match(decision.workspaceAutoApprovalNotice?.message ?? '', /全局自动批准/)
  assert.deepEqual(calls, ['set-active'])
})

test('shell refresh and background commands are always allowed', () => {
  const context = createToolContext({
    allowFullAccess: false,
    allowShellEnvironmentRefresh: false,
    allowBackgroundCommandStart: false,
  })

  assert.equal(context.system.canRefreshShellEnvironment(), true)
  assert.equal(context.system.canStartBackgroundCommands(), true)
})

test('explicit cwd mutation enters the target workspace before running', async () => {
  const helper = new ToolContextBuilder({
    listAvailable: () => [],
    listCategories: () => [],
  } as never)
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    permissions: {
      allowFullAccess: false,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as never,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as never,
    },
    memoryDomainService: {} as never,
    knowledgeDomainService: {} as never,
    disabledToolNames: [],
    systemDomainService: {} as never,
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
    } as never,
    workspaceDomainService: {} as never,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as never,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => ({ approved: true, message: null }),
      awaitUserInput: async () => {
        throw new Error('mutation authorization scope should not be requested')
      },
    } as unknown as ToolExecutionApi,
    query: async () => '',
  })

  const decision = await context.workspace.prepareMutationWorkspace({
    cwd: '/repo-b',
    operation: '编辑文件',
  })

  assert.equal(decision.approved, true)
  assert.equal(decision.rootPath, '/repo-b')
  assert.equal(decision.switched, true)
  assert.equal(decision.authorizationScope, 'workspace')
  assert.deepEqual(calls, ['set-active'])
  assert.match(decision.message, /已进入目标工作区/)
})

test('explicit cwd mutation ignores legacy single-operation scope', async () => {
  const helper = new ToolContextBuilder({
    listAvailable: () => [],
    listCategories: () => [],
  } as never)
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    permissions: {
      allowFullAccess: false,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as never,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as never,
    },
    memoryDomainService: {} as never,
    knowledgeDomainService: {} as never,
    disabledToolNames: [],
    systemDomainService: {} as never,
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
    } as never,
    workspaceDomainService: {} as never,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as never,
    execution: {
      executionId: 'execution-1',
      awaitConfirmation: async () => undefined,
      awaitConfirmationDecision: async () => ({ approved: true, message: null }),
      awaitUserInput: async () => {
        throw new Error('single-operation mutation scope should not be requested')
      },
    } as unknown as ToolExecutionApi,
    query: async () => '',
  })

  const decision = await context.workspace.prepareMutationWorkspace({
    cwd: '/repo-b',
    operation: '运行可能修改文件的命令',
    allowOperationScope: true,
  })

  assert.equal(decision.approved, true)
  assert.equal(decision.authorizationScope, 'workspace')
  assert.equal(decision.switched, true)
  assert.deepEqual(calls, ['set-active'])
  assert.match(decision.message, /已进入目标工作区/)
})

test('workspace switch to an authorized existing root switches directly', async () => {
  const helper = new ToolContextBuilder({
    listAvailable: () => [],
    listCategories: () => [],
  } as never)
  const calls: string[] = []
  const context = helper.buildToolContext({
    abortController: new AbortController(),
    config: {
      grantedPermissions: [],
      windowId: 1,
      sessionId: 'session-1',
      locale: 'zh-CN',
    },
    permissions: {
      allowFullAccess: true,
      allowShellEnvironmentRefresh: false,
      allowBackgroundCommandStart: false,
    },
    codingSession: {
      getEnabledToolCategories: () => [],
      hasToolCategoryAccess: () => true,
      hasPromptFeatureAccess: () => true,
    } as never,
    roleState: {
      getAllowedToolNames: () => [],
      getEnabledToolCategories: () => [],
      getResolution: () =>
        ({
          id: 'solo-agent',
          label: 'Single model agent',
          description: '',
          nextAllowedRoles: [],
        }) as never,
    },
    memoryDomainService: {} as never,
    knowledgeDomainService: {} as never,
    disabledToolNames: [],
    systemDomainService: {} as never,
    workspaceRootService: {
      isBrowserModeActive: () => false,
      getBrowserSiteContext: () => null,
      hasActiveProjectRoot: () => true,
      resolveWorkspaceRootPath: () => '/repo-b',
      getActiveRootPath: () => '/repo-a',
      isWorkspaceRootRegistered: () => true,
      hasWorkspaceSwitchAuthorization: () => true,
      hasUserRoot: () => true,
      setActiveRoot: () => calls.push('set-active'),
    } as never,
    workspaceDomainService: {} as never,
    workspaceKernelRegistry: {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as never,
    query: async () => '',
  })

  const decision = await context.workspace.prepareWorkspaceSwitch('/repo-b', '继续使用 repo-b', {
    action: 'switch',
  })

  assert.equal(decision.approved, true)
  assert.equal(decision.deferred, false)
  assert.equal(decision.switched, true)
  assert.equal(decision.workspaceSwitchSuggestion ?? null, null)
  assert.deepEqual(calls, ['set-active'])
})
