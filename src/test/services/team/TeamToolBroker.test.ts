/**
 * @test-meta
 * title: 团队工具代理
 * summary: 服务 · 团队：验证团队工具代理的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AgentRoleResolution } from '../../../main/agent/AgentRoleEngine'
import type { BuildToolContextArgs } from '../../../main/agent/context/ToolContext'
import { ExecutionEventBus } from '../../../main/execution/Events'
import { ToolBroker } from '../../../main/execution/team/ToolBroker'
import type { ToolContext } from '../../../main/tools/ToolTypes'
import { DefaultChatConfig } from '../../../shared/constants/chat'
import { DefaultSystemConfig } from '../../../shared/constants/config'
import type {
  IntentEnvelope,
  PlanTaskNode,
  SystemConfig,
  TeamModelSelectionTrace,
} from '../../../shared/types'

function createNode(): PlanTaskNode {
  const contract = {
    inputs: ['修改目标文件'],
    expectedOutputs: ['改动摘要'],
    dependencies: [],
    artifactSchema: 'structured-task-result@v1',
    summaryPrompt: '输出节点摘要',
  }
  return {
    id: 'mutate',
    title: '实现修改',
    objective: '修改目标文件',
    kind: 'mutate',
    workerType: 'coder',
    dependsOn: [],
    allowedCapabilities: ['general', 'workspace-inspect', 'workspace-edit'],
    readScopes: ['workspace'],
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/packages/frontend',
    },
    repairWorkspaceTarget: null,
    artifactSchema: 'structured-task-result@v1',
    contract,
    retryPolicy: {
      maxAttempts: 1,
      replanOnFailure: false,
    },
    required: true,
  }
}

function createBrowserNode(): PlanTaskNode {
  const contract = {
    inputs: ['检查目标页面'],
    expectedOutputs: ['页面摘要'],
    dependencies: [],
    artifactSchema: 'structured-task-result@v1',
    summaryPrompt: '输出节点摘要',
  }
  return {
    id: 'browser-discover',
    title: '检查目标网站',
    objective: '检查目标页面',
    kind: 'discover',
    workerType: 'browser',
    dependsOn: [],
    allowedCapabilities: ['general', 'browser', 'memory', 'knowledge'],
    readScopes: ['conversation', 'browser', 'memory'],
    writeScope: 'browser',
    workspaceTarget: {
      kind: 'browser-site',
      browserUrl: 'https://example.com',
    },
    repairWorkspaceTarget: null,
    artifactSchema: 'structured-task-result@v1',
    contract,
    retryPolicy: {
      maxAttempts: 1,
      replanOnFailure: false,
    },
    required: true,
  }
}

function createSystemConfig(): SystemConfig {
  return {
    ...DefaultSystemConfig,
    autoVerificationMode: 'off',
  }
}

test('ToolBroker executes workers with isolated session and coding tracker', async () => {
  const node = createNode()
  const systemConfig: SystemConfig = {
    ...createSystemConfig(),
    teamMaxSteps: 52,
    providerRuntimeConfigs: [
      {
        provider: 'deepseek',
        enabled: true,
        apiKey: 'deepseek-key',
        baseURL: 'https://api.deepseek.com',
        defaultModel: 'deepseek-chat',
      },
    ],
  }
  const trace: TeamModelSelectionTrace = {
    category: 'writer',
    provider: 'openrouter',
    model: 'test-model',
    reason: 'test',
    timestamp: 1,
  }
  const forkedSessions: Array<[string, string, unknown]> = []
  let contextArgs: Nullable<BuildToolContextArgs> = null
  let queryContext: Nullable<ToolContext> = null
  let queryMaxSteps: Nullable<number> = null
  let borrowedSteps: Nullable<number> = null
  let routedSystemConfig: Nullable<SystemConfig> = null

  const broker = new ToolBroker(
    {
      query: async (
        _task: string,
        ctx: ToolContext,
        opts?: {
          maxSteps?: number
          onStep?: (turn: number) => void
          requestAdditionalSteps?: (usedSteps: number, maxSteps: number) => number
        }
      ) => {
        queryContext = ctx
        queryMaxSteps = opts?.maxSteps ?? null
        for (let turn = 1; turn <= (opts?.maxSteps ?? 0); turn += 1) {
          opts?.onStep?.(turn)
        }
        borrowedSteps = opts?.requestAdditionalSteps?.(opts?.maxSteps ?? 0, opts?.maxSteps ?? 0) ?? null
        ctx.codingSession.recordToolResult('velaros_workspace_apply_edit', {
          status: 'applied',
          transactionId: 'tx-1',
          changedFiles: ['src/worker.ts'],
        })
        return [
          'worker done',
          '<structured_task_result>',
          JSON.stringify({
            summary: 'structured worker summary',
            artifacts: [{ kind: 'note', label: 'handoff', value: 'ready for verify' }],
            openIssues: ['needs verification'],
            nextRecommendation: 'run tests',
            verificationStatus: 'passed',
          }),
          '</structured_task_result>',
        ].join('\n')
      },
    } as any,
    {
      buildToolContext: (args: BuildToolContextArgs) => {
        contextArgs = args
        return {
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
        } as any
      },
    } as any,
    {
      resolve: (): AgentRoleResolution => ({
        id: 'coder',
        label: '编码者',
        description: 'test role',
        workflowType: 'coding-task',
        systemPrompt: '',
        skillMarkdown: '',
        skillDescriptors: [],
        enabledToolCategories: [
          'general',
          'workspace-inspect',
          'workspace-edit',
          'workspace-execute',
        ],
        allowedTools: [
          'show_user_action_cards',
          'velaros_workspace_read',
          'velaros_workspace_apply_edit',
          'velaros_workspace_run_command',
        ],
        usesCodingContext: true,
        nextAllowedRoles: [],
        routeNote: 'test',
        contract: {
          id: 'coder',
          label: '编码者',
          description: 'test role',
          systemPrompt: '',
          skillMarkdown: '',
          toolNames: [],
          workspacePolicy: 'prefer',
          workflowTypes: ['coding-task'],
          responsibilities: [],
          expectedOutputKind: 'implementation',
        },
      }),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {
      forkSessionContext: (sourceSessionId: string, targetSessionId: string, options: unknown) => {
        forkedSessions.push([sourceSessionId, targetSessionId, options])
      },
      isBrowserModeActive: () => false,
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => '/repo',
      getSessionRootPath: () => '/session',
    } as any,
    {} as any,
    {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    {} as any,
    {
      resolve: (...args: [unknown, unknown, unknown, SystemConfig]) => {
        routedSystemConfig = args[3]

        return {
          runtimeOverride: {
            provider: 'openrouter',
            model: 'test-model',
            apiKey: '',
            baseURL: '',
          },
          trace,
        }
      },
      markSuccess: () => undefined,
      markFailure: () => undefined,
    } as any,
    {
      get systemConfig() {
        return systemConfig
      },
      get chatConfig() {
        return DefaultChatConfig
      },
    } as any,
    {
      names: [
        'show_user_action_cards',
        'velaros_workspace_read',
        'velaros_workspace_apply_edit',
        'velaros_workspace_run_command',
      ],
      getDescriptor: (toolName: string) => {
        const categoryIdByTool = {
          show_user_action_cards: 'general',
          velaros_workspace_read: 'workspace-inspect',
          velaros_workspace_apply_edit: 'workspace-edit',
          velaros_workspace_run_command: 'workspace-execute',
        } as const
        const categoryId = categoryIdByTool[toolName as keyof typeof categoryIdByTool]
        return categoryId ? { name: toolName, categoryId } : null
      },
    } as any,
    {} as any
  )

  const result = await broker.executeNode({
    node,
    instruction: 'do work',
    config: {
      provider: 'openrouter',
      model: 'test',
      apiKey: '',
      baseURL: '',
      sessionId: 'parent-session',
      grantedPermissions: ['fs:write', 'fs:read'],
      thinkingDepth: 'balanced',
    },
    intent: {
      workflowType: 'coding-task',
      riskLevel: 'medium',
      needsWorkspace: true,
      needsBrowser: false,
      expectedArtifact: 'code-change',
      requiresApproval: false,
      confidence: 0.9,
    } satisfies IntentEnvelope,
    executionApi: {} as any,
    events: ExecutionEventBus.noop(),
  })

  assert.deepEqual(forkedSessions, [
    [
      'parent-session',
      'parent-session::team-worker::mutate',
      { activeRootOverride: '/repo/packages/frontend' },
    ],
  ])
  const capturedContextArgs: BuildToolContextArgs = contextArgs as any
  const capturedQueryContext: ToolContext = queryContext as any
  const capturedRoutedSystemConfig: SystemConfig = routedSystemConfig as any
  assert.equal(capturedRoutedSystemConfig.providerRuntimeConfigs[0]?.provider, 'deepseek')
  assert.equal(queryMaxSteps, systemConfig.teamWorkerMaxSteps)
  assert.equal(borrowedSteps, 2)
  assert.equal(capturedContextArgs.config.sessionId, 'parent-session::team-worker::mutate')
  assert.equal(capturedContextArgs.config.browserSessionId, null)
  assert.equal(capturedQueryContext.sessionId, 'parent-session::team-worker::mutate')
  assert.equal(result.rawText, 'worker done')
  assert.equal(result.result.summary, 'structured worker summary')
  assert.equal(result.result.verificationStatus, 'passed')
  assert.deepEqual(result.result.openIssues, ['needs verification'])
  assert.equal(result.result.nextRecommendation, 'run tests')
  assert.ok(result.result.artifacts.some((artifact) => artifact.value === 'ready for verify'))
  assert.deepEqual(result.codingSnapshot.modifiedPaths, ['src/worker.ts'])
  assert.deepEqual(result.isolation, {
    nodeId: 'mutate',
    sessionId: 'parent-session::team-worker::mutate',
    roleId: 'coder',
    allowedToolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
    allowedTools: ['show_user_action_cards', 'velaros_workspace_read', 'velaros_workspace_apply_edit'],
    readScopes: ['workspace'],
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/packages/frontend',
    },
    modifiedPaths: ['src/worker.ts'],
    hasWorkspaceEdits: true,
    needsChangeInspection: true,
    needsVerificationCommand: true,
    verificationStatus: null,
    verificationFailure: null,
  })
})

test('ToolBroker executes browser workers with browser-only tool scope', async () => {
  const node = createBrowserNode()
  const systemConfig = createSystemConfig()
  const trace: TeamModelSelectionTrace = {
    category: 'browser',
    provider: 'openrouter',
    model: 'browser-model',
    reason: 'test',
    timestamp: 1,
  }
  const forkedSessions: Array<[string, string, unknown]> = []
  let contextArgs: Nullable<BuildToolContextArgs> = null
  const browserModeChecks: string[] = []

  const broker = new ToolBroker(
    {
      query: async () => 'browser done',
    } as any,
    {
      buildToolContext: (args: BuildToolContextArgs) => {
        contextArgs = args
        return {
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
        } as any
      },
    } as any,
    {
      resolve: (options: { lockedRoleId?: LooseOptional<string> }): AgentRoleResolution => ({
        id: options.lockedRoleId === 'browser' ? 'browser' : 'coder',
        label: '浏览器',
        description: 'test role',
        workflowType: 'system-task',
        systemPrompt: '',
        skillMarkdown: '',
        skillDescriptors: [],
        enabledToolCategories: ['general', 'browser', 'memory', 'knowledge'],
        allowedTools: [
          'show_user_action_cards',
          'enter_browser_site',
          'browser_inspect_page',
          'browser_write_file',
          'velaros_workspace_read',
        ],
        usesCodingContext: false,
        nextAllowedRoles: [],
        routeNote: 'test',
        contract: {
          id: 'browser',
          label: '浏览器',
          description: 'test role',
          systemPrompt: '',
          skillMarkdown: '',
          toolNames: [],
          workspacePolicy: 'ignore',
          workflowTypes: ['system-task'],
          responsibilities: [],
          expectedOutputKind: 'task-result',
        },
      }),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {
      forkSessionContext: (sourceSessionId: string, targetSessionId: string, options: unknown) => {
        forkedSessions.push([sourceSessionId, targetSessionId, options])
      },
      isBrowserModeActive: (sessionId: string) => {
        browserModeChecks.push(sessionId)
        return sessionId === 'parent-session'
      },
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => '/repo',
      getSessionRootPath: () => '/session',
    } as any,
    {} as any,
    {
      getOrCreate: async () => ({}) as any,
      get: () => ({}) as any,
      has: () => false,
      getBridge: () => undefined,
    } as any,
    {} as any,
    {
      resolve: () => ({
        runtimeOverride: {
          provider: 'openrouter',
          model: 'browser-model',
          apiKey: '',
          baseURL: '',
        },
        trace,
      }),
      markSuccess: () => undefined,
      markFailure: () => undefined,
    } as any,
    {
      get systemConfig() {
        return systemConfig
      },
      get chatConfig() {
        return DefaultChatConfig
      },
    } as any,
    {
      names: [
        'show_user_action_cards',
        'enter_browser_site',
        'browser_inspect_page',
        'browser_write_file',
        'velaros_workspace_read',
      ],
      getDescriptor: (toolName: string) => {
        const categoryIdByTool = {
          show_user_action_cards: 'general',
          enter_browser_site: 'browser',
          browser_inspect_page: 'browser',
          browser_write_file: 'browser',
          velaros_workspace_read: 'workspace-inspect',
        } as const
        const categoryId = categoryIdByTool[toolName as keyof typeof categoryIdByTool]
        return categoryId ? { name: toolName, categoryId } : null
      },
    } as any,
    {} as any
  )

  const result = await broker.executeNode({
    node,
    instruction: 'inspect site',
    config: {
      provider: 'openrouter',
      model: 'test',
      apiKey: '',
      baseURL: '',
      sessionId: 'parent-session',
      grantedPermissions: ['network', 'fs:write', 'fs:read'],
      thinkingDepth: 'balanced',
    },
    intent: {
      workflowType: 'architecture-task',
      riskLevel: 'medium',
      needsWorkspace: true,
      needsBrowser: true,
      expectedArtifact: 'plan',
      requiresApproval: false,
      confidence: 0.9,
    } satisfies IntentEnvelope,
    executionApi: {} as any,
    events: ExecutionEventBus.noop(),
  })

  assert.deepEqual(forkedSessions, [
    [
      'parent-session',
      'parent-session::team-worker::browser-discover',
      { activeRootOverride: null },
    ],
  ])
  const capturedContextArgs: BuildToolContextArgs = contextArgs as any
  assert.equal(
    capturedContextArgs.config.sessionId,
    'parent-session::team-worker::browser-discover'
  )
  assert.equal(capturedContextArgs.config.browserSessionId, 'parent-session')
  assert.ok(browserModeChecks.includes('parent-session'))
  assert.equal(capturedContextArgs.roleState.getResolution().id, 'browser')
  assert.deepEqual(result.isolation.allowedToolCategories, [
    'general',
    'browser',
    'memory',
    'knowledge',
  ])
  assert.deepEqual(result.isolation.allowedTools, [
    'show_user_action_cards',
    'enter_browser_site',
    'browser_inspect_page',
    'browser_write_file',
  ])
  assert.equal(result.isolation.allowedTools.includes('velaros_workspace_read'), false)
  assert.equal(result.isolation.writeScope, 'browser')
  assert.deepEqual(result.isolation.workspaceTarget, {
    kind: 'browser-site',
    browserUrl: 'https://example.com',
  })
})
