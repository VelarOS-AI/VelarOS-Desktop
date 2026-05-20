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
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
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

class FakeSelfIterationAppTaskServerService implements SelfIterationAppTaskServerServicePort {
  public lastExecutionRequest: Nullable<SelfIterationTaskExecutionRequest> = null
  public lastTailRequest: Nullable<SelfIterationRunEventTailRequest> = null
  public lastAbortRequest: Nullable<SelfIterationAbortRunRequest> = null
  public lastAppendEventRequest: Nullable<SelfIterationAppendEventRequest> = null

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
        qualityCommand: 'bun run quality:changed',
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
        qualityCommand: 'bun run quality:changed',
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
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunEventTail',
      generatedAt: '2026-05-19T00:00:02.000Z',
      request,
      activeRun: createRun(request.workspaceRoot),
      recentRuns: [],
      events: [],
      eventCount: 0,
      latestEventCreatedAt: null,
      resumeBrief: null,
      nextPollRequest: request,
    }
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
            }
          }
        }
      }

      assert.equal(profileResponse.status, 200)
      assert.equal(profilePayload.ok, true)
      assert.equal(profilePayload.control.action, controlCase.action)
      assert.equal(profilePayload.control.delivery, 'ledger-only')
      assert.equal(service.lastAppendEventRequest?.runId, 'run-1')
      assert.equal(service.lastAppendEventRequest?.payload?.action, controlCase.action)
      assert.deepEqual(profilePayload.control.event.payload.profile, controlCase.profile)
    }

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
