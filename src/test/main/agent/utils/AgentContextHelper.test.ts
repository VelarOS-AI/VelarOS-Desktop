import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentContextHelper } from '../../../../main/agent/utils/AgentContextHelper'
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
  const helper = new AgentContextHelper({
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
          id: 'single-model-agent',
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
    } as never,
    workspaceDomainService: {} as never,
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
  })
  assert.equal(await context.execution?.awaitUserInput('actual question'), 'user answer')
  assert.equal(askedUser, true)
  assert.equal(context.system.canRefreshShellEnvironment(), false)
  assert.equal(context.system.canStartBackgroundCommands(), false)
})

test('independent system toggles still control their capabilities', () => {
  const context = createToolContext({
    allowFullAccess: false,
    allowShellEnvironmentRefresh: true,
    allowBackgroundCommandStart: true,
  })

  assert.equal(context.system.canRefreshShellEnvironment(), true)
  assert.equal(context.system.canStartBackgroundCommands(), true)
})
