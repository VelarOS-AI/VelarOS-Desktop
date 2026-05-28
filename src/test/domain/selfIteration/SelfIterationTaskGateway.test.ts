import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ConfigService } from '../../../main/config/Service'
import type { ExecutionService } from '../../../main/execution/domain/ExecutionService'
import type { SoloExecutionService } from '../../../main/execution/Solo'
import type { TeamExecutionService } from '../../../main/execution/team/Service'
import {
  SelfIterationHeadlessRunnerAdapter,
  type SelfIterationTaskRunnerPort,
} from '../../../main/selfIteration/InternalRunner'
import { SelfIterationService } from '../../../main/selfIteration/Service'
import { SelfIterationTaskArtifactStore } from '../../../main/selfIteration/TaskArtifactStore'
import {
  buildSelfIterationTaskGatewayPlan,
  buildSelfIterationTaskRunnerDispatch,
  SelfIterationTaskGatewayAdapter,
} from '../../../main/selfIteration/TaskGateway'
import type { SelfIterationToolProbeService } from '../../../main/selfIteration/ToolProbe'
import type { WorkspaceRootService } from '../../../main/workspace/domain'
import { DefaultTeamMaxStepCount, DefaultTeamWorkerStepCount } from '../../../shared/constants/steps'
import type {
  ExecutionRecord,
  ExecutionTaskRecord,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTaskRequest,
  SelfIterationTaskRunnerExecution,
  SelfIterationUpdateRunRequest,
} from '../../../shared/types'

function createExecutionTaskRecord(id = 'task-root'): ExecutionTaskRecord {
  const now = Date.now()
  return {
    id,
    kind: 'root',
    title: 'Root task',
    instruction: 'Root task',
    roleId: null,
    workflowType: null,
    expectedOutput: null,
    delegatedByRoleId: null,
    delegation: null,
    suggestedNextRoles: [],
    executionPlan: [],
    recommendedAction: null,
    linkedPlanStepId: null,
    parentTaskId: null,
    status: 'completed',
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    completedAt: now,
    result: null,
    error: null,
  }
}

class FakeSelfIterationTaskGatewayService {
  readonly events: SelfIterationEventRecord[] = []
  readonly runs = new Map<string, SelfIterationRunRecord>()
  private runIndex = 0
  private eventIndex = 0

  public createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    const now = Date.now()
    const run: SelfIterationRunRecord = {
      id: `run-${++this.runIndex}`,
      sessionId: input.sessionId,
      workspaceRoot: input.workspaceRoot,
      objective: input.objective,
      status: 'running',
      phase: 'discover',
      currentStep: input.objective,
      continuationBrief: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }
    this.runs.set(run.id, run)
    return run
  }

  public appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const event: SelfIterationEventRecord = {
      id: `event-${++this.eventIndex}`,
      runId: input.runId,
      kind: input.kind,
      title: input.title,
      summary: input.summary ?? null,
      payload: input.payload ?? {},
      createdAt: Date.now(),
    }
    this.events.push(event)
    return event
  }

  public updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.runs.get(input.runId)
    assert.ok(run)
    const updated: SelfIterationRunRecord = {
      ...run,
      status: input.status ?? run.status,
      phase: input.phase ?? run.phase,
      currentStep: input.currentStep ?? run.currentStep,
      continuationBrief: input.continuationBrief ?? run.continuationBrief,
      updatedAt: Date.now(),
      completedAt:
        input.status === 'completed' || input.status === 'failed' || input.status === 'aborted'
          ? Date.now()
          : null,
    }
    this.runs.set(updated.id, updated)
    return updated
  }
}

const verifyRequest: SelfIterationTaskRequest = {
  objective: 'Verify the gateway handoff.',
  mode: 'verify',
  workspaceRoot: process.cwd(),
  maxRounds: 1,
  qualityPolicy: 'changed',
  allowPromotion: false,
  requiredEvidence: ['diff', 'tests', 'quality-report'],
}

const supervisorProfiles = {
  executionProfile: {
    agentMode: 'solo' as const,
    providerId: 'airjelly' as const,
    modelId: 'auto',
    thinkingDepth: 'balanced' as const,
    maxSteps: 12,
    maxRounds: 1,
    timeoutMs: 1_800_000,
  },
  pluginProfile: {
    enabledPluginIds: ['browser'],
    disabledPluginIds: ['widget'],
    pluginConfigRefs: ['builtin:self-iteration'],
    allowInactivePluginSuggestions: true,
  },
  permissionProfile: {
    approvalMode: 'low-risk-auto' as const,
    allowHighRiskTools: false,
    allowDestructiveGit: false,
    allowOutsideWorkspaceWrite: false,
    requireHumanConfirmationFor: ['full-access'],
  },
  supervisorProfile: {
    loopMode: 'observe-only' as const,
    maxSupervisorTurns: 6,
    stopOnFirstFailure: true,
    appendStrategy: 'on-blocker' as const,
  },
}

