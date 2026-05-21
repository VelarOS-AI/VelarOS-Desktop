import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  SelfIterationAppTaskServer,
  type SelfIterationAppTaskServerServicePort,
} from '../../../main/selfIteration/AppTaskServer'
import { AppError } from '../../../shared/error'
import type {
  AiManagerActionHistory,
  AiManagerActionResult,
  AiManagerDirectiveHistory,
  AiManagerDirectiveResult,
  AiManagerManifest,
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationToolProbeResult,
} from '../../../shared/types'

function createWorkspaceRoot(): string {
  return mkdtempSync(join(tmpdir(), 'velaros-self-app-server-'))
}

function createTaskRequest(workspaceRoot: string): SelfIterationTaskRequest {
  return {
    objective: 'Verify the app-local self-iteration gateway.',
    mode: 'verify',
    workspaceRoot,
    maxRounds: 1,
    qualityPolicy: 'changed',
    allowPromotion: false,
    requiredEvidence: ['tests', 'quality-report'],
  }
}

function createRun(workspaceRoot: string): SelfIterationRunRecord {
  const now = Date.now()
  return {
    id: 'run-1',
    sessionId: 'gateway:self-task-test',
    workspaceRoot,
    objective: 'Verify the app-local self-iteration gateway.',
    status: 'paused',
    phase: 'verify',
    currentStep: 'Prepared.',
    continuationBrief: '',
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  }
}

function createExecutionRecord(
  sourceSessionId: string,
  status: ExecutionRecord['status']
): ExecutionRecord {
  const now = Date.now()
  return {
    id: 'execution-runtime-1',
    sourceSessionId,
    status,
    summary: 'Runtime control test execution.',
    workspaceRoot: null,
    createdAt: now,
    updatedAt: now,
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    awaitingConfirmation: null,
    awaitingInput: null,
    error: null,
    currentTaskId: null,
    tasks: [],
    events: [],
  }
}

class FakeSelfIterationAppTaskServerService implements SelfIterationAppTaskServerServicePort {
  public lastExecutionRequest: Nullable<SelfIterationTaskExecutionRequest> = null
  public lastTailRequest: Nullable<SelfIterationRunEventTailRequest> = null
  public lastAbortRequest: Nullable<SelfIterationAbortRunRequest> = null
  public lastAppendEventRequest: Nullable<SelfIterationAppendEventRequest> = null
  public lastProbeToolRequest: Nullable<SelfIterationSupervisorProbeToolRequest> = null
  public lastRuntimeContextRequest: Nullable<SelfIterationSupervisorRuntimeContextRequest> = null
  public lastTakeoverTurnRequest: Nullable<SelfIterationSupervisorTakeoverTurnRequest> = null
  public lastPromotionRequest: Nullable<SelfIterationPromoteTargetRequest> = null
  public lastProvideInputRequest: Nullable<ExecutionProvideInputRequest> = null
  public lastResolveConfirmationRequest: Nullable<ExecutionResolveConfirmationRequest> = null
  public runtimeInputEnabled = false
  public runtimeConfirmationEnabled = false
  public tailEvents: SelfIterationEventRecord[] = []

  public buildTaskGatewayPlan(request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan {
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskGatewayPlan',
      generatedAt: '2026-05-19T00:00:00.000Z',
      mode: request.mode,
      qualityPolicy: request.qualityPolicy,
      supported: true,
      status: 'ready',
      supportedModes: ['analyze', 'edit', 'verify', 'repair', 'full-loop'],
      plannedRunnerModes: ['edit', 'repair', 'full-loop'],
      steps: [],
      blockingReasons: [],
    }
  }

