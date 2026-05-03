import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelMessage } from 'ai'
import { ChatRuntimeEvents } from '../../../shared/types'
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
import { ExecutionEventBus } from '../../../main/events/ExecutionEventBus'
import { TeamExecutionService } from '../../../main/services/team/TeamExecutionService'
import { TeamPlanBuilder } from '../../../main/services/team/TeamPlanBuilder'
import type { TeamWorkerExecutionResult } from '../../../main/services/team/TeamToolBroker'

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
  writeScope?: string | null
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
    artifactSchema: 'structured-task-result@v1',
    retryPolicy: {
      maxAttempts: 1,
      replanOnFailure: false,
    },
    required: true,
  }
}

function createResult(
  node: PlanTaskNode,
  summary: string,
  verificationStatus: StructuredTaskResult['verificationStatus'] = 'unknown',
  openIssues: string[] = []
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
      artifacts: [],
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
    createTask: (input: { linkedPlanStepId?: string | null; title: string }) => {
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
    { getActiveRootPath: () => '/repo' } as never,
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
    { runWithLease: async (_root: string, _scope: string, _holder: string, action: () => Promise<unknown>) => action() } as never,
    {
      getSystemConfig: () => ({
        teamStrategy: 'balanced',
      }),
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
    { getActiveRootPath: () => '/repo' } as never,
    {
      classify: () => createIntent(),
      extractLatestUserText: () => '修改当前项目代码',
    } as never,
    planBuilder,
    {
      executeNode: async ({
        node,
        instruction,
      }: {
        node: PlanTaskNode
        instruction: string
      }) => {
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
    { runWithLease: async (_root: string, _scope: string, _holder: string, action: () => Promise<unknown>) => action() } as never,
    {
      getSystemConfig: () => ({
        teamStrategy: 'balanced',
      }),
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