const unreachableTaskRunner: SelfIterationTaskRunnerPort = {
  execute: async () => {
    throw new Error('Unexpected self-iteration runner call in this test')
  },
}

const unreachableExecutionService = {
  provideInputForSourceSession: () => {
    throw new Error('Unexpected execution input call in this test')
  },
  resolveConfirmationForSourceSession: () => {
    throw new Error('Unexpected execution confirmation call in this test')
  },
} as unknown as ExecutionService

const unreachableToolProbeService = {
  probeTool: async () => {
    throw new Error('Unexpected tool probe call in this test')
  },
  inspectRuntimeContext: async () => {
    throw new Error('Unexpected runtime context probe call in this test')
  },
  takeoverTurn: async () => {
    throw new Error('Unexpected supervisor takeover call in this test')
  },
} as unknown as SelfIterationToolProbeService

const unreachableTeamExecutionService = {
  run: async () => {
    throw new Error('Unexpected team runtime call in this test')
  },
} as unknown as TeamExecutionService

function createSelfIterationService(
  domainService: ConstructorParameters<typeof SelfIterationService>[0],
  runner: SelfIterationTaskRunnerPort = unreachableTaskRunner
): SelfIterationService {
  return new SelfIterationService(
    domainService,
    runner,
    unreachableExecutionService,
    unreachableToolProbeService
  )
}

test('buildSelfIterationTaskGatewayPlan marks verify mode ready', () => {
  const plan = buildSelfIterationTaskGatewayPlan(verifyRequest, '2026-05-18T10:00:00.000Z')

  assert.equal(plan.status, 'ready')
  assert.equal(plan.supported, true)
  assert.equal(plan.steps.find((step) => step.id === 'create-self-iteration-run')?.status, 'implemented')
  assert.deepEqual(plan.blockingReasons, [])
})

test('SelfIterationTaskGatewayAdapter prepares a main-process run ledger', () => {
  const service = new FakeSelfIterationTaskGatewayService()
  const adapter = new SelfIterationTaskGatewayAdapter(service)
  const prepared = adapter.prepareRun(verifyRequest, {
    taskId: 'self-task-test',
    sessionId: 'gateway-session',
  })

  assert.equal(prepared.status, 'ready')
  assert.equal(prepared.run.sessionId, 'gateway-session')
  assert.equal(prepared.run.phase, 'verify')
  assert.equal(prepared.run.status, 'paused')
  assert.equal(prepared.dispatch.status, 'not-required')
  assert.equal(prepared.dispatch.runId, prepared.run.id)
  assert.match(prepared.run.continuationBrief, /self-task-test/)
  assert.equal(service.events[0].kind, 'user-command')
  assert.equal(service.events[0].payload.taskId, 'self-task-test')
  assert.equal(service.events[1].title, 'Gateway task prepared')
})

test('SelfIterationTaskGatewayAdapter prepares repair tasks for the internal runner', () => {
  const service = new FakeSelfIterationTaskGatewayService()
  const adapter = new SelfIterationTaskGatewayAdapter(service)
  const prepared = adapter.prepareRun(
    {
      ...verifyRequest,
      mode: 'repair',
      qualityPolicy: 'focused',
      maxRounds: 2,
    },
    { taskId: 'self-task-repair' }
  )

  assert.equal(prepared.status, 'ready')
  assert.equal(prepared.plan.status, 'ready')
  assert.equal(prepared.dispatch.status, 'prepared')
  assert.match(prepared.dispatch.prompt ?? '', /外部任务网关/)
  assert.ok(
    (prepared.dispatch.prompt ?? '').includes(
      'node scripts/quality/run.mjs --changed --quality-policy focused'
    )
  )
  assert.equal(prepared.run.phase, 'plan')
  assert.match(prepared.run.currentStep, /runner execution/)
  assert.ok(prepared.nextActions.some((action) => action.includes('executeTaskRun')))
  assert.equal(service.events[1].title, 'Gateway task prepared')
})

test('buildSelfIterationTaskRunnerDispatch prepares the internal AI handoff prompt', () => {
  const dispatch = buildSelfIterationTaskRunnerDispatch({
    taskId: 'self-task-dispatch',
    request: {
      ...verifyRequest,
      mode: 'full-loop',
      allowPromotion: true,
      requiredEvidence: ['diff', 'tests', 'runtime', 'screenshot'],
      ...supervisorProfiles,
    },
    runId: 'run-42',
    sessionId: 'gateway-session',
    generatedAt: '2026-05-18T11:45:00.000Z',
  })

  assert.equal(dispatch.kind, 'velaros.selfIterationTaskRunnerDispatch')
  assert.equal(dispatch.status, 'prepared')
  assert.equal(dispatch.developerContext, 'self-iteration-workbench')
  assert.equal(dispatch.runId, 'run-42')
  assert.equal(dispatch.qualityCommand, 'node scripts/quality/run.mjs --changed')
  assert.equal(dispatch.executionProfile?.providerId, 'airjelly')
  assert.equal(dispatch.executionProfile?.maxSteps, 12)
  assert.equal(dispatch.pluginProfile?.enabledPluginIds?.[0], 'browser')
  assert.equal(dispatch.permissionProfile?.approvalMode, 'low-risk-auto')
  assert.equal(dispatch.supervisorProfile?.appendStrategy, 'on-blocker')
  assert.match(dispatch.prompt ?? '', /任务 ID：self-task-dispatch/)
  assert.match(dispatch.prompt ?? '', /允许 promotion：yes/)
  assert.match(dispatch.prompt ?? '', /执行 profile：solo \/ maxSteps=12 \/ thinking=balanced/)
  assert.match(dispatch.prompt ?? '', /插件 profile：enabled=browser \/ disabled=widget/)
})