  public prepareTaskRun(request: SelfIterationTaskRequest): SelfIterationTaskRunPreparation {
    return {
      taskId: 'self-task-test',
      status: 'ready',
      run: createRun(request.workspaceRoot),
      plan: this.buildTaskGatewayPlan(request),
      dispatch: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerDispatch',
        generatedAt: '2026-05-19T00:00:00.000Z',
        taskId: 'self-task-test',
        runId: 'run-1',
        sessionId: 'gateway:self-task-test',
        status: 'not-required',
        developerContext: 'self-iteration-workbench',
        mode: request.mode,
        objective: request.objective,
        workspaceRoot: request.workspaceRoot,
        qualityPolicy: request.qualityPolicy,
        qualityCommand: 'node scripts/quality/run.mjs --changed',
        maxRounds: request.maxRounds,
        allowPromotion: request.allowPromotion,
        requiredEvidence: request.requiredEvidence ?? [],
        prompt: null,
        blockingReasons: [],
        nextActions: [],
      },
      nextActions: [],
    }
  }

  public async executeTaskRun(
    request: SelfIterationTaskExecutionRequest
  ): Promise<SelfIterationTaskExecutionResult> {
    this.lastExecutionRequest = request
    const preparation = this.prepareTaskRun(request.request)
    return {
      preparation,
      runnerExecution: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerExecution',
        generatedAt: '2026-05-19T00:00:01.000Z',
        taskId: preparation.taskId,
        runId: preparation.run.id,
        sessionId: preparation.run.sessionId,
        status: 'completed',
        dispatchStatus: 'not-required',
        executionId: null,
        startedAt: '2026-05-19T00:00:00.000Z',
        completedAt: '2026-05-19T00:00:01.000Z',
        textPreview: null,
        eventCounts: {},
        error: null,
        nextActions: [],
      },
      qualityEvidence: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskQualityEvidence',
        generatedAt: '2026-05-19T00:00:01.000Z',
        taskId: preparation.taskId,
        runId: preparation.run.id,
        source: 'latest-quality-run',
        status: 'available',
        qualityRunId: 'quality-test',
        qualityStatus: 'passed',
        qualityCommand: 'node scripts/quality/run.mjs --changed',
        completedAt: '2026-05-19T00:00:01.000Z',
        isFreshForRunner: true,
        freshnessReason: 'Fresh quality evidence is available.',
        runJsonPath: '.velaros/test-runs/quality-test/run.json',
        summaryPath: '.velaros/test-runs/quality-test/summary.md',
        htmlPath: '.velaros/test-runs/quality-test/html/index.html',
        requiredSuites: ['test:self-iteration'],
        testSummary: null,
        qualityAssessment: null,
        nextActions: [],
        error: null,
      },
      evaluation: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskEvaluation',
        generatedAt: '2026-05-19T00:00:01.000Z',
        taskId: preparation.taskId,
        runId: preparation.run.id,
        outcome: 'passed',
        primaryCategory: 'none',
        confidence: 'high',
        summary: 'Quality gate passed.',
        signals: ['runner.status=completed', 'quality.qualityStatus=passed'],
        nextActions: [],
      },
    }
  }

  public getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail {
    this.lastTailRequest = request
    const latestEventCreatedAt = this.tailEvents
      .map((event) => event.createdAt)
      .filter((createdAt): createdAt is number => Number.isFinite(createdAt))
      .sort((a, b) => b - a)[0]
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunEventTail',
      generatedAt: '2026-05-19T00:00:02.000Z',
      request,
      activeRun: createRun(request.workspaceRoot),
      recentRuns: [],
      events: this.tailEvents,
      eventCount: this.tailEvents.length,
      latestEventCreatedAt: latestEventCreatedAt === undefined ? null : latestEventCreatedAt,
      resumeBrief: this.tailEvents.length > 0 ? 'Supervisor controls available.' : null,
      nextPollRequest: this.buildNextPollRequest(request, latestEventCreatedAt),
    }
  }

  public getSupervisorEventStream(
    request: SelfIterationSupervisorEventStreamRequest
  ): SelfIterationSupervisorEventStream {
    const tailRequest: SelfIterationRunEventTailRequest = {
      sessionId: request.sessionId ?? 'gateway:self-task-test',
      workspaceRoot: request.workspaceRoot,
      scope: 'workspace',
    }
    if (request.runId) {
      tailRequest.runId = request.runId
    }
    if (isPresent(request.afterEventCreatedAt)) {
      tailRequest.afterEventCreatedAt = request.afterEventCreatedAt
    }
    if (isPresent(request.eventLimit)) {
      tailRequest.eventLimit = request.eventLimit
    }
    if (isPresent(request.runLimit)) {
      tailRequest.runLimit = request.runLimit
    }

    const eventTail = this.getRunEventTail(tailRequest)
    const controls = eventTail.events.flatMap((event) => {
      const action = event.payload.action
      if (action !== 'set-execution-profile') return []

      return [
        {
          eventId: event.id,
          runId: event.runId,
          action: 'set-execution-profile' as const,
          title: event.title,
          summary: event.summary,
          requestedBy:
            typeof event.payload.requestedBy === 'string' ? event.payload.requestedBy : null,
          delivery: typeof event.payload.delivery === 'string' ? event.payload.delivery : null,
          createdAt: event.createdAt,
          payload: event.payload,
        },
      ]
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorEventStream',
      generatedAt: '2026-05-19T00:00:02.000Z',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: request.runId ?? null,
      sessionId: request.sessionId ?? 'gateway:self-task-test',
      request,
      eventTail,
      controls,
      controlCount: controls.length,
      latestEventCreatedAt: eventTail.latestEventCreatedAt,
      nextPollRequest: this.buildNextSupervisorPollRequest(request, eventTail.latestEventCreatedAt),
    }
  }

  private buildNextPollRequest(
    request: SelfIterationRunEventTailRequest,
    latestEventCreatedAt: number | undefined
  ): SelfIterationRunEventTailRequest {
    const nextPollRequest: SelfIterationRunEventTailRequest = { ...request }
    if (latestEventCreatedAt !== undefined) {
      nextPollRequest.afterEventCreatedAt = latestEventCreatedAt
    }
    return nextPollRequest
  }

  private buildNextSupervisorPollRequest(
    request: SelfIterationSupervisorEventStreamRequest,
    latestEventCreatedAt: Nullable<number>
  ): SelfIterationSupervisorEventStreamRequest {
    const nextPollRequest: SelfIterationSupervisorEventStreamRequest = { ...request }
    if (isPresent(latestEventCreatedAt)) {
      nextPollRequest.afterEventCreatedAt = latestEventCreatedAt
    }
    return nextPollRequest
  }

  public appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    this.lastAppendEventRequest = request
    return {
      id: 'event-supervisor-message',
      runId: request.runId,
      kind: request.kind,
      title: request.title,
      summary: request.summary ?? null,
      payload: request.payload ?? {},
      createdAt: Date.now(),
    }
  }

  public async probeTool(
    request: SelfIterationSupervisorProbeToolRequest
  ): Promise<SelfIterationToolProbeResult> {
    this.lastProbeToolRequest = request
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationToolProbe',
      generatedAt: '2026-05-19T00:00:02.000Z',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: request.runId ?? null,
      sessionId: request.sessionId ?? 'gateway:self-task-test',
      requestedBy: request.requestedBy ?? null,
      toolName: request.toolName,
      status: 'passed',
      visible: true,
      categoryId: 'workspace-inspect',
      permissions: ['fs:read'],
      promptFeatures: [],
      enabledToolCategories: ['general', 'workspace-inspect'],
      availableToolCount: 12,
      allowHighRisk: request.allowHighRisk === true,
      startedAt: '2026-05-19T00:00:01.000Z',
      completedAt: '2026-05-19T00:00:02.000Z',
      durationMs: 1000,
      output: { ok: true },
      outputPreview: '{"ok":true}',
      error: null,
      event: null,
      nextActions: [],
    }
  }

  public async inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    this.lastRuntimeContextRequest = request
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRuntimeContextProbe',
      generatedAt: '2026-05-19T00:00:03.000Z',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: request.runId ?? null,
      sessionId: request.sessionId ?? 'gateway:self-task-test',
      requestedBy: request.requestedBy ?? null,
      source: 'synthetic-probe',
      executionId: null,
      agentMode: request.executionProfile?.agentMode ?? 'solo',
      orchestratorMode: request.executionProfile?.orchestratorMode ?? 'off',
      orchestratorPhase: request.orchestratorPhase ?? null,
      promptFeatures: [],
      enabledToolCategories: ['general', 'workspace-inspect'],
      allowedTools: ['read_file'],
      toolCount: 1,
      tools: [
        {
          name: 'read_file',
          description: 'Read a file.',
          categoryId: 'workspace-inspect',
          permissions: ['fs:read'],
          capabilities: null,
          inputSchema: request.includeToolSchemas === false ? null : { type: 'object' },
        },
      ],
      model: null,
      turnContext: null,
      systemPrompt: request.includeSystemPrompt === false ? null : 'runtime prompt',
      systemPromptPreview: request.includeSystemPrompt === false ? null : 'runtime prompt',
      messages: [],
      promptSegmentCount: 0,
      skippedPromptSegmentCount: 0,
      devEnvironmentContext: null,
      event: null,
      nextActions: [],
    }
  }

  public async takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    this.lastTakeoverTurnRequest = request
    const runtimeContext = await this.inspectRuntimeContext({
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: request.runId,
      sessionId: request.sessionId,
      requestedBy: request.requestedBy,
      message: request.instruction,
      messages: request.messages,
      executionProfile: request.executionProfile,
      pluginProfile: request.pluginProfile,
      permissionProfile: request.permissionProfile,
      orchestratorPhase: request.orchestratorPhase,
      includeSystemPrompt: request.includeSystemPrompt,
      includeToolSchemas: request.includeToolSchemas,
      preferLiveContext: request.preferLiveContext,
      recordEvent: false,
    })
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorTakeoverTurn',
      generatedAt: '2026-05-19T00:00:03.500Z',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: runtimeContext.runId,
      sessionId: runtimeContext.sessionId,
      requestedBy: request.requestedBy ?? null,
      instruction: request.instruction,
      intent: request.intent ?? 'inspect',
      observations: request.observations ?? [],
      completedActions: request.completedActions ?? [],
      runtimeContext,
      actionRoutes: [
        {
          action: 'probe-tool',
          method: 'POST',
          path: `/tasks/${request.taskId}/tool-probe`,
          description: 'Probe one tool.',
          requiredFields: ['workspaceRoot', 'toolName'],
        },
      ],
      takeoverProtocol: ['inspect context', 'probe tools', 'record turn'],
      event: null,
      nextActions: [],
    }
  }

  public provideExecutionInput(request: ExecutionProvideInputRequest): ExecutionRecord {
    this.lastProvideInputRequest = request
    if (!this.runtimeInputEnabled) {
      throw new AppError('NOT_FOUND', '当前会话没有等待输入的执行。')
    }
    return createExecutionRecord(request.sessionId, 'running')
  }

  public resolveExecutionConfirmation(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    this.lastResolveConfirmationRequest = request
    if (!this.runtimeConfirmationEnabled) {
      throw new AppError('NOT_FOUND', '当前会话没有等待确认的执行。')
    }
    return createExecutionRecord(request.sessionId, 'running')
  }

  public abortRun(request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult {
    this.lastAbortRequest = request
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunAbortResult',
      generatedAt: '2026-05-19T00:00:03.000Z',
      aborted: true,
      run: {
        ...createRun(request.workspaceRoot),
        status: 'aborted',
        phase: 'paused',
      },
      event: null,
      targetStop: {
        requested: true,
        attempted: false,
        stopped: false,
        before: null,
        after: null,
        skippedReason: 'No live target.',
        error: null,
      },
      nextActions: [],
    }
  }

  public async promoteTarget(
    request: SelfIterationPromoteTargetRequest
  ): Promise<SelfIterationPromotionResult> {
    this.lastPromotionRequest = request
    return {
      sourceRoot: request.workspaceRoot,
      targetRoot: join(request.workspaceRoot, '.velaros/self-iteration/worktrees/self-task-test'),
      branchName: 'self-iteration/self-task-test',
      sourceBranch: 'main',
      commitSha: 'commit-promoted',
      changedFiles: ['src/main/selfIteration/AppTaskServer.ts'],
      mergeOutput: 'Promotion complete.',
      promotedAt: Date.now(),
    }
  }
}

