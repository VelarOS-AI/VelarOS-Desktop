import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { TeamPlanBuilder } from '@velaros/agent-runtime'

import { ExecutionEventBus } from '../../../main/execution/Events'
import { TeamExecutionService } from '../../../main/execution/team/Service'
import type { TeamWorkerExecutionResult } from '../../../main/execution/team/ToolBroker'
import type {
  AgentConfig,
  ExecutionRecord,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  StructuredTaskResult,
  TeamModelSelectionTrace,
  TeamWorkerIsolationSummary,
} from '../../../shared/types'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

function createIntent(overrides: Partial<IntentEnvelope> = {}): IntentEnvelope {
  return {
    workflowType: 'coding-task',
    riskLevel: 'medium',
    needsWorkspace: true,
    needsBrowser: false,
    expectedArtifact: 'code-change',
    requiresApproval: false,
    confidence: 0.9,
    ...overrides,
  }
}

function createNode(input: {
  id: string
  kind: PlanTaskNode['kind']
  workerType: PlanTaskNode['workerType']
  dependsOn?: string[]
  title?: string
  writeScope?: LooseOptional<string>
  workspaceTarget?: PlanTaskNode['workspaceTarget']
  repairWorkspaceTarget?: PlanTaskNode['repairWorkspaceTarget']
  retryMaxAttempts?: number
  replanOnFailure?: boolean
}): PlanTaskNode {
  return {
    id: input.id,
    title: input.title ?? input.id,
    objective: `${input.id} objective`,
    kind: input.kind,
    workerType: input.workerType,
    dependsOn: input.dependsOn ?? [],
    allowedCapabilities: ['general'],
    readScopes: ['conversation'],
    writeScope: input.writeScope ?? null,
    workspaceTarget: input.workspaceTarget ?? null,
    repairWorkspaceTarget: input.repairWorkspaceTarget ?? null,
    artifactSchema: 'structured-task-result@v1',
    contract: {
      inputs: [`${input.id} objective`],
      expectedOutputs: [`${input.id} result`],
      dependencies: input.dependsOn ?? [],
      artifactSchema: 'structured-task-result@v1',
      summaryPrompt: '输出节点摘要',
    },
    retryPolicy: {
      maxAttempts: input.retryMaxAttempts ?? 1,
      replanOnFailure: input.replanOnFailure ?? false,
    },
    required: true,
  }
}

function createResult(
  node: PlanTaskNode,
  summary: string,
  verificationStatus: StructuredTaskResult['verificationStatus'] = 'unknown',
  openIssues: string[] = [],
  artifacts: StructuredTaskResult['artifacts'] = []
): TeamWorkerExecutionResult {
  const trace: TeamModelSelectionTrace = {
    category: 'writer',
    provider: 'openrouter',
    model: 'test-model',
    reason: 'test',
    timestamp: 1,
  }
  const isolation: TeamWorkerIsolationSummary = {
    nodeId: node.id,
    sessionId: `worker-${node.id}`,
    roleId: node.workerType === 'synthesizer' ? 'chat' : 'coder',
    allowedToolCategories: node.allowedCapabilities,
    allowedTools: [],
    readScopes: node.readScopes,
    writeScope: node.writeScope,
    workspaceTarget: node.workspaceTarget ?? null,
    modifiedPaths: [],
    hasWorkspaceEdits: false,
    needsChangeInspection: false,
    needsVerificationCommand: false,
    verificationStatus,
    verificationFailure: null,
  }

  return {
    rawText: summary,
    trace,
    roleId: isolation.roleId,
    result: {
      summary,
      artifacts,
      openIssues,
      nextRecommendation: openIssues.length ? '需要修复后重新验证。' : null,
      verificationStatus,
    },
    codingSnapshot: {
      modifiedPaths: [],
      hasWorkspaceEdits: false,
      hasWorkspaceInspection: false,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      latestVerificationStatus: verificationStatus,
      activeVerificationFailure: null,
    },
    isolation,
  }
}