test('SelfIterationService exposes cursor-friendly run event tails', () => {
  const run: SelfIterationRunRecord = {
    id: 'run-1',
    sessionId: 'gateway:self-task',
    workspaceRoot: process.cwd(),
    objective: 'Observe events',
    status: 'paused',
    phase: 'plan',
    currentStep: 'Waiting for runner execution.',
    continuationBrief: 'brief',
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
  }
  const oldEvent: SelfIterationEventRecord = {
    id: 'event-old',
    runId: run.id,
    kind: 'created',
    title: 'Run created',
    summary: null,
    payload: {},
    createdAt: 120,
  }
  const newEvent: SelfIterationEventRecord = {
    id: 'event-new',
    runId: run.id,
    kind: 'note',
    title: 'Gateway task prepared',
    summary: 'ready',
    payload: {},
    createdAt: 220,
  }
  const service = createSelfIterationService({
    getSnapshot: (request: SelfIterationSnapshotRequest): SelfIterationSnapshot => {
      assert.equal(request.scope, 'workspace')
      return {
        activeRun: run,
        recentRuns: [run],
        events: [newEvent, oldEvent],
        resumeBrief: 'brief',
      }
    },
  } as any)

  const tail = service.getRunEventTail({
    sessionId: run.sessionId,
    workspaceRoot: run.workspaceRoot,
    runId: run.id,
    scope: 'workspace',
    afterEventCreatedAt: 150,
  })

  assert.equal(tail.kind, 'velaros.selfIterationRunEventTail')
  assert.deepEqual(
    tail.events.map((event) => event.id),
    ['event-new']
  )
  assert.equal(tail.latestEventCreatedAt, 220)
  assert.equal(tail.nextPollRequest.afterEventCreatedAt, 220)
})

test('SelfIterationService exposes dedicated supervisor event streams', () => {
  const run: SelfIterationRunRecord = {
    id: 'run-supervisor',
    sessionId: 'gateway:self-task-supervisor',
    workspaceRoot: process.cwd(),
    objective: 'Observe supervisor controls',
    status: 'paused',
    phase: 'review',
    currentStep: 'Waiting for external supervisor.',
    continuationBrief: 'brief',
    createdAt: 100,
    updatedAt: 240,
    completedAt: null,
  }
  const controlEvent: SelfIterationEventRecord = {
    id: 'event-control',
    runId: run.id,
    kind: 'verification',
    title: 'Supervisor quality run recorded',
    summary: 'quality passed',
    payload: {
      action: 'run-quality',
      taskId: 'self-task-supervisor',
      requestedBy: 'external-ai',
      delivery: 'external-executed',
      qualityRunId: 'quality-supervisor',
      status: 'passed',
    },
    createdAt: 240,
  }
  const noiseEvent: SelfIterationEventRecord = {
    id: 'event-noise',
    runId: run.id,
    kind: 'note',
    title: 'Internal note',
    summary: null,
    payload: {
      status: 'completed',
    },
    createdAt: 120,
  }
  const service = createSelfIterationService({
    getSnapshot: (request: SelfIterationSnapshotRequest): SelfIterationSnapshot => {
      assert.equal(request.scope, 'workspace')
      return {
        activeRun: run,
        recentRuns: [run],
        events: [controlEvent, noiseEvent],
        resumeBrief: 'brief',
      }
    },
  } as any)

  const stream = service.getSupervisorEventStream({
    taskId: 'self-task-supervisor',
    workspaceRoot: run.workspaceRoot,
    runId: run.id,
    eventLimit: 25,
  })

  assert.equal(stream.kind, 'velaros.selfIterationSupervisorEventStream')
  assert.equal(stream.sessionId, run.sessionId)
  assert.equal(stream.runId, run.id)
  assert.equal(stream.eventTail.eventCount, 2)
  assert.equal(stream.controlCount, 1)
  assert.equal(stream.controls[0].eventId, 'event-control')
  assert.equal(stream.controls[0].action, 'run-quality')
  assert.equal(stream.controls[0].delivery, 'external-executed')
  assert.equal(stream.latestEventCreatedAt, 240)
  assert.equal(stream.nextPollRequest.afterEventCreatedAt, 240)
})