test('SelfIterationAppTaskServer executes raw task requests through the app service', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const response = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    const payload = (await response.json()) as Record<string, unknown>
    const status = payload.status as {
      artifacts: {
        appExecutionJson: string
        taskJson: string
      }
    }

    assert.equal(response.status, 200)
    assert.equal(payload.ok, true)
    assert.equal((payload.evaluation as { outcome: string }).outcome, 'passed')
    assert.equal(
      service.lastExecutionRequest?.request.objective,
      createTaskRequest(workspaceRoot).objective
    )
    assert.equal(status.artifacts.appExecutionJson.endsWith('/app-execution.json'), true)
    assert.equal(status.artifacts.taskJson.endsWith('/task.json'), true)
    assert.ok(existsSync(join(workspaceRoot, status.artifacts.appExecutionJson)))
    assert.ok(existsSync(join(workspaceRoot, status.artifacts.taskJson)))

    const latestTask = JSON.parse(
      readFileSync(join(workspaceRoot, '.velaros/self-iteration/latest-task.json'), 'utf-8')
    ) as {
      appExecutionJsonPath: string
      evaluation: {
        outcome: string
      }
    }
    assert.equal(latestTask.appExecutionJsonPath, status.artifacts.appExecutionJson)
    assert.equal(latestTask.evaluation.outcome, 'passed')

    const workspaceQuery = encodeURIComponent(workspaceRoot)
    const latestResponse = await fetch(`${state.url}/tasks/latest?workspaceRoot=${workspaceQuery}`)
    const latestPayload = (await latestResponse.json()) as Record<string, unknown>
    const latestStatus = latestPayload.status as { taskId: string; result: { status: string } }
    assert.equal(latestResponse.status, 200)
    assert.equal(latestPayload.ok, true)
    assert.equal(latestStatus.taskId, 'self-task-test')
    assert.equal(latestStatus.result.status, 'passed')
    assert.equal((latestPayload.evaluation as { outcome: string }).outcome, 'passed')

    const taskResponse = await fetch(
      `${state.url}/tasks/self-task-test?workspaceRoot=${workspaceQuery}`
    )
    const taskPayload = (await taskResponse.json()) as Record<string, unknown>
    const taskStatus = taskPayload.status as {
      artifacts: {
        appExecutionJson: string
        qualityRunJson: string
      }
      taskId: string
    }
    assert.equal(taskResponse.status, 200)
    assert.equal(taskPayload.ok, true)
    assert.equal(taskStatus.taskId, 'self-task-test')
    assert.equal(taskStatus.artifacts.appExecutionJson.endsWith('/app-execution.json'), true)
    assert.equal(taskStatus.artifacts.qualityRunJson.endsWith('/run.json'), true)
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer gates promotion behind external supervisor decision', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const allowedRequest = {
      ...createTaskRequest(workspaceRoot),
      allowPromotion: true,
    }
    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(allowedRequest),
    })
    assert.equal(executeResponse.status, 200)

    const promoteResponse = await fetch(`${state.url}/tasks/self-task-test/promotion`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'external-ai',
        decision: 'promote',
        reason: '外部 supervisor 验证通过，允许推广。',
        commitMessage: 'Promote app-local supervisor task result',
      }),
    })
    const promotePayload = (await promoteResponse.json()) as {
      ok: boolean
      control: {
        action: string
        status: string
        delivery: string
        event: {
          payload: {
            action: string
            decision: string
            promotion: {
              commitSha: string
            }
          }
        }
      }
    }

    assert.equal(promoteResponse.status, 200)
    assert.equal(promotePayload.ok, true)
    assert.equal(promotePayload.control.action, 'request-promotion')
    assert.equal(promotePayload.control.status, 'recorded')
    assert.equal(promotePayload.control.delivery, 'external-executed')
    assert.equal(promotePayload.control.event.payload.action, 'request-promotion')
    assert.equal(promotePayload.control.event.payload.decision, 'promote')
    assert.equal(promotePayload.control.event.payload.promotion.commitSha, 'commit-promoted')
    assert.equal(service.lastPromotionRequest?.workspaceRoot, workspaceRoot)
    assert.equal(service.lastPromotionRequest?.runId, 'run-1')
    assert.equal(service.lastPromotionRequest?.chatSessionId, 'gateway:self-task-test')
    assert.equal(service.lastPromotionRequest?.commitMessage, 'Promote app-local supervisor task result')

    service.lastPromotionRequest = null
    const blockedExecuteResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(blockedExecuteResponse.status, 200)

    const blockedResponse = await fetch(`${state.url}/tasks/self-task-test/promotion`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'external-ai',
        decision: 'promote',
        reason: '尝试在未允许 promotion 的任务上推广。',
      }),
    })
    const blockedPayload = (await blockedResponse.json()) as {
      ok: boolean
      control: {
        action: string
        status: string
        delivery: string
        event: {
          payload: {
            blockedReason: string
            decision: string
          }
        }
      }
    }

    assert.equal(blockedResponse.status, 200)
    assert.equal(blockedPayload.ok, true)
    assert.equal(blockedPayload.control.action, 'request-promotion')
    assert.equal(blockedPayload.control.status, 'blocked')
    assert.equal(blockedPayload.control.delivery, 'ledger-only')
    assert.equal(blockedPayload.control.event.payload.decision, 'promote')
    assert.equal(blockedPayload.control.event.payload.blockedReason, 'Task request does not allow promotion.')
    assert.equal(service.lastPromotionRequest, null)
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer applies supervisor message and approval to waiting runtime', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  service.runtimeInputEnabled = true
  service.runtimeConfirmationEnabled = true
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(executeResponse.status, 200)

    const appendResponse = await fetch(`${state.url}/tasks/self-task-test/append-message`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        message: '继续检查内部 Agent 的阻塞点。',
        requestedBy: 'external-ai',
      }),
    })
    const appendPayload = (await appendResponse.json()) as {
      ok: boolean
      control: {
        delivery: string
        event: {
          payload: {
            delivery: string
            runtimeExecution: {
              executionId: string
              sourceSessionId: string
              status: string
            }
          }
        }
      }
    }

    assert.equal(appendResponse.status, 200)
    assert.equal(appendPayload.ok, true)
    assert.equal(appendPayload.control.delivery, 'runtime-applied')
    assert.equal(appendPayload.control.event.payload.delivery, 'runtime-applied')
    assert.equal(appendPayload.control.event.payload.runtimeExecution.executionId, 'execution-runtime-1')
    assert.equal(
      appendPayload.control.event.payload.runtimeExecution.sourceSessionId,
      'gateway:self-task-test'
    )
    assert.equal(service.lastProvideInputRequest?.sessionId, 'gateway:self-task-test')
    assert.equal(service.lastProvideInputRequest?.answer, '继续检查内部 Agent 的阻塞点。')

    const approvalResponse = await fetch(`${state.url}/tasks/self-task-test/approval`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'external-ai',
        decision: 'denied',
        riskLevel: 'high',
        approvalId: 'approval-runtime-1',
        target: 'dangerous-command',
        reason: '拒绝高风险命令，先让内部 Agent 给出替代方案。',
      }),
    })
    const approvalPayload = (await approvalResponse.json()) as {
      ok: boolean
      control: {
        delivery: string
        event: {
          payload: {
            decision: string
            delivery: string
            runtimeExecution: {
              executionId: string
            }
          }
        }
      }
    }

    assert.equal(approvalResponse.status, 200)
    assert.equal(approvalPayload.ok, true)
    assert.equal(approvalPayload.control.delivery, 'runtime-applied')
    assert.equal(approvalPayload.control.event.payload.delivery, 'runtime-applied')
    assert.equal(approvalPayload.control.event.payload.decision, 'denied')
    assert.equal(
      approvalPayload.control.event.payload.runtimeExecution.executionId,
      'execution-runtime-1'
    )
    assert.equal(service.lastResolveConfirmationRequest?.sessionId, 'gateway:self-task-test')
    assert.equal(service.lastResolveConfirmationRequest?.approved, false)
    assert.equal(
      service.lastResolveConfirmationRequest?.rejectionMessage,
      '拒绝高风险命令，先让内部 Agent 给出替代方案。'
    )
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer requires workspaceRoot for app task status reads', async () => {
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const response = await fetch(`${state.url}/tasks/latest`)
    const payload = (await response.json()) as {
      error: {
        code: string
      }
    }
    assert.equal(response.status, 400)
    assert.equal(payload.error.code, 'VALIDATION')
  } finally {
    await server.stop()
  }
})