function createExecutionHarness(options: { approved?: boolean } = {}) {
  const approvals: string[] = []
  const planUpdates: unknown[] = []
  const taskEvents: string[] = []
  const approved = options.approved ?? true
  const execution = {
    id: 'execution-test',
    sourceSessionId: 'session-test',
    currentTaskId: 'root-task',
    workspaceRoot: '/repo',
  } as ExecutionRecord

  const executionApi = {
    executionId: execution.id,
    awaitConfirmation: async () => undefined,
    awaitConfirmationDecision: async (message: string) => {
      approvals.push(message)
      return {
        approved,
        message: approved ? null : 'no',
      }
    },
    awaitUserInput: async () => '',
    createTask: (input: { linkedPlanStepId?: LooseOptional<string>; title: string }) => {
      const taskId = `task-${input.linkedPlanStepId ?? input.title}`
      taskEvents.push(`create:${taskId}`)
      return { id: taskId }
    },
    startTask: (taskId: string) => taskEvents.push(`start:${taskId}`),
    completeTask: (taskId: string) => taskEvents.push(`complete:${taskId}`),
    failTask: (taskId: string) => taskEvents.push(`fail:${taskId}`),
    getCurrentTaskId: () => 'root-task',
    getCurrentTask: () => null,
    getCurrentPlan: () => [],
    updateCurrentPlan: (input: unknown) => {
      planUpdates.push(input)
      return []
    },
    getCurrentRecommendedAction: () => null,
    getCurrentExecutionAdvice: () => null,
    validateDelegation: () => ({
      allowed: true,
      allowedNextRoles: [],
      selectedPlanStepId: null,
      reason: null,
    }),
  }

  return {
    approvals,
    taskEvents,
    planUpdates,
    executionService: {
      runManagedExecution: async (params: {
        events: ExecutionEventBus
        run: (controller: {
          execution: ExecutionRecord
          abortController: AbortController
          executionApi: typeof executionApi
          events: ExecutionEventBus
          emitDebug: () => void
        }) => Promise<void>
      }) => {
        await params.run({
          execution,
          abortController: new AbortController(),
          executionApi,
          events: params.events,
          emitDebug: () => undefined,
        })
        return execution
      },
    },
  }
}

function createConfig(): AgentConfig {
  return {
    provider: 'openrouter',
    model: 'test-model',
    apiKey: '',
    baseURL: '',
    sessionId: 'session-test',
  }
}

test('TeamExecutionService asks for approval before running approval point nodes', async () => {
  setTestLogger()
  const prepareNode = createNode({ id: 'prepare', kind: 'prepare', workerType: 'scout' })
  const mutateNode = createNode({
    id: 'mutate',
    kind: 'mutate',
    workerType: 'executor',
    dependsOn: ['prepare'],
    title: '危险系统操作',
    writeScope: 'system',
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [prepareNode, mutateNode, synthesizeNode],
    dependencies: [
      { from: 'prepare', to: 'mutate' },
      { from: 'mutate', to: 'synthesize' },
    ],
    readScopes: ['conversation', 'system'],
    writeScope: 'system',
    successCriteria: ['done'],
    approvalPoints: ['mutate'],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  const executedNodes: string[] = []
  const phases: string[] = []
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () =>
        createIntent({
          workflowType: 'system-task',
          riskLevel: 'high',
          expectedArtifact: 'task-result',
          requiresApproval: true,
        }),
      extractLatestUserText: () => '执行危险命令',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        executedNodes.push(node.id)
        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '执行危险命令' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: new ExecutionEventBus({
      state: (payload) => {
        if (payload.kind === 'phase') {
          phases.push(payload.teamPhase)
        }
      },
    }),
  })

  assert.deepEqual(executedNodes, ['prepare', 'mutate', 'synthesize'])
  assert.equal(harness.approvals.length, 1)
  assert.match(harness.approvals[0], /危险系统操作/)
  assert.ok(phases.includes('waiting-confirmation'))
})

test('TeamExecutionService routes synthesize through repair reverify result after verification failure', async () => {
  setTestLogger()
  const planBuilder = new TeamPlanBuilder()
  const harness = createExecutionHarness()
  const executedNodes: string[] = []
  const instructions = new Map<string, string>()
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改当前项目代码',
    } as never,
    planBuilder,
    {
      executeNode: async ({ node, instruction }: { node: PlanTaskNode; instruction: string }) => {
        executedNodes.push(node.id)
        instructions.set(node.id, instruction)

        if (node.id === 'verify') {
          return createResult(node, 'verify failed', 'failed', ['typecheck failed'])
        }

        if (node.id === 'verify-reverify') {
          return createResult(node, 'reverify ok', 'passed')
        }

        return createResult(node, `${node.id} done`, node.kind === 'verify' ? 'passed' : 'unknown')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改当前项目代码' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.deepEqual(executedNodes, [
    'discover',
    'mutate',
    'verify',
    'verify-repair',
    'verify-reverify',
    'synthesize',
  ])
  assert.match(instructions.get('synthesize') ?? '', /reverify ok/)
  assert.doesNotMatch(instructions.get('synthesize') ?? '', /verify failed/)
})