test('SelfIterationService attaches fresh quality evidence after runner execution', async () => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'velaros-quality-evidence-'))
  try {
    mkdirSync(join(workspaceRoot, '.velaros', 'test-runs'), { recursive: true })
    writeFileSync(
      join(workspaceRoot, '.velaros', 'test-runs', 'latest.json'),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          runId: 'quality-test',
          status: 'passed',
          mode: 'changed',
          startedAt: '2026-05-18T10:01:00.000Z',
          completedAt: '2026-05-18T10:02:00.000Z',
          durationMs: 60_000,
          requiredSuites: ['test:self-iteration'],
          artifacts: {
            runJson: '.velaros/test-runs/quality-test/run.json',
            summary: '.velaros/test-runs/quality-test/summary.md',
            html: '.velaros/test-runs/quality-test/html/index.html',
          },
          testSummary: {
            tests: 3,
            failures: 0,
            errors: 0,
            skipped: 0,
            suiteCount: 1,
            failedTestCases: [],
          },
          qualityAssessment: {
            status: 'passed',
            primaryFailureCategory: null,
            failedSuiteCount: 0,
            skippedSuiteCount: 0,
            nextActions: [],
          },
          runJsonPath: '.velaros/test-runs/quality-test/run.json',
          summaryPath: '.velaros/test-runs/quality-test/summary.md',
          htmlPath: '.velaros/test-runs/quality-test/html/index.html',
        },
        null,
        2
      )}\n`
    )

    const ledger = new FakeSelfIterationTaskGatewayService()
    const runner: SelfIterationTaskRunnerPort = {
      execute: async (dispatch): Promise<SelfIterationTaskRunnerExecution> => ({
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerExecution',
        generatedAt: '2026-05-18T10:02:30.000Z',
        taskId: dispatch.taskId,
        runId: dispatch.runId,
        sessionId: dispatch.sessionId,
        status: 'completed',
        dispatchStatus: dispatch.status,
        executionId: 'execution-quality',
        startedAt: '2026-05-18T10:00:00.000Z',
        completedAt: '2026-05-18T10:02:30.000Z',
        textPreview: 'runner completed',
        eventCounts: {},
        error: null,
        nextActions: [],
      }),
    }
    const service = createSelfIterationService(ledger as any, runner)

    const result = await service.executeTaskRun({
      request: {
        ...verifyRequest,
        mode: 'repair',
        workspaceRoot,
      },
      taskId: 'self-task-quality',
      sessionId: 'gateway-quality',
    })

    const run = ledger.runs.get(result.preparation.run.id)
    const verificationEvent = ledger.events.find((event) => event.title === 'Quality evidence passed')

    assert.equal(result.qualityEvidence.kind, 'velaros.selfIterationTaskQualityEvidence')
    assert.equal(result.qualityEvidence.status, 'available')
    assert.equal(result.qualityEvidence.isFreshForRunner, true)
    assert.equal(result.qualityEvidence.qualityStatus, 'passed')
    assert.equal(result.evaluation.outcome, 'passed')
    assert.equal(result.evaluation.primaryCategory, 'none')
    assert.equal(run?.status, 'completed')
    assert.equal(run?.phase, 'review')
    assert.equal(verificationEvent?.kind, 'verification')
    assert.equal(verificationEvent?.payload.qualityEvidence, result.qualityEvidence)
    assert.equal(verificationEvent?.payload.evaluation, result.evaluation)

    const artifactStore = new SelfIterationTaskArtifactStore()
    const latestStatus = artifactStore.readLatestTaskStatus(workspaceRoot)
    const taskJsonPath = join(workspaceRoot, latestStatus.artifacts.taskJson)
    const taskLedger = JSON.parse(readFileSync(taskJsonPath, 'utf-8')) as {
      gateway: {
        entrypoint: string
      }
    }
    assert.equal(latestStatus.taskId, 'self-task-quality')
    assert.equal(latestStatus.status, 'passed')
    const appExecutionJson = latestStatus.artifacts.appExecutionJson
    assert.ok(appExecutionJson)
    assert.equal(appExecutionJson.endsWith('/app-execution.json'), true)
    assert.equal(existsSync(join(workspaceRoot, appExecutionJson)), true)
    assert.equal(taskLedger.gateway.entrypoint, 'app-service')
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationService classifies failed quality evidence for repair', async () => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'velaros-quality-failed-'))
  try {
    mkdirSync(join(workspaceRoot, '.velaros', 'test-runs'), { recursive: true })
    writeFileSync(
      join(workspaceRoot, '.velaros', 'test-runs', 'latest.json'),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          runId: 'quality-failed',
          status: 'failed',
          mode: 'changed',
          startedAt: '2026-05-18T10:01:00.000Z',
          completedAt: '2026-05-18T10:02:00.000Z',
          durationMs: 60_000,
          requiredSuites: ['typecheck:node'],
          testSummary: {
            tests: 0,
            failures: 1,
            errors: 0,
            skipped: 0,
            suiteCount: 1,
            failedTestCases: [],
          },
          qualityAssessment: {
            status: 'failed',
            primaryFailureCategory: 'typecheck',
            failedSuiteCount: 1,
            skippedSuiteCount: 0,
            failedSuites: [
              {
                id: 'typecheck:node',
                title: 'Node and main-process typecheck',
                failureCategory: 'typecheck',
                summary: 'TypeScript typecheck failed.',
                logPath: '.velaros/test-runs/quality-failed/typecheck-node.log',
                nextActions: ['Fix TypeScript errors in the reported project.'],
              },
            ],
            skippedSuites: [],
            nextActions: ['Fix TypeScript errors in the reported project.'],
          },
          runJsonPath: '.velaros/test-runs/quality-failed/run.json',
          summaryPath: '.velaros/test-runs/quality-failed/summary.md',
          htmlPath: '.velaros/test-runs/quality-failed/html/index.html',
        },
        null,
        2
      )}\n`
    )

    const ledger = new FakeSelfIterationTaskGatewayService()
    const runner: SelfIterationTaskRunnerPort = {
      execute: async (dispatch): Promise<SelfIterationTaskRunnerExecution> => ({
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerExecution',
        generatedAt: '2026-05-18T10:02:30.000Z',
        taskId: dispatch.taskId,
        runId: dispatch.runId,
        sessionId: dispatch.sessionId,
        status: 'completed',
        dispatchStatus: dispatch.status,
        executionId: 'execution-quality-failed',
        startedAt: '2026-05-18T10:00:00.000Z',
        completedAt: '2026-05-18T10:02:30.000Z',
        textPreview: 'runner completed',
        eventCounts: {},
        error: null,
        nextActions: [],
      }),
    }
    const service = createSelfIterationService(ledger as any, runner)

    const result = await service.executeTaskRun({
      request: {
        ...verifyRequest,
        mode: 'repair',
        workspaceRoot,
      },
      taskId: 'self-task-quality-failed',
      sessionId: 'gateway-quality-failed',
    })
    const run = ledger.runs.get(result.preparation.run.id)
    const verificationEvent = ledger.events.find((event) => event.title === 'Quality evidence failed')

    assert.equal(result.evaluation.outcome, 'needs-repair')
    assert.equal(result.evaluation.primaryCategory, 'implementation-failure')
    assert.ok(result.evaluation.nextActions.some((action) => action.includes('TypeScript errors')))
    assert.equal(run?.status, 'paused')
    assert.equal(run?.phase, 'repair')
    assert.equal(verificationEvent?.payload.evaluation, result.evaluation)
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationHeadlessRunnerAdapter executes a prepared dispatch through solo runtime', async () => {
  const dispatch = buildSelfIterationTaskRunnerDispatch({
    taskId: 'self-task-runner',
    request: {
      ...verifyRequest,
      mode: 'repair',
      requiredEvidence: ['diff', 'tests'],
      executionProfile: {
        agentMode: 'solo',
        providerId: 'airjelly',
        modelId: 'auto',
        thinkingDepth: 'deep',
        maxSteps: 9,
      },
      permissionProfile: {
        approvalMode: 'full-access',
        allowHighRiskTools: true,
        allowDestructiveGit: false,
        allowOutsideWorkspaceWrite: false,
        requireHumanConfirmationFor: [],
      },
      pluginProfile: {
        enabledPluginIds: ['browser', 'widget', 'unknown-plugin'],
        disabledPluginIds: ['widget'],
        pluginConfigRefs: ['builtin:self-iteration'],
        allowInactivePluginSuggestions: false,
      },
    },
    runId: 'run-99',
    sessionId: 'gateway-session',
    generatedAt: '2026-05-18T12:00:00.000Z',
  })
  const ledger = new FakeSelfIterationTaskGatewayService()
  ledger.runs.set('run-99', {
    id: 'run-99',
    sessionId: 'gateway-session',
    workspaceRoot: verifyRequest.workspaceRoot,
    objective: verifyRequest.objective,
    status: 'paused',
    phase: 'plan',
    currentStep: '',
    continuationBrief: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
  })
  const captured: {
    runParams?: Parameters<SoloExecutionService['run']>[0]
    workspaceRoot?: string
  } = {}
  const executionRecord: ExecutionRecord = {
    id: 'execution-1',
    sourceSessionId: 'gateway-session',
    status: 'completed',
    summary: 'done',
    workspaceRoot: verifyRequest.workspaceRoot,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: 'task-root',
    tasks: [createExecutionTaskRecord()],
    events: [],
  }
  const soloExecutionService = {
    run: async (params: Parameters<SoloExecutionService['run']>[0]) => {
      captured.runParams = params
      params.events.emitTextDelta('runner finished')
      return executionRecord
    },
  } as any
  const adapter = new SelfIterationHeadlessRunnerAdapter(
    soloExecutionService,
    { abortSourceSession: () => undefined } as any,
    {
      addRoot: (sessionId: string, workspaceRoot: string) => {
        assert.equal(sessionId, 'gateway-session')
        captured.workspaceRoot = workspaceRoot
        return []
      },
    } as any,
    {
      chatConfig: {
        provider: 'openai',
        model: 'gpt-test',
        apiKey: 'test-key',
        baseURL: '',
      },
      systemConfig: {
        maxSteps: 4,
        thinkingDepth: 'fast',
      },
    } as any,
    unreachableTeamExecutionService
  )

  const result = await adapter.execute(dispatch, ledger, { timeoutMs: 10_000 })

  assert.equal(result.status, 'completed')
  assert.equal(result.executionId, 'execution-1')
  assert.equal(result.textPreview, 'runner finished')
  assert.equal(captured.workspaceRoot, verifyRequest.workspaceRoot)
  assert.ok(captured.runParams)
  assert.equal(captured.runParams.sourceSessionId, 'gateway-session')
  assert.equal(captured.runParams.config.developerContext, 'self-iteration-workbench')
  assert.equal(captured.runParams.config.provider, 'airjelly')
  assert.equal(captured.runParams.config.model, 'auto')
  assert.equal(captured.runParams.config.maxSteps, 9)
  assert.equal(captured.runParams.config.thinkingDepth, 'deep')
  assert.equal(captured.runParams.config.permissionApprovalMode, 'full-access')
  assert.deepEqual(captured.runParams.config.promptFeatures, ['browser'])
  assert.deepEqual(captured.runParams.messages, [
    {
      role: 'user',
      content: dispatch.prompt,
    },
  ])
  assert.equal(ledger.events.at(-1)?.title, 'Internal AI runner completed')
  assert.equal(ledger.runs.get('run-99')?.phase, 'verify')
})