test('SelfIterationAppTaskServer probes internal tools through the app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(executeResponse.status, 200)

    const probeResponse = await fetch(`${state.url}/tasks/self-task-test/tool-probe`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'codex-supervisor',
        toolName: 'read_file',
        args: {
          path: 'package.json',
        },
        pluginProfile: {
          enabledPluginIds: ['browser'],
        },
        permissionProfile: {
          approvalMode: 'low-risk-auto',
        },
      }),
    })
    const probePayload = (await probeResponse.json()) as {
      ok: boolean
      probe: SelfIterationToolProbeResult
    }

    assert.equal(probeResponse.status, 200)
    assert.equal(probePayload.ok, true)
    assert.equal(probePayload.probe.kind, 'velaros.selfIterationToolProbe')
    assert.equal(probePayload.probe.status, 'passed')
    assert.equal(service.lastProbeToolRequest?.taskId, 'self-task-test')
    assert.equal(service.lastProbeToolRequest?.runId, 'run-1')
    assert.equal(service.lastProbeToolRequest?.sessionId, 'gateway:self-task-test')
    assert.equal(service.lastProbeToolRequest?.toolName, 'read_file')
    assert.equal(service.lastProbeToolRequest?.args?.path, 'package.json')
    assert.equal(service.lastProbeToolRequest?.requestedBy, 'codex-supervisor')
    assert.equal(
      service.lastProbeToolRequest?.permissionProfile?.approvalMode,
      'low-risk-auto'
    )
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer inspects internal runtime context through the app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(executeResponse.status, 200)

    const contextResponse = await fetch(`${state.url}/tasks/self-task-test/runtime-context`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'codex-supervisor',
        message: '站在内部 AI 视角解释下一步。',
        executionProfile: {
          agentMode: 'solo',
          orchestratorMode: 'on',
        },
        orchestratorPhase: 'Discovery',
        includeToolSchemas: false,
      }),
    })
    const contextPayload = (await contextResponse.json()) as {
      ok: boolean
      runtimeContext: SelfIterationRuntimeContextProbeResult
    }

    assert.equal(contextResponse.status, 200)
    assert.equal(contextPayload.ok, true)
    assert.equal(contextPayload.runtimeContext.kind, 'velaros.selfIterationRuntimeContextProbe')
    assert.equal(contextPayload.runtimeContext.source, 'synthetic-probe')
    assert.equal(contextPayload.runtimeContext.toolCount, 1)
    assert.equal(service.lastRuntimeContextRequest?.taskId, 'self-task-test')
    assert.equal(service.lastRuntimeContextRequest?.runId, 'run-1')
    assert.equal(service.lastRuntimeContextRequest?.sessionId, 'gateway:self-task-test')
    assert.equal(service.lastRuntimeContextRequest?.requestedBy, 'codex-supervisor')
    assert.equal(service.lastRuntimeContextRequest?.message, '站在内部 AI 视角解释下一步。')
    assert.equal(service.lastRuntimeContextRequest?.executionProfile?.orchestratorMode, 'on')
    assert.equal(service.lastRuntimeContextRequest?.orchestratorPhase, 'Discovery')
    assert.equal(service.lastRuntimeContextRequest?.includeToolSchemas, false)
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer starts external AI takeover turns through the app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(executeResponse.status, 200)

    const takeoverResponse = await fetch(`${state.url}/tasks/self-task-test/takeover-turn`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        requestedBy: 'codex-supervisor',
        instruction: '站在内部 AI 的位置接管下一轮调试。',
        intent: 'act',
        observations: ['内部 AI 需要先确认工具清单。'],
        completedActions: ['已读取任务状态。'],
        executionProfile: {
          agentMode: 'solo',
          orchestratorMode: 'on',
        },
      }),
    })
    const takeoverPayload = (await takeoverResponse.json()) as {
      ok: boolean
      takeoverTurn: SelfIterationSupervisorTakeoverTurnResult
    }

    assert.equal(takeoverResponse.status, 200)
    assert.equal(takeoverPayload.ok, true)
    assert.equal(takeoverPayload.takeoverTurn.kind, 'velaros.selfIterationSupervisorTakeoverTurn')
    assert.equal(takeoverPayload.takeoverTurn.intent, 'act')
    assert.equal(takeoverPayload.takeoverTurn.runtimeContext.kind, 'velaros.selfIterationRuntimeContextProbe')
    assert.equal(service.lastTakeoverTurnRequest?.taskId, 'self-task-test')
    assert.equal(service.lastTakeoverTurnRequest?.runId, 'run-1')
    assert.equal(service.lastTakeoverTurnRequest?.sessionId, 'gateway:self-task-test')
    assert.equal(service.lastTakeoverTurnRequest?.requestedBy, 'codex-supervisor')
    assert.equal(service.lastTakeoverTurnRequest?.instruction, '站在内部 AI 的位置接管下一轮调试。')
    assert.equal(service.lastTakeoverTurnRequest?.intent, 'act')
    assert.deepEqual(service.lastTakeoverTurnRequest?.observations, [
      '内部 AI 需要先确认工具清单。',
    ])
    assert.deepEqual(service.lastTakeoverTurnRequest?.completedActions, ['已读取任务状态。'])
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer exposes AI manager manifest and directive control plane', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const executeResponse = await fetch(`${state.url}/tasks/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(createTaskRequest(workspaceRoot)),
    })
    assert.equal(executeResponse.status, 200)

    const manifestResponse = await fetch(`${state.url}/ai-manager/manifest`)
    const manifestPayload = (await manifestResponse.json()) as {
      ok: boolean
      manifest: AiManagerManifest
    }
    assert.equal(manifestResponse.status, 200)
    assert.equal(manifestPayload.ok, true)
    assert.equal(manifestPayload.manifest.kind, 'velaros.aiManagerManifest')
    assert.equal(manifestPayload.manifest.policy.directiveEntryAction, 'takeover-turn')
    assert.ok(
      manifestPayload.manifest.capabilities.some(
        (capability) => capability.id === 'self-iteration.takeover-turn'
      )
    )

    const directiveResponse = await fetch(`${state.url}/ai-manager/directives`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        target: {
          kind: 'self-iteration-task',
          workspaceRoot,
          taskId: 'self-task-test',
        },
        actor: {
          id: 'codex-supervisor',
          kind: 'external-ai',
        },
        instruction: '作为 AI 管家接管当前自迭代任务。',
        intent: 'monitor',
      }),
    })
    const directivePayload = (await directiveResponse.json()) as {
      ok: boolean
      directive: AiManagerDirectiveResult
    }

    assert.equal(directiveResponse.status, 200)
    assert.equal(directivePayload.ok, true)
    assert.equal(directivePayload.directive.kind, 'velaros.aiManagerDirectiveResult')
    assert.equal(directivePayload.directive.intent, 'monitor')
    assert.equal(directivePayload.directive.actor.id, 'codex-supervisor')
    assert.equal(directivePayload.directive.target.kind, 'self-iteration-task')
    assert.equal(directivePayload.directive.takeoverTurn?.intent, 'inspect')
    assert.equal(service.lastTakeoverTurnRequest?.requestedBy, 'codex-supervisor')
    assert.equal(service.lastTakeoverTurnRequest?.instruction, '作为 AI 管家接管当前自迭代任务。')

    const historyResponse = await fetch(
      `${state.url}/ai-manager/directives?workspaceRoot=${encodeURIComponent(workspaceRoot)}`
    )
    const historyPayload = (await historyResponse.json()) as {
      ok: boolean
      history: AiManagerDirectiveHistory
    }
    const recordPath = join(
      workspaceRoot,
      '.velaros',
      'ai-manager',
      'directives',
      `${directivePayload.directive.directiveId}.json`
    )
    const persistedRecord = JSON.parse(readFileSync(recordPath, 'utf-8')) as {
      status: string
      result: {
        directiveId: string
      }
    }

    assert.equal(historyResponse.status, 200)
    assert.equal(historyPayload.ok, true)
    assert.equal(historyPayload.history.kind, 'velaros.aiManagerDirectiveHistory')
    assert.equal(historyPayload.history.recordCount, 1)
    assert.equal(historyPayload.history.records[0].directiveId, directivePayload.directive.directiveId)
    assert.equal(historyPayload.history.records[0].status, 'completed')
    assert.equal(historyPayload.history.records[0].result?.directiveId, directivePayload.directive.directiveId)
    assert.equal(existsSync(recordPath), true)
    assert.equal(persistedRecord.status, 'completed')
    assert.equal(persistedRecord.result.directiveId, directivePayload.directive.directiveId)

    const actionResponse = await fetch(`${state.url}/ai-manager/actions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        target: {
          kind: 'self-iteration-task',
          workspaceRoot,
          taskId: 'self-task-test',
        },
        actor: {
          id: 'codex-supervisor',
          kind: 'external-ai',
        },
        directiveId: directivePayload.directive.directiveId,
        action: 'probe-tool',
        params: {
          toolName: 'read_file',
          args: {
            path: 'package.json',
          },
        },
      }),
    })
    const actionPayload = (await actionResponse.json()) as {
      ok: boolean
      action: AiManagerActionResult
    }
    const actionPath = join(
      workspaceRoot,
      '.velaros',
      'ai-manager',
      'actions',
      `${actionPayload.action.actionId}.json`
    )
    const persistedAction = JSON.parse(readFileSync(actionPath, 'utf-8')) as {
      status: string
      result: {
        actionId: string
      }
    }

    assert.equal(actionResponse.status, 200)
    assert.equal(actionPayload.ok, true)
    assert.equal(actionPayload.action.kind, 'velaros.aiManagerActionResult')
    assert.equal(actionPayload.action.action, 'probe-tool')
    assert.equal(actionPayload.action.directiveId, directivePayload.directive.directiveId)
    assert.equal(actionPayload.action.outputKind, 'velaros.selfIterationToolProbe')
    assert.equal(service.lastProbeToolRequest?.toolName, 'read_file')
    assert.deepEqual(service.lastProbeToolRequest?.args, { path: 'package.json' })
    assert.equal(existsSync(actionPath), true)
    assert.equal(persistedAction.status, 'completed')
    assert.equal(persistedAction.result.actionId, actionPayload.action.actionId)

    const actionHistoryResponse = await fetch(
      `${state.url}/ai-manager/actions?workspaceRoot=${encodeURIComponent(workspaceRoot)}&directiveId=${encodeURIComponent(directivePayload.directive.directiveId)}`
    )
    const actionHistoryPayload = (await actionHistoryResponse.json()) as {
      ok: boolean
      history: AiManagerActionHistory
    }

    assert.equal(actionHistoryResponse.status, 200)
    assert.equal(actionHistoryPayload.ok, true)
    assert.equal(actionHistoryPayload.history.kind, 'velaros.aiManagerActionHistory')
    assert.equal(actionHistoryPayload.history.recordCount, 1)
    assert.equal(actionHistoryPayload.history.records[0].actionId, actionPayload.action.actionId)
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('SelfIterationAppTaskServer exposes event tail and abort control routes', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const service = new FakeSelfIterationAppTaskServerService()
  const server = new SelfIterationAppTaskServer(service, {
    enabled: true,
    host: '127.0.0.1',
    port: 0,
  })

  try {
    const state = await server.start()
    assert.equal(state.status, 'listening')
    assert.ok(state.url)

    const eventResponse = await fetch(`${state.url}/runs/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sessionId: 'gateway:self-task-test',
        workspaceRoot,
        runId: 'run-1',
        scope: 'workspace',
      }),
    })
    const eventPayload = (await eventResponse.json()) as Record<string, unknown>

    assert.equal(eventResponse.status, 200)
    assert.equal(eventPayload.ok, true)
    assert.equal(service.lastTailRequest?.runId, 'run-1')

    const appendResponse = await fetch(`${state.url}/tasks/self-task-test/append-message`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        runId: 'run-1',
        message: '外部 supervisor 追加调试上下文。',
        requestedBy: 'external-ai',
      }),
    })
    const appendPayload = (await appendResponse.json()) as {
      ok: boolean
      control: {
        action: string
        delivery: string
        event: {
          payload: {
            action: string
            message: string
          }
        }
      }
    }

    assert.equal(appendResponse.status, 200)
    assert.equal(appendPayload.ok, true)
    assert.equal(appendPayload.control.action, 'append-message')
    assert.equal(appendPayload.control.delivery, 'ledger-only')
    assert.equal(service.lastAppendEventRequest?.runId, 'run-1')
    assert.equal(service.lastAppendEventRequest?.kind, 'user-command')
    assert.equal(appendPayload.control.event.payload.action, 'append-message')
    assert.equal(appendPayload.control.event.payload.message, '外部 supervisor 追加调试上下文。')

    const approvalResponse = await fetch(`${state.url}/tasks/self-task-test/approval`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        runId: 'run-1',
        requestedBy: 'external-ai',
        decision: 'approved',
        riskLevel: 'low',
        approvalId: 'approval-1',
        target: 'workspace-edit',
        reason: '批准低风险工作区编辑。',
      }),
    })
    const approvalPayload = (await approvalResponse.json()) as {
      ok: boolean
      control: {
        action: string
        delivery: string
        event: {
          payload: {
            action: string
            decision: string
            riskLevel: string
            reason: string
          }
        }
      }
    }

    assert.equal(approvalResponse.status, 200)
    assert.equal(approvalPayload.ok, true)
    assert.equal(approvalPayload.control.action, 'provide-approval')
    assert.equal(approvalPayload.control.delivery, 'ledger-only')
    assert.equal(approvalPayload.control.event.payload.action, 'provide-approval')
    assert.equal(approvalPayload.control.event.payload.decision, 'approved')
    assert.equal(approvalPayload.control.event.payload.riskLevel, 'low')
    assert.equal(approvalPayload.control.event.payload.reason, '批准低风险工作区编辑。')

    const turnResponse = await fetch(`${state.url}/tasks/self-task-test/supervisor-turn`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        runId: 'run-1',
        requestedBy: 'external-ai',
        observed: '内部 AI 已输出修复，但质量证据还没有写回。',
        decision: '先运行 focused 质量门禁，再判断是否继续 repair。',
        actionSummary: '准备调用 run-quality。',
        reasonSummary: '协议层改动可以先模块化验证。',
        result: '外部 supervisor 回合已记录。',
        nextWatch: '等待 quality run 事件。',
      }),
    })
    const turnPayload = (await turnResponse.json()) as {
      ok: boolean
      control: {
        action: string
        delivery: string
        event: {
          kind: string
          payload: {
            action: string
            observed: string
            decision: string
            nextWatch: string
          }
        }
      }
    }

    assert.equal(turnResponse.status, 200)
    assert.equal(turnPayload.ok, true)
    assert.equal(turnPayload.control.action, 'record-supervisor-turn')
    assert.equal(turnPayload.control.delivery, 'ledger-only')
    assert.equal(turnPayload.control.event.kind, 'note')
    assert.equal(turnPayload.control.event.payload.action, 'record-supervisor-turn')
    assert.equal(turnPayload.control.event.payload.observed, '内部 AI 已输出修复，但质量证据还没有写回。')
    assert.equal(turnPayload.control.event.payload.decision, '先运行 focused 质量门禁，再判断是否继续 repair。')
    assert.equal(turnPayload.control.event.payload.nextWatch, '等待 quality run 事件。')

    const evaluationResponse = await fetch(`${state.url}/tasks/self-task-test/supervisor-evaluation`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        runId: 'run-1',
        requestedBy: 'external-ai',
        evaluation: {
          kind: 'velaros.selfIterationExternalSupervisorEvaluation',
          outcome: 'passed',
          stopReason: 'passed',
          summary: '外部 supervisor 多轮监督已通过。',
          repairActions: 2,
          qualityRuns: 1,
          latestQualityStatus: 'passed',
          latestQualityRunId: 'supervisor-quality-1',
          finalTaskId: 'self-task-test',
          issues: [],
          nextActions: ['交给 promotion 决策。'],
        },
        loop: {
          executedTurns: 2,
          turnLimit: 3,
          stopReason: 'passed',
        },
      }),
    })
    const evaluationPayload = (await evaluationResponse.json()) as {
      ok: boolean
      control: {
        action: string
        delivery: string
        event: {
          kind: string
          payload: {
            action: string
            outcome: string
            stopReason: string
            repairActions: number
            qualityRuns: number
            latestQualityStatus: string
            latestQualityRunId: string
            finalTaskId: string
            evaluation: {
              outcome: string
            }
            loop: {
              executedTurns: number
            }
          }
        }
      }
    }

    assert.equal(evaluationResponse.status, 200)
    assert.equal(evaluationPayload.ok, true)
    assert.equal(evaluationPayload.control.action, 'record-supervisor-evaluation')
    assert.equal(evaluationPayload.control.delivery, 'ledger-only')
    assert.equal(evaluationPayload.control.event.kind, 'note')
    assert.equal(evaluationPayload.control.event.payload.action, 'record-supervisor-evaluation')
    assert.equal(evaluationPayload.control.event.payload.outcome, 'passed')
    assert.equal(evaluationPayload.control.event.payload.stopReason, 'passed')
    assert.equal(evaluationPayload.control.event.payload.repairActions, 2)
    assert.equal(evaluationPayload.control.event.payload.qualityRuns, 1)
    assert.equal(evaluationPayload.control.event.payload.latestQualityStatus, 'passed')
    assert.equal(evaluationPayload.control.event.payload.latestQualityRunId, 'supervisor-quality-1')
    assert.equal(evaluationPayload.control.event.payload.finalTaskId, 'self-task-test')
    assert.equal(evaluationPayload.control.event.payload.evaluation.outcome, 'passed')
    assert.equal(evaluationPayload.control.event.payload.loop.executedTurns, 2)

    const qualityResponse = await fetch(`${state.url}/tasks/self-task-test/quality`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workspaceRoot,
        runId: 'run-1',
        requestedBy: 'external-ai',
        qualityRunId: 'supervisor-quality-1',
        status: 'passed',
        suiteIds: ['self-iteration:task-schema'],
        qualityPolicy: 'focused',
        command:
          'node scripts/quality/run.mjs --run-id supervisor-quality-1 --suite self-iteration:task-schema',
        artifacts: {
          runJson: '.velaros/test-runs/supervisor-quality-1/run.json',
        },
        result: {
          failedSuites: [],
        },
      }),
    })
    const qualityPayload = (await qualityResponse.json()) as {
      ok: boolean
      control: {
        action: string
        delivery: string
        event: {
          kind: string
          payload: {
            action: string
            qualityRunId: string
            status: string
          }
        }
      }
    }

    assert.equal(qualityResponse.status, 200)
    assert.equal(qualityPayload.ok, true)
    assert.equal(qualityPayload.control.action, 'run-quality')
    assert.equal(qualityPayload.control.delivery, 'external-executed')
    assert.equal(qualityPayload.control.event.kind, 'verification')
    assert.equal(qualityPayload.control.event.payload.action, 'run-quality')
    assert.equal(qualityPayload.control.event.payload.qualityRunId, 'supervisor-quality-1')
    assert.equal(qualityPayload.control.event.payload.status, 'passed')

    const profileControls = [
      {
        path: 'execution-profile',
        action: 'set-execution-profile',
        profile: {
          agentMode: 'solo',
          providerId: 'airjelly',
          modelId: 'auto',
          thinkingDepth: 'balanced',
          maxSteps: 8,
        },
      },
      {
        path: 'permission-profile',
        action: 'set-permission-profile',
        profile: {
          approvalMode: 'low-risk-auto',
          allowHighRiskTools: false,
          allowDestructiveGit: false,
          allowOutsideWorkspaceWrite: false,
        },
      },
      {
        path: 'plugin-profile',
        action: 'set-plugin-profile',
        profile: {
          enabledPluginIds: ['browser'],
          disabledPluginIds: ['widget'],
          pluginConfigRefs: ['builtin:self-iteration'],
        },
      },
    ]

    for (const controlCase of profileControls) {
      const profileResponse = await fetch(
        `${state.url}/tasks/self-task-test/${controlCase.path}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            workspaceRoot,
            runId: 'run-1',
            requestedBy: 'external-ai',
            profile: controlCase.profile,
          }),
        }
      )
      const profilePayload = (await profileResponse.json()) as {
        ok: boolean
        control: {
          action: string
          delivery: string
          event: {
            payload: {
              action: string
              profile: Record<string, unknown>
              appliesTo: string
              effectiveScope: string
              hotUpdateSupported: boolean
              runtimeDeliverySkippedReason: string
            }
          }
          nextActions: string[]
        }
      }

      assert.equal(profileResponse.status, 200)
      assert.equal(profilePayload.ok, true)
      assert.equal(profilePayload.control.action, controlCase.action)
      assert.equal(profilePayload.control.delivery, 'ledger-only')
      assert.equal(service.lastAppendEventRequest?.runId, 'run-1')
      assert.equal(service.lastAppendEventRequest?.payload?.action, controlCase.action)
      assert.deepEqual(profilePayload.control.event.payload.profile, controlCase.profile)
      assert.equal(profilePayload.control.event.payload.appliesTo, 'next-repair-task')
      assert.equal(
        profilePayload.control.event.payload.effectiveScope,
        'next-dispatched-internal-run'
      )
      assert.equal(profilePayload.control.event.payload.hotUpdateSupported, false)
      assert.match(profilePayload.control.event.payload.runtimeDeliverySkippedReason, /next/)
      assert.match(profilePayload.control.nextActions.join('\n'), /next repair/)
    }

    service.tailEvents = [
      {
        id: 'event-internal-note',
        runId: 'run-1',
        kind: 'note',
        title: 'Internal runner completed',
        summary: 'Internal AI finished a verification pass.',
        payload: {
          status: 'completed',
        },
        createdAt: 10,
      },
      {
        id: 'event-profile-control',
        runId: 'run-1',
        kind: 'user-command',
        title: 'Supervisor execution profile updated',
        summary: 'Execution profile recorded for the supervised task.',
        payload: {
          action: 'set-execution-profile',
          requestedBy: 'external-ai',
          delivery: 'ledger-only',
          profile: {
            agentMode: 'team',
            providerId: 'openrouter',
          },
        },
        createdAt: 11,
      },
    ]
    const supervisorEventsResponse = await fetch(
      `${state.url}/tasks/self-task-test/supervisor-events?${
        new URLSearchParams({
          workspaceRoot,
          sessionId: 'gateway:self-task-test',
          runId: 'run-1',
          eventLimit: '25',
        }).toString()}`
    )
    const supervisorEventsPayload = (await supervisorEventsResponse.json()) as {
      ok: boolean
      stream: {
        kind: string
        taskId: string
        controlCount: number
        latestEventCreatedAt: number
        nextPollRequest: {
          afterEventCreatedAt: number
        }
        controls: Array<{
          action: string
          eventId: string
          requestedBy: string
          delivery: string
        }>
      }
    }

    assert.equal(supervisorEventsResponse.status, 200)
    assert.equal(supervisorEventsPayload.ok, true)
    assert.equal(supervisorEventsPayload.stream.kind, 'velaros.selfIterationSupervisorEventStream')
    assert.equal(supervisorEventsPayload.stream.taskId, 'self-task-test')
    assert.equal(supervisorEventsPayload.stream.controlCount, 1)
    assert.equal(supervisorEventsPayload.stream.latestEventCreatedAt, 11)
    assert.equal(supervisorEventsPayload.stream.nextPollRequest.afterEventCreatedAt, 11)
    assert.equal(supervisorEventsPayload.stream.controls[0].eventId, 'event-profile-control')
    assert.equal(supervisorEventsPayload.stream.controls[0].action, 'set-execution-profile')
    assert.equal(supervisorEventsPayload.stream.controls[0].requestedBy, 'external-ai')
    assert.equal(supervisorEventsPayload.stream.controls[0].delivery, 'ledger-only')
    assert.equal(service.lastTailRequest?.eventLimit, 25)

    const abortResponse = await fetch(`${state.url}/runs/abort`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        runId: 'run-1',
        workspaceRoot,
        requestedBy: 'external-ai',
        stopTarget: true,
      }),
    })
    const abortPayload = (await abortResponse.json()) as Record<string, unknown>

    assert.equal(abortResponse.status, 200)
    assert.equal(abortPayload.ok, true)
    assert.equal(service.lastAbortRequest?.requestedBy, 'external-ai')
  } finally {
    await server.stop()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})