test('TeamExecutionService leases mutate nodes by workspace target root', async () => {
  setTestLogger()
  const mutateNode = createNode({
    id: 'mutate-frontend',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/frontend',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate-frontend'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [mutateNode, synthesizeNode],
    dependencies: [{ from: 'mutate-frontend', to: 'synthesize' }],
    readScopes: ['conversation', 'workspace'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  const leaseRequests: Array<{ root: Nullable<string>; scope: Nullable<string> }> = []
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/backend',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改前端项目',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) =>
        createResult(node, `${node.id} done`, 'passed'),
    } as never,
    {
      runWithLease: async (
        root: Nullable<string>,
        scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => {
        leaseRequests.push({ root, scope })
        return action()
      },
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改前端项目' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.deepEqual(leaseRequests, [{ root: '/repo/frontend', scope: 'workspace' }])
})

test('TeamExecutionService can run independent workspace mutations in parallel', async () => {
  setTestLogger()
  const frontendMutate = createNode({
    id: 'mutate-frontend',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/frontend',
    },
  })
  const backendMutate = createNode({
    id: 'mutate-backend',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/backend',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate-frontend', 'mutate-backend'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [frontendMutate, backendMutate, synthesizeNode],
    dependencies: [
      { from: 'mutate-frontend', to: 'synthesize' },
      { from: 'mutate-backend', to: 'synthesize' },
    ],
    readScopes: ['conversation', 'workspace'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  let activeMutations = 0
  let maxActiveMutations = 0
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/frontend',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改前端和后端项目',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        if (node.kind === 'mutate') {
          activeMutations += 1
          maxActiveMutations = Math.max(maxActiveMutations, activeMutations)
          await new Promise((resolve) => setTimeout(resolve, 10))
          activeMutations -= 1
        }

        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改前端和后端项目' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.equal(maxActiveMutations, 2)
})

test('TeamExecutionService lets same-root workspace mutations reach kernel file locking in parallel', async () => {
  setTestLogger()
  const firstMutate = createNode({
    id: 'mutate-a',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/app',
    },
  })
  const secondMutate = createNode({
    id: 'mutate-b',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/app',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate-a', 'mutate-b'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [firstMutate, secondMutate, synthesizeNode],
    dependencies: [
      { from: 'mutate-a', to: 'synthesize' },
      { from: 'mutate-b', to: 'synthesize' },
    ],
    readScopes: ['conversation', 'workspace'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  let activeMutations = 0
  let maxActiveMutations = 0
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/app',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改同一个项目里的不同文件',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        if (node.kind === 'mutate') {
          activeMutations += 1
          maxActiveMutations = Math.max(maxActiveMutations, activeMutations)
          await new Promise((resolve) => setTimeout(resolve, 10))
          activeMutations -= 1
        }

        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改同一个项目里的不同文件' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.equal(maxActiveMutations, 2)
})

test('TeamExecutionService batches approval before parallel workspace mutations', async () => {
  setTestLogger()
  const frontendMutate = createNode({
    id: 'mutate-frontend',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/frontend',
    },
  })
  const backendMutate = createNode({
    id: 'mutate-backend',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/backend',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate-frontend', 'mutate-backend'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [frontendMutate, backendMutate, synthesizeNode],
    dependencies: [
      { from: 'mutate-frontend', to: 'synthesize' },
      { from: 'mutate-backend', to: 'synthesize' },
    ],
    readScopes: ['conversation', 'workspace'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: ['mutate-frontend', 'mutate-backend'],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  let activeMutations = 0
  let maxActiveMutations = 0
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/frontend',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent({ requiresApproval: true }),
      extractLatestUserText: () => '修改前端和后端项目',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        if (node.kind === 'mutate') {
          activeMutations += 1
          maxActiveMutations = Math.max(maxActiveMutations, activeMutations)
          await new Promise((resolve) => setTimeout(resolve, 10))
          activeMutations -= 1
        }

        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改前端和后端项目' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.equal(harness.approvals.length, 1)
  assert.match(harness.approvals[0] ?? '', /mutate-frontend/)
  assert.match(harness.approvals[0] ?? '', /mutate-backend/)
  assert.equal(maxActiveMutations, 2)
})

test('TeamExecutionService retries transient node errors up to retry policy', async () => {
  setTestLogger()
  const mutateNode = createNode({
    id: 'mutate',
    kind: 'mutate',
    workerType: 'coder',
    writeScope: 'workspace',
    retryMaxAttempts: 2,
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [mutateNode, synthesizeNode],
    dependencies: [{ from: 'mutate', to: 'synthesize' }],
    readScopes: ['conversation', 'workspace'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  let mutateAttempts = 0
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改当前项目',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        if (node.id === 'mutate') {
          mutateAttempts += 1
          if (mutateAttempts === 1) {
            throw new Error('temporary model/tool error')
          }
        }

        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修改当前项目' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.equal(mutateAttempts, 2)
})

test('TeamExecutionService routes failed browser verification repairs back to the project target', async () => {
  setTestLogger()
  const browserVerifyNode = createNode({
    id: 'browser-verify',
    kind: 'verify',
    workerType: 'browser',
    writeScope: 'browser',
    workspaceTarget: {
      kind: 'browser-site',
      rootPath: '/session/browser/example',
      browserUrl: 'https://example.com',
    },
    repairWorkspaceTarget: {
      kind: 'project',
      rootPath: '/repo/frontend',
    },
    replanOnFailure: true,
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['browser-verify'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [browserVerifyNode, synthesizeNode],
    dependencies: [{ from: 'browser-verify', to: 'synthesize' }],
    readScopes: ['conversation', 'workspace', 'browser'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  const seenNodes = new Map<string, PlanTaskNode>()
  const planBuilder = new TeamPlanBuilder()
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/frontend',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent({ needsBrowser: true }),
      extractLatestUserText: () => '修复页面登录流程',
    } as never,
    {
      buildPlan: () => plan,
      buildRepairPatch: planBuilder.buildRepairPatch.bind(planBuilder),
    } as never,
    {
      executeNode: async ({ node }: { node: PlanTaskNode }) => {
        seenNodes.set(node.id, node)
        if (node.id === 'browser-verify') {
          return createResult(node, 'browser failed', 'failed', ['button is still disabled'])
        }

        return createResult(node, `${node.id} done`, node.kind === 'verify' ? 'passed' : 'unknown')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '修复页面登录流程' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.deepEqual(seenNodes.get('browser-verify-repair')?.workspaceTarget, {
    kind: 'project',
    rootPath: '/repo/frontend',
  })
  assert.equal(seenNodes.get('browser-verify-reverify')?.workerType, 'browser')
  assert.deepEqual(seenNodes.get('browser-verify-reverify')?.workspaceTarget, {
    kind: 'browser-site',
    rootPath: '/session/browser/example',
    browserUrl: 'https://example.com',
  })
})

test('TeamExecutionService shares browser artifacts through the team blackboard', async () => {
  setTestLogger()
  const browserNode = createNode({
    id: 'browser-discover',
    kind: 'discover',
    workerType: 'browser',
    writeScope: 'browser',
    workspaceTarget: {
      kind: 'browser-site',
      rootPath: '/session/browser/example',
      browserUrl: 'https://example.com',
    },
  })
  const mutateNode = createNode({
    id: 'mutate',
    kind: 'mutate',
    workerType: 'coder',
    dependsOn: ['browser-discover'],
    writeScope: 'workspace',
    workspaceTarget: {
      kind: 'project',
      rootPath: '/repo/frontend',
    },
  })
  const synthesizeNode = createNode({
    id: 'synthesize',
    kind: 'synthesize',
    workerType: 'synthesizer',
    dependsOn: ['mutate'],
  })
  const plan: PlanGraphPatch = {
    taskNodes: [browserNode, mutateNode, synthesizeNode],
    dependencies: [
      { from: 'browser-discover', to: 'mutate' },
      { from: 'mutate', to: 'synthesize' },
    ],
    readScopes: ['conversation', 'workspace', 'browser'],
    writeScope: 'workspace',
    successCriteria: ['done'],
    approvalPoints: [],
    budgetClass: 'balanced',
  }
  const harness = createExecutionHarness()
  const instructions = new Map<string, string>()
  const service = new TeamExecutionService(
    harness.executionService as never,
    {
      hasActiveProjectRoot: () => true,
      isBrowserModeActive: () => false,
      getActiveRootPath: () => '/repo/frontend',
      getBrowserSiteContext: () => null,
      listRoots: () => [],
    } as never,
    {
      classify: () => createIntent({ needsBrowser: true }),
      extractLatestUserText: () => '根据页面修改当前项目',
    } as never,
    { buildPlan: () => plan } as never,
    {
      executeNode: async ({ node, instruction }: { node: PlanTaskNode; instruction: string }) => {
        instructions.set(node.id, instruction)
        if (node.id === 'browser-discover') {
          return createResult(
            node,
            'captured login page',
            'unknown',
            [],
            [
              {
                kind: 'browser-snapshot',
                label: 'snapshot',
                value: 'pages/login.json',
              },
            ]
          )
        }

        return createResult(node, `${node.id} done`, 'passed')
      },
    } as never,
    {
      runWithLease: async (
        _root: Nullable<string>,
        _scope: Nullable<string>,
        _holder: string,
        action: () => Promise<unknown>
      ) => action(),
    } as never,
    {
      get systemConfig() {
        return {
          teamStrategy: 'balanced',
        }
      },
    } as never
  )

  await service.run({
    sourceSessionId: 'session-test',
    messages: [{ role: 'user', content: '根据页面修改当前项目' }] as ModelMessage[],
    config: createConfig(),
    teamStrategy: 'balanced',
    events: ExecutionEventBus.noop(),
  })

  assert.match(instructions.get('mutate') ?? '', /共享线程上下文/)
  assert.match(instructions.get('mutate') ?? '', /snapshot=pages\/login\.json/)
})