test('SelfIterationHeadlessRunnerAdapter loads workspace plugin profile config files', async () => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'velaros-plugin-profile-'))
  try {
    const profileDir = join(workspaceRoot, '.velaros', 'self-iteration', 'plugin-profiles')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(
      join(profileDir, 'custom.json'),
      JSON.stringify({
        enabledPluginIds: ['office-document', 'widget'],
        disabledPluginIds: ['browser'],
        allowInactivePluginSuggestions: true,
      })
    )
    const dispatch = buildSelfIterationTaskRunnerDispatch({
      taskId: 'self-task-plugin-profile-file',
      request: {
        ...verifyRequest,
        workspaceRoot,
        mode: 'repair',
        pluginProfile: {
          enabledPluginIds: ['browser'],
          disabledPluginIds: ['widget'],
          pluginConfigRefs: ['custom'],
          allowInactivePluginSuggestions: false,
        },
      },
      runId: 'run-plugin-profile-file',
      sessionId: 'gateway-plugin-profile-file',
      generatedAt: '2026-05-18T12:00:00.000Z',
    })
    const ledger = new FakeSelfIterationTaskGatewayService()
    ledger.runs.set('run-plugin-profile-file', {
      id: 'run-plugin-profile-file',
      sessionId: 'gateway-plugin-profile-file',
      workspaceRoot,
      objective: verifyRequest.objective,
      status: 'paused',
      phase: 'plan',
      currentStep: '',
      continuationBrief: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    })
    const captured: {
      runParams?: Parameters<SoloExecutionService['run']>[0]
    } = {}
    const executionRecord: ExecutionRecord = {
      id: 'execution-plugin-profile-file',
      sourceSessionId: 'gateway-plugin-profile-file',
      status: 'completed',
      summary: 'plugin profile file done',
      workspaceRoot,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      roleId: null,
      roleLabel: null,
      roleDescription: null,
      awaitingConfirmation: null,
      awaitingInput: null,
      error: null,
      currentTaskId: 'task-root',
      tasks: [createExecutionTaskRecord()],
      events: [],
    }
    const adapter = new SelfIterationHeadlessRunnerAdapter(
      {
        run: async (params: Parameters<SoloExecutionService['run']>[0]) => {
          captured.runParams = params
          return executionRecord
        },
      } as any,
      { abortSourceSession: () => undefined } as any,
      {
        addRoot: () => [],
      } as any,
      {
        chatConfig: {
          provider: 'openai',
          model: 'gpt-test',
          apiKey: 'test-key',
          baseURL: '',
        },
        systemConfig: {
          maxSteps: 4,
          thinkingDepth: 'fast',
        },
      } as any,
      unreachableTeamExecutionService
    )

    const result = await adapter.execute(dispatch, ledger, { timeoutMs: 10_000 })

    assert.equal(result.status, 'completed')
    assert.deepEqual(captured.runParams?.config.promptFeatures, ['office-document', 'browser'])
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationHeadlessRunnerAdapter routes team profile through team runtime', async () => {
  const dispatch = buildSelfIterationTaskRunnerDispatch({
    taskId: 'self-task-team-runner',
    request: {
      ...verifyRequest,
      mode: 'repair',
      executionProfile: {
        agentMode: 'team',
        providerId: 'openrouter',
        modelId: 'openrouter/auto',
        teamProfileId: 'builtin',
        thinkingDepth: 'balanced',
        maxSteps: 16,
      },
    },
    runId: 'run-team-1',
    sessionId: 'gateway-team-session',
    generatedAt: '2026-05-18T12:00:00.000Z',
  })
  const ledger = new FakeSelfIterationTaskGatewayService()
  ledger.runs.set('run-team-1', {
    id: 'run-team-1',
    sessionId: 'gateway-team-session',
    workspaceRoot: verifyRequest.workspaceRoot,
    objective: verifyRequest.objective,
    status: 'paused',
    phase: 'plan',
    currentStep: '',
    continuationBrief: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
  })
  const captured: {
    teamRunParams?: Parameters<TeamExecutionService['run']>[0]
  } = {}
  const executionRecord: ExecutionRecord = {
    id: 'execution-team-1',
    sourceSessionId: 'gateway-team-session',
    status: 'completed',
    summary: 'team done',
    workspaceRoot: verifyRequest.workspaceRoot,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: 'task-root',
    tasks: [createExecutionTaskRecord()],
    events: [],
  }
  const soloExecutionService = {
    run: async () => {
      throw new Error('team profile should not use solo runtime')
    },
  } as any
  const teamExecutionService = {
    run: async (params: Parameters<TeamExecutionService['run']>[0]) => {
      captured.teamRunParams = params
      params.events.emitTextDelta('team runner finished')
      return executionRecord
    },
  } as any
  const adapter = new SelfIterationHeadlessRunnerAdapter(
    soloExecutionService,
    { abortSourceSession: () => undefined } as any,
    {
      addRoot: () => [],
    } as any,
    {
      chatConfig: {
        provider: 'openai',
        model: 'gpt-test',
        apiKey: 'test-key',
        baseURL: '',
      },
      systemConfig: {
        maxSteps: 4,
        thinkingDepth: 'fast',
      },
    } as any,
    teamExecutionService
  )

  const result = await adapter.execute(dispatch, ledger, { timeoutMs: 10_000 })

  assert.equal(result.status, 'completed')
  assert.equal(result.executionId, 'execution-team-1')
  assert.equal(result.textPreview, 'team runner finished')
  assert.equal(captured.teamRunParams?.config.orchestratorMode, 'on')
  assert.equal(captured.teamRunParams?.config.provider, 'openrouter')
  assert.equal(captured.teamRunParams?.config.model, 'openrouter/auto')
  assert.equal(captured.teamRunParams?.config.maxSteps, 16)
  assert.equal(captured.teamRunParams?.config.teamMaxSteps, DefaultTeamMaxStepCount)
  assert.equal(captured.teamRunParams?.config.teamWorkerMaxSteps, DefaultTeamWorkerStepCount)
  assert.equal(captured.teamRunParams?.config.teamModelMatrix?.balanced.planner.provider, 'auto')
})

test('SelfIterationHeadlessRunnerAdapter routes solo orchestrator profile through team runtime', async () => {
  const dispatch = buildSelfIterationTaskRunnerDispatch({
    taskId: 'self-task-solo-orchestrator-runner',
    request: {
      ...verifyRequest,
      mode: 'repair',
      executionProfile: {
        agentMode: 'solo',
        orchestratorMode: 'on',
        providerId: 'openrouter',
        modelId: 'openrouter/auto',
        thinkingDepth: 'deep',
        maxSteps: 14,
      },
    },
    runId: 'run-solo-orchestrator-1',
    sessionId: 'gateway-solo-orchestrator-session',
    generatedAt: '2026-05-18T12:00:00.000Z',
  })
  const ledger = new FakeSelfIterationTaskGatewayService()
  ledger.runs.set('run-solo-orchestrator-1', {
    id: 'run-solo-orchestrator-1',
    sessionId: 'gateway-solo-orchestrator-session',
    workspaceRoot: verifyRequest.workspaceRoot,
    objective: verifyRequest.objective,
    status: 'paused',
    phase: 'plan',
    currentStep: '',
    continuationBrief: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
  })
  const captured: {
    teamRunParams?: Parameters<TeamExecutionService['run']>[0]
  } = {}
  const executionRecord: ExecutionRecord = {
    id: 'execution-solo-orchestrator-1',
    sourceSessionId: 'gateway-solo-orchestrator-session',
    status: 'completed',
    summary: 'solo orchestrator done',
    workspaceRoot: verifyRequest.workspaceRoot,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: 'task-root',
    tasks: [createExecutionTaskRecord()],
    events: [],
  }
  const soloExecutionService = {
    run: async () => {
      throw new Error('solo orchestrator profile should use team runtime')
    },
  } as any
  const teamExecutionService = {
    run: async (params: Parameters<TeamExecutionService['run']>[0]) => {
      captured.teamRunParams = params
      params.events.emitTextDelta('solo orchestrator runner finished')
      return executionRecord
    },
  } as any
  const adapter = new SelfIterationHeadlessRunnerAdapter(
    soloExecutionService,
    { abortSourceSession: () => undefined } as any,
    {
      addRoot: () => [],
    } as any,
    {
      chatConfig: {
        provider: 'openai',
        model: 'gpt-test',
        apiKey: 'test-key',
        baseURL: '',
      },
      systemConfig: {
        maxSteps: 4,
        thinkingDepth: 'fast',
      },
    } as any,
    teamExecutionService
  )

  const result = await adapter.execute(dispatch, ledger, { timeoutMs: 10_000 })

  assert.equal(result.status, 'completed')
  assert.equal(result.executionId, 'execution-solo-orchestrator-1')
  assert.equal(result.textPreview, 'solo orchestrator runner finished')
  assert.equal(captured.teamRunParams?.config.orchestratorMode, 'on')
  assert.equal(captured.teamRunParams?.config.provider, 'openrouter')
  assert.equal(captured.teamRunParams?.config.model, 'openrouter/auto')
  assert.equal(captured.teamRunParams?.config.thinkingDepth, 'deep')
  assert.equal(captured.teamRunParams?.config.maxSteps, 14)
})

test('SelfIterationHeadlessRunnerAdapter loads workspace team profile config files', async () => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'velaros-team-profile-'))
  try {
    const profileDir = join(workspaceRoot, '.velaros', 'self-iteration', 'team-profiles')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(
      join(profileDir, 'custom.json'),
      JSON.stringify({
        teamWorkerMaxSteps: 5,
        teamMaxSteps: 11,
        strategies: {
          balanced: {
            planner: {
              allowedModels: ['planner-special'],
              maxSteps: 3,
            },
            coder: {
              allowedModels: 'coder-a,coder-b',
            },
          },
        },
      })
    )
    const dispatch = buildSelfIterationTaskRunnerDispatch({
      taskId: 'self-task-team-profile-file',
      request: {
        ...verifyRequest,
        workspaceRoot,
        mode: 'repair',
        executionProfile: {
          agentMode: 'team',
          providerId: 'openrouter',
          modelId: 'openrouter/auto',
          teamProfileId: 'custom',
          thinkingDepth: 'balanced',
          maxSteps: 16,
        },
      },
      runId: 'run-team-profile-file',
      sessionId: 'gateway-team-profile-file',
      generatedAt: '2026-05-18T12:00:00.000Z',
    })
    const ledger = new FakeSelfIterationTaskGatewayService()
    ledger.runs.set('run-team-profile-file', {
      id: 'run-team-profile-file',
      sessionId: 'gateway-team-profile-file',
      workspaceRoot,
      objective: verifyRequest.objective,
      status: 'paused',
      phase: 'plan',
      currentStep: '',
      continuationBrief: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    })
    const captured: {
      teamRunParams?: Parameters<TeamExecutionService['run']>[0]
    } = {}
    const executionRecord: ExecutionRecord = {
      id: 'execution-team-profile-file',
      sourceSessionId: 'gateway-team-profile-file',
      status: 'completed',
      summary: 'team profile file done',
      workspaceRoot,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      roleId: null,
      roleLabel: null,
      roleDescription: null,
      awaitingConfirmation: null,
      awaitingInput: null,
      error: null,
      currentTaskId: 'task-root',
      tasks: [createExecutionTaskRecord()],
      events: [],
    }
    const adapter = new SelfIterationHeadlessRunnerAdapter(
      {
        run: async () => {
          throw new Error('team profile should not use solo runtime')
        },
      } as any,
      { abortSourceSession: () => undefined } as any,
      {
        addRoot: () => [],
      } as any,
      {
        chatConfig: {
          provider: 'openai',
          model: 'gpt-test',
          apiKey: 'test-key',
          baseURL: '',
        },
        systemConfig: {
          maxSteps: 4,
          thinkingDepth: 'fast',
        },
      } as any,
      {
        run: async (params: Parameters<TeamExecutionService['run']>[0]) => {
          captured.teamRunParams = params
          return executionRecord
        },
      } as any
    )

    const result = await adapter.execute(dispatch, ledger, { timeoutMs: 10_000 })

    assert.equal(result.status, 'completed')
    assert.equal(captured.teamRunParams?.config.teamMaxSteps, 11)
    assert.equal(captured.teamRunParams?.config.teamWorkerMaxSteps, 5)
    assert.deepEqual(
      captured.teamRunParams?.config.teamModelMatrix?.balanced.planner.allowedModels,
      ['planner-special']
    )
    assert.equal(captured.teamRunParams?.config.teamModelMatrix?.balanced.planner.maxSteps, 3)
    assert.deepEqual(captured.teamRunParams?.config.teamModelMatrix?.balanced.coder.allowedModels, [
      'coder-a',
      'coder-b',
    ])
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})
