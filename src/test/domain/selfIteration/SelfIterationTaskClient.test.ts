import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

function createWorkspaceRoot(): string {
  return mkdtempSync(join(tmpdir(), 'velaros-self-task-client-'))
}

function runTaskClient(args: string[]): Promise<string> {
  return new Promise((resolveRun, rejectRun) => {
    execFile(
      'node',
      ['scripts/self-iteration/task-client.mjs', ...args],
      {
        cwd: process.cwd(),
        encoding: 'utf-8',
        timeout: 45_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          rejectRun(new Error([error.message, stderr].filter(Boolean).join('\n')))
          return
        }

        resolveRun(stdout)
      }
    )
  })
}

function runTaskTools(args: string[]): Promise<string> {
  return new Promise((resolveRun, rejectRun) => {
    execFile(
      'node',
      ['scripts/self-iteration/task-tools.mjs', ...args],
      {
        cwd: process.cwd(),
        encoding: 'utf-8',
        timeout: 10_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          rejectRun(new Error([error.message, stderr].filter(Boolean).join('\n')))
          return
        }

        resolveRun(stdout)
      }
    )
  })
}

function runAiManagerCli(args: string[]): Promise<string> {
  return new Promise((resolveRun, rejectRun) => {
    execFile(
      'node',
      ['scripts/ai-manager/manager-cli.mjs', ...args],
      {
        cwd: process.cwd(),
        encoding: 'utf-8',
        timeout: 10_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          rejectRun(new Error([error.message, stderr].filter(Boolean).join('\n')))
          return
        }

        resolveRun(stdout)
      }
    )
  })
}

function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
    })
    request.on('error', rejectBody)
  })
}

function writeJsonResponse(response: ServerResponse, payload: unknown): void {
  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(`${JSON.stringify(payload)}\n`)
}

const DefaultSupervisorProfiles = {
  executionProfile: {
    agentMode: 'solo',
    providerId: 'airjelly',
    modelId: 'auto',
    thinkingDepth: 'balanced',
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
    approvalMode: 'low-risk-auto',
    allowHighRiskTools: false,
    allowDestructiveGit: false,
    allowOutsideWorkspaceWrite: false,
    requireHumanConfirmationFor: ['full-access'],
  },
  supervisorProfile: {
    loopMode: 'observe-only',
    maxSupervisorTurns: 6,
    stopOnFirstFailure: true,
    appendStrategy: 'on-blocker',
  },
}

function createTaskStatus(
  workspaceRoot: string,
  status: 'passed' | 'failed',
  outcome: 'passed' | 'needs-repair'
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskStatus',
    generatedAt: '2026-05-19T00:00:00.000Z',
    taskId: 'self-task-client',
    status,
    request: {
      objective: 'Exercise the external AI task client.',
      mode: 'verify',
      workspaceRoot,
      maxRounds: 1,
      qualityPolicy: 'changed',
      allowPromotion: false,
      requiredEvidence: ['tests'],
      ...DefaultSupervisorProfiles,
    },
    runner: {
      sessionId: 'gateway:self-task-client',
      runId: 'run-client',
      dispatchStatus: 'not-required',
      executionStatus: 'completed',
      observeScope: 'workspace',
      taskStatusCommand:
        'node scripts/self-iteration/task-gateway.mjs status --task-id self-task-client --full --json',
      appIpcMethod: 'selfIteration.executeSelfIterationTaskRun',
      abortIpcMethod: 'selfIteration.abortSelfIterationRun',
      abortRunRequest: null,
      ledgerSnapshotRequest: {
        sessionId: 'gateway:self-task-client',
        workspaceRoot,
        runId: 'run-client',
        scope: 'workspace',
      },
    },
    result: {
      taskId: 'self-task-client',
      status,
      runner: {
        sessionId: 'gateway:self-task-client',
        runId: 'run-client',
        dispatchStatus: 'not-required',
        executionStatus: 'completed',
        observeScope: 'workspace',
        taskStatusCommand:
          'node scripts/self-iteration/task-gateway.mjs status --task-id self-task-client --full --json',
        appIpcMethod: 'selfIteration.executeSelfIterationTaskRun',
        abortIpcMethod: 'selfIteration.abortSelfIterationRun',
        abortRunRequest: null,
        ledgerSnapshotRequest: {
          sessionId: 'gateway:self-task-client',
          workspaceRoot,
          runId: 'run-client',
          scope: 'workspace',
        },
      },
      changedFiles: [],
      qualityRunIds: ['quality-client'],
      evidence: [],
      evaluation: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskEvaluation',
        generatedAt: '2026-05-19T00:00:00.000Z',
        taskId: 'self-task-client',
        runId: 'run-client',
        outcome,
        primaryCategory: outcome === 'passed' ? 'none' : 'test-failure',
        confidence: 'high',
        summary: outcome === 'passed' ? 'Quality gate passed.' : 'Focused tests failed.',
        signals: [],
        nextActions: outcome === 'passed' ? [] : ['Run a repair task.'],
      },
      nextActions: outcome === 'passed' ? [] : ['Run a repair task.'],
      startedAt: '2026-05-19T00:00:00.000Z',
      completedAt: '2026-05-19T00:00:01.000Z',
    },
    evaluation: {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskEvaluation',
      generatedAt: '2026-05-19T00:00:00.000Z',
      taskId: 'self-task-client',
      runId: 'run-client',
      outcome,
      primaryCategory: outcome === 'passed' ? 'none' : 'test-failure',
      confidence: 'high',
      summary: outcome === 'passed' ? 'Quality gate passed.' : 'Focused tests failed.',
      signals: [],
      nextActions: outcome === 'passed' ? [] : ['Run a repair task.'],
    },
    qualityEvidence: {
      runId: 'quality-client',
      status,
      runJsonPath: '.velaros/test-runs/quality-client/run.json',
      summaryPath: '.velaros/test-runs/quality-client/summary.md',
      htmlPath: null,
    },
    artifacts: {
      taskJson: '.velaros/self-iteration/tasks/self-task-client/task.json',
      requestJson: '.velaros/self-iteration/tasks/self-task-client/request.json',
      adapterPlanJson: '.velaros/self-iteration/tasks/self-task-client/adapter-plan.json',
      runnerDispatchJson: '.velaros/self-iteration/tasks/self-task-client/runner-dispatch.json',
      resultJson: '.velaros/self-iteration/tasks/self-task-client/result.json',
      qualityRunJson: '.velaros/test-runs/quality-client/run.json',
      qualitySummary: '.velaros/test-runs/quality-client/summary.md',
      qualityHtml: null,
    },
    nextActions: outcome === 'passed' ? [] : ['Run a repair task.'],
  }
}

function cloneTaskStatusWithId(
  status: Record<string, unknown>,
  taskId: string
): Record<string, unknown> {
  const next = JSON.parse(JSON.stringify(status)) as Record<string, unknown>
  next.taskId = taskId
  const result = next.result as Record<string, unknown> | undefined
  if (result) {
    result.taskId = taskId
    const resultEvaluation = result.evaluation as Record<string, unknown> | undefined
    if (resultEvaluation) {
      resultEvaluation.taskId = taskId
    }
  }
  const evaluation = next.evaluation as Record<string, unknown> | undefined
  if (evaluation) {
    evaluation.taskId = taskId
  }
  return next
}

function allowSupervisorAutoRepair(status: Record<string, unknown>): void {
  const request = status.request as {
    supervisorProfile: {
      loopMode: string
      stopOnFirstFailure: boolean
    }
  }
  request.supervisorProfile = {
    ...request.supervisorProfile,
    loopMode: 'supervised-auto-repair',
    stopOnFirstFailure: false,
  }
}

async function withTaskClientServer<T>(
  status: Record<string, unknown>,
  run: (url: string, seenBodies: Array<Record<string, unknown>>) => T | Promise<T>,
  events: Array<Record<string, unknown>> = []
): Promise<T> {
  const seenBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/tasks/execute') {
        seenBodies.push(await readJsonBody(request))
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/tasks/self-task-client/supervisor-turn'
      ) {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:04.000Z',
            action: 'record-supervisor-turn',
            taskId: 'self-task-client',
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            event: {
              id: 'event-supervisor-turn',
              runId: 'run-client',
              kind: 'note',
              title: 'Supervisor turn recorded',
              summary: body.decision,
              payload: {
                action: 'record-supervisor-turn',
                delivery: 'ledger-only',
                ...body,
              },
              createdAt: Date.now(),
            },
            nextActions: [],
          },
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/tasks/self-task-client') {
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/runs/events') {
        const body = await readJsonBody(request)
        const latestEventCreatedAt = events
          .map((event) => event.createdAt)
          .filter((createdAt): createdAt is number => Number.isFinite(createdAt))
          .sort((a, b) => b - a)[0]
        writeJsonResponse(response, {
          ok: true,
          tail: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRunEventTail',
            generatedAt: '2026-05-19T00:00:02.000Z',
            request: body,
            activeRun: null,
            recentRuns: [],
            events,
            eventCount: events.length,
            latestEventCreatedAt: latestEventCreatedAt === undefined ? null : latestEventCreatedAt,
            resumeBrief: events.length > 0 ? 'Supervisor controls available.' : null,
            nextPollRequest: body,
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    return await run(`http://127.0.0.1:${(address as AddressInfo).port}`, seenBodies)
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
  }
}

test('self-iteration task-client submits and polls app gateway tasks', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const requestPath = join(workspaceRoot, 'request.json')
  writeFileSync(
    requestPath,
    JSON.stringify({
      objective: 'Exercise the external AI task client.',
      mode: 'verify',
      workspaceRoot,
      maxRounds: 1,
      qualityPolicy: 'changed',
      allowPromotion: false,
      requiredEvidence: ['tests'],
    })
  )

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'passed', 'passed'),
      async (url, seen) => {
        const output = await runTaskClient(
          [
            'submit',
            '--url',
            url,
            '--file',
            requestPath,
            '--workspace-root',
            workspaceRoot,
            '--poll',
            '--interval-ms',
            '1',
            '--poll-timeout-ms',
            '1000',
            '--json',
          ]
        )
        const payload = JSON.parse(output) as {
          decision: {
            recommendedAction: string
          }
          status: {
            taskId: string
          }
        }
        assert.equal(seen.length, 1)
        assert.equal(seen[0].objective, 'Exercise the external AI task client.')
        assert.equal(payload.status.taskId, 'self-task-client')
        assert.equal(payload.decision.recommendedAction, 'stop-passed')
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client overlays runtime profiles from CLI flags', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const requestPath = join(workspaceRoot, 'request.json')
  writeFileSync(
    requestPath,
    JSON.stringify({
      objective: 'Exercise profile flags for the external AI task client.',
      mode: 'verify',
      workspaceRoot,
      maxRounds: 1,
      qualityPolicy: 'changed',
      allowPromotion: false,
      requiredEvidence: ['tests'],
    })
  )

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'passed', 'passed'),
      async (url, seen) => {
        const output = await runTaskClient([
          'submit',
          '--url',
          url,
          '--file',
          requestPath,
          '--workspace-root',
          workspaceRoot,
          '--agent-mode',
          'team',
          '--orchestrator-mode',
          'on',
          '--provider',
          'openrouter',
          '--model',
          'openrouter/auto',
          '--team-profile',
          'builtin:openrouter',
          '--thinking-depth',
          'deep',
          '--max-steps',
          '24',
          '--runner-timeout-ms',
          '120000',
          '--enable-plugin',
          'browser',
          '--enable-plugin',
          'office',
          '--disable-plugin',
          'widget',
          '--plugin-config',
          'builtin:self-iteration',
          '--permission-mode',
          'full-access',
          '--allow-high-risk-tools',
          '--allow-destructive-git',
          '--allow-outside-workspace-write',
          '--require-human-confirmation-for',
          'rm-rf',
          '--supervisor-loop-mode',
          'supervised-auto-repair',
          '--max-supervisor-turns',
          '4',
          '--append-strategy',
          'on-quality-failure',
          '--stop-on-first-failure',
          '--json',
        ])
        const payload = JSON.parse(output) as {
          request: {
            executionProfile: Record<string, unknown>
            pluginProfile: Record<string, unknown>
            permissionProfile: Record<string, unknown>
            supervisorProfile: Record<string, unknown>
          }
        }

        assert.equal(seen.length, 1)
        assert.deepEqual(seen[0].executionProfile, {
          agentMode: 'team',
          orchestratorMode: 'on',
          providerId: 'openrouter',
          modelId: 'openrouter/auto',
          teamProfileId: 'builtin:openrouter',
          thinkingDepth: 'deep',
          maxSteps: 24,
          timeoutMs: 120000,
        })
        assert.deepEqual(seen[0].pluginProfile, {
          enabledPluginIds: ['browser', 'office'],
          disabledPluginIds: ['widget'],
          pluginConfigRefs: ['builtin:self-iteration'],
        })
        assert.deepEqual(seen[0].permissionProfile, {
          approvalMode: 'full-access',
          allowHighRiskTools: true,
          allowDestructiveGit: true,
          allowOutsideWorkspaceWrite: true,
          requireHumanConfirmationFor: ['rm-rf'],
        })
        assert.deepEqual(seen[0].supervisorProfile, {
          loopMode: 'supervised-auto-repair',
          maxSupervisorTurns: 4,
          stopOnFirstFailure: true,
          appendStrategy: 'on-quality-failure',
        })
        assert.deepEqual(payload.request.executionProfile, seen[0].executionProfile)
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-tools lists MCP-style supervisor tools', async () => {
  const output = await runTaskTools(['list', '--json'])
  const payload = JSON.parse(output) as {
    kind: string
    tools: Array<{
      name: string
      inputSchema: {
        type: string
        properties?: Record<string, {
          properties?: Record<string, {
            required?: string[]
            properties?: Record<string, unknown>
          }>
        }>
      }
    }>
  }
  const submitTool = payload.tools.find((tool) => tool.name === 'velaros_self_iteration_submit_task')
  const repairTool = payload.tools.find((tool) => tool.name === 'velaros_self_iteration_repair_task')
  const submitRequestSchema = submitTool?.inputSchema.properties?.request
  const executionProfileSchema = submitRequestSchema?.properties?.executionProfile

  assert.equal(payload.kind, 'velaros.selfIterationSupervisorToolManifest')
  assert.ok(
    payload.tools.some(
      (tool) =>
        tool.name === 'velaros_self_iteration_submit_task' &&
        tool.inputSchema.type === 'object'
    )
  )
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_observe_task'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_supervisor_events'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_supervise_task'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_supervise_loop'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_append_message'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_probe_tool'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_takeover_turn'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_provide_approval'))
  assert.ok(
    payload.tools.some((tool) => tool.name === 'velaros_self_iteration_set_execution_profile')
  )
  assert.ok(
    payload.tools.some((tool) => tool.name === 'velaros_self_iteration_set_permission_profile')
  )
  assert.ok(
    payload.tools.some((tool) => tool.name === 'velaros_self_iteration_set_plugin_profile')
  )
  assert.ok(
    payload.tools.some((tool) => tool.name === 'velaros_self_iteration_record_supervisor_turn')
  )
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_run_quality'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_promote_or_handoff'))
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_abort_run'))
  assert.ok(executionProfileSchema)
  assert.deepEqual(executionProfileSchema.required, ['agentMode'])
  assert.ok(executionProfileSchema.properties?.orchestratorMode)
  assert.ok(submitTool?.inputSchema.properties?.executionProfile)
  assert.ok(repairTool?.inputSchema.properties?.executionProfile)
  assert.equal(JSON.stringify(submitRequestSchema).includes('#/$defs'), false)
})

test('self-iteration task-client appends supervisor messages through app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const toolInputPath = join(workspaceRoot, 'append-tool-input.json')
  const seenBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/tasks/self-task-client/append-message') {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:04.000Z',
            action: 'append-message',
            taskId: 'self-task-client',
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            event: {
              id: 'event-message',
              runId: 'run-client',
              kind: 'user-command',
              title: 'Supervisor message appended',
              summary: body.message,
              payload: {
                action: 'append-message',
                message: body.message,
              },
              createdAt: 1,
            },
            nextActions: [],
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/tasks/self-task-client/tool-probe') {
        const body = await readJsonBody(request)
        const pluginProfile = body.pluginProfile as
          | { enabledPluginIds?: string[] }
          | undefined
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          probe: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationToolProbe',
            generatedAt: '2026-05-19T00:00:04.500Z',
            taskId: 'self-task-client',
            workspaceRoot: body.workspaceRoot,
            runId: 'run-client',
            sessionId: 'gateway:self-task-client',
            requestedBy: body.requestedBy ?? null,
            toolName: body.toolName,
            status: 'passed',
            visible: true,
            categoryId: 'workspace-inspect',
            permissions: ['fs:read'],
            promptFeatures: pluginProfile?.enabledPluginIds ?? [],
            enabledToolCategories: ['general', 'workspace-inspect'],
            availableToolCount: 12,
            allowHighRisk: body.allowHighRisk === true,
            startedAt: '2026-05-19T00:00:04.000Z',
            completedAt: '2026-05-19T00:00:04.500Z',
            durationMs: 500,
            output: { ok: true },
            outputPreview: '{"ok":true}',
            error: null,
            event: null,
            nextActions: [],
          },
        })
        return
      }
      const profileMatch =
        request.method === 'POST'
          ? /^\/tasks\/self-task-client\/([^/]+)$/.exec(url.pathname)
          : null
      if (profileMatch) {
        const actionByPath: Record<string, string> = {
          approval: 'provide-approval',
          promotion: 'request-promotion',
          'supervisor-turn': 'record-supervisor-turn',
          'execution-profile': 'set-execution-profile',
          'permission-profile': 'set-permission-profile',
          'plugin-profile': 'set-plugin-profile',
        }
        const action = actionByPath[profileMatch[1]]
        if (action) {
          const body = await readJsonBody(request)
          seenBodies.push(body)
          writeJsonResponse(response, {
            ok: true,
            control: {
              schemaVersion: 1,
              kind: 'velaros.selfIterationSupervisorControlResult',
              generatedAt: '2026-05-19T00:00:05.000Z',
              action,
              taskId: 'self-task-client',
              runId: 'run-client',
              status: 'recorded',
              delivery: 'ledger-only',
              event: {
                id: `event-${action}`,
                runId: 'run-client',
                kind: 'user-command',
                title: 'Supervisor profile updated',
                summary: action,
                payload: {
                  action,
                  decision: body.decision,
                  reason: body.reason,
                  commitMessage: body.commitMessage,
                  observed: body.observed,
                  nextWatch: body.nextWatch,
                  riskLevel: body.riskLevel,
                  profile: body.profile,
                },
                createdAt: 2,
              },
              nextActions: [],
            },
          })
          return
        }
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`
    const output = await runTaskClient([
      'append-message',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--message',
      '请优先检查新鲜质量证据。',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      control: {
        action: string
        status: string
      }
    }

    assert.equal(payload.control.action, 'append-message')
    assert.equal(payload.control.status, 'recorded')
    assert.equal(seenBodies.length, 1)
    assert.equal(seenBodies[0].workspaceRoot, workspaceRoot)
    assert.equal(seenBodies[0].message, '请优先检查新鲜质量证据。')
    assert.equal(seenBodies[0].requestedBy, 'external-ai')

    writeFileSync(
      toolInputPath,
      JSON.stringify({
        url,
        workspaceRoot,
        taskId: 'self-task-client',
        message: '通过 task-tools 追加一条 supervisor 事件。',
        requestedBy: 'external-ai',
      })
    )
    const toolOutput = await runTaskTools([
      'call',
      '--name',
      'velaros_self_iteration_append_message',
      '--input',
      toolInputPath,
      '--json',
    ])
    const toolPayload = JSON.parse(toolOutput) as {
      output: {
        control: {
          action: string
        }
      }
    }

    assert.equal(toolPayload.output.control.action, 'append-message')
    assert.equal(seenBodies.length, 2)
    assert.equal(seenBodies[1].message, '通过 task-tools 追加一条 supervisor 事件。')

    const approvalOutput = await runTaskClient([
      'provide-approval',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--decision',
      'approved',
      '--risk-level',
      'low',
      '--approval-id',
      'approval-1',
      '--target',
      'workspace-edit',
      '--reason',
      '批准低风险工作区编辑。',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const approvalPayload = JSON.parse(approvalOutput) as {
      control: {
        action: string
      }
    }

    assert.equal(approvalPayload.control.action, 'provide-approval')
    assert.equal(seenBodies.length, 3)
    assert.equal(seenBodies[2].decision, 'approved')
    assert.equal(seenBodies[2].riskLevel, 'low')
    assert.equal(seenBodies[2].approvalId, 'approval-1')

    const turnOutput = await runTaskClient([
      'record-supervisor-turn',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--observed',
      '内部 AI 停在质量验证前。',
      '--decision',
      '外部 supervisor 先运行 focused 质量门禁。',
      '--action-summary',
      '准备调用 run-quality。',
      '--next-watch',
      '观察 quality 事件。',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const turnPayload = JSON.parse(turnOutput) as {
      control: {
        action: string
      }
    }

    assert.equal(turnPayload.control.action, 'record-supervisor-turn')
    assert.equal(seenBodies.length, 4)
    assert.equal(seenBodies[3].observed, '内部 AI 停在质量验证前。')
    assert.equal(seenBodies[3].decision, '外部 supervisor 先运行 focused 质量门禁。')
    assert.equal(seenBodies[3].nextWatch, '观察 quality 事件。')

    writeFileSync(
      toolInputPath,
      JSON.stringify({
        url,
        workspaceRoot,
        taskId: 'self-task-client',
        observed: '工具入口观察到内部 AI 等待输入。',
        decision: '记录回合后追加 supervisor 消息。',
        result: '回合摘要已进入账本。',
        requestedBy: 'external-ai',
      })
    )
    const turnToolOutput = await runTaskTools([
      'call',
      '--name',
      'velaros_self_iteration_record_supervisor_turn',
      '--input',
      toolInputPath,
      '--json',
    ])
    const turnToolPayload = JSON.parse(turnToolOutput) as {
      output: {
        control: {
          action: string
        }
      }
    }

    assert.equal(turnToolPayload.output.control.action, 'record-supervisor-turn')
    assert.equal(seenBodies.length, 5)
    assert.equal(seenBodies[4].observed, '工具入口观察到内部 AI 等待输入。')

    const executionOutput = await runTaskClient([
      'set-execution-profile',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--profile-json',
      JSON.stringify({
        agentMode: 'team',
        providerId: 'openrouter',
        modelId: 'openrouter/auto',
        thinkingDepth: 'deep',
        maxSteps: 16,
      }),
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const executionPayload = JSON.parse(executionOutput) as {
      control: {
        action: string
      }
    }

    assert.equal(executionPayload.control.action, 'set-execution-profile')
    assert.equal(seenBodies.length, 6)
    assert.deepEqual(seenBodies[5].profile, {
      agentMode: 'team',
      providerId: 'openrouter',
      modelId: 'openrouter/auto',
      thinkingDepth: 'deep',
      maxSteps: 16,
    })

    writeFileSync(
      toolInputPath,
      JSON.stringify({
        url,
        workspaceRoot,
        taskId: 'self-task-client',
        profile: {
          enabledPluginIds: ['browser'],
          disabledPluginIds: ['widget'],
          pluginConfigRefs: ['builtin:self-iteration'],
          allowInactivePluginSuggestions: true,
        },
        requestedBy: 'external-ai',
      })
    )
    const pluginOutput = await runTaskTools([
      'call',
      '--name',
      'velaros_self_iteration_set_plugin_profile',
      '--input',
      toolInputPath,
      '--json',
    ])
    const pluginPayload = JSON.parse(pluginOutput) as {
      output: {
        control: {
          action: string
        }
      }
    }

    assert.equal(pluginPayload.output.control.action, 'set-plugin-profile')
    assert.equal(seenBodies.length, 7)
    assert.deepEqual(seenBodies[6].profile, {
      enabledPluginIds: ['browser'],
      disabledPluginIds: ['widget'],
      pluginConfigRefs: ['builtin:self-iteration'],
      allowInactivePluginSuggestions: true,
    })

    const promotionOutput = await runTaskClient([
      'promote-or-handoff',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--decision',
      'handoff',
      '--reason',
      '交给外部 supervisor 做最终 promotion 判断。',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const promotionPayload = JSON.parse(promotionOutput) as {
      control: {
        action: string
      }
    }

    assert.equal(promotionPayload.control.action, 'request-promotion')
    assert.equal(seenBodies.length, 8)
    assert.equal(seenBodies[7].decision, 'handoff')
    assert.equal(seenBodies[7].reason, '交给外部 supervisor 做最终 promotion 判断。')

    writeFileSync(
      toolInputPath,
      JSON.stringify({
        url,
        workspaceRoot,
        taskId: 'self-task-client',
        decision: 'reject',
        reason: '工具入口确认暂不推广。',
        requestedBy: 'external-ai',
      })
    )
    const promotionToolOutput = await runTaskTools([
      'call',
      '--name',
      'velaros_self_iteration_promote_or_handoff',
      '--input',
      toolInputPath,
      '--json',
    ])
    const promotionToolPayload = JSON.parse(promotionToolOutput) as {
      output: {
        control: {
          action: string
        }
      }
    }

    assert.equal(promotionToolPayload.output.control.action, 'request-promotion')
    assert.equal(seenBodies.length, 9)
    assert.equal(seenBodies[8].decision, 'reject')
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-tools submits raw task requests through the supervisor tool surface', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const inputPath = join(workspaceRoot, 'tool-input.json')

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'passed', 'passed'),
      async (url, seen) => {
        writeFileSync(
          inputPath,
          JSON.stringify({
            url,
            request: {
              objective: 'Exercise the external AI task tool.',
              mode: 'verify',
              workspaceRoot,
              maxRounds: 1,
              qualityPolicy: 'changed',
              allowPromotion: false,
              requiredEvidence: ['tests'],
              ...DefaultSupervisorProfiles,
            },
            poll: true,
            intervalMs: 1,
            pollTimeoutMs: 1000,
          })
        )
        const output = await runTaskTools([
          'call',
          '--name',
          'velaros_self_iteration_submit_task',
          '--input',
          inputPath,
          '--json',
        ])
        const payload = JSON.parse(output) as {
          kind: string
          toolName: string
          output: {
            decision: {
              recommendedAction: string
            }
          }
        }

        assert.equal(payload.kind, 'velaros.selfIterationSupervisorToolCall')
        assert.equal(payload.toolName, 'velaros_self_iteration_submit_task')
        assert.equal(seen.length, 1)
        assert.equal(seen[0].objective, 'Exercise the external AI task tool.')
        assert.deepEqual(seen[0].executionProfile, DefaultSupervisorProfiles.executionProfile)
        assert.equal(payload.output.decision.recommendedAction, 'stop-passed')
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-tools runs one supervisor loop through the tool surface', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const inputPath = join(workspaceRoot, 'supervise-tool-input.json')

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'failed', 'needs-repair'),
      async (url, seenBodies) => {
        writeFileSync(
          inputPath,
          JSON.stringify({
            url,
            workspaceRoot,
            taskId: 'self-task-client',
          })
        )
        const output = await runTaskTools([
          'call',
          '--name',
          'velaros_self_iteration_supervise_task',
          '--input',
          inputPath,
          '--json',
        ])
        const payload = JSON.parse(output) as {
          kind: string
          toolName: string
          output: {
            kind: string
            action: {
              taken: boolean
            }
            turn: {
              control: {
                action: string
              }
            }
          }
        }

        assert.equal(payload.kind, 'velaros.selfIterationSupervisorToolCall')
        assert.equal(payload.toolName, 'velaros_self_iteration_supervise_task')
        assert.equal(payload.output.kind, 'velaros.selfIterationSupervisorLoopRun')
        assert.equal(payload.output.action.taken, false)
        assert.equal(payload.output.turn.control.action, 'record-supervisor-turn')
        assert.equal(seenBodies.length, 1)
        assert.match(String(seenBodies[0].decision), /Recommended action: repair/)
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client probes internal tools through app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const inputPath = join(workspaceRoot, 'probe-tool-input.json')
  const seenBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/tasks/self-task-client/tool-probe') {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          probe: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationToolProbe',
            generatedAt: '2026-05-19T00:00:04.500Z',
            taskId: 'self-task-client',
            workspaceRoot: body.workspaceRoot,
            runId: body.runId ?? 'run-client',
            sessionId: body.sessionId ?? 'gateway:self-task-client',
            requestedBy: body.requestedBy ?? null,
            toolName: body.toolName,
            status: 'passed',
            visible: true,
            categoryId: 'workspace-inspect',
            permissions: ['fs:read'],
            promptFeatures: [],
            enabledToolCategories: ['general', 'workspace-inspect'],
            availableToolCount: 12,
            allowHighRisk: body.allowHighRisk === true,
            startedAt: '2026-05-19T00:00:04.000Z',
            completedAt: '2026-05-19T00:00:04.500Z',
            durationMs: 500,
            output: { ok: true },
            outputPreview: '{"ok":true}',
            error: null,
            event: null,
            nextActions: [],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`
    const output = await runTaskClient([
      'probe-tool',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--tool',
      'read_file',
      '--args-json',
      '{"path":"package.json"}',
      '--enable-plugin',
      'browser',
      '--permission-mode',
      'full-access',
      '--allow-high-risk',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      probe: {
        status: string
        toolName: string
      }
    }

    assert.equal(payload.kind, 'velaros.selfIterationTaskClientToolProbeRun')
    assert.equal(payload.probe.status, 'passed')
    assert.equal(payload.probe.toolName, 'read_file')
    assert.equal(seenBodies.length, 1)
    assert.equal(seenBodies[0].workspaceRoot, workspaceRoot)
    assert.equal(seenBodies[0].toolName, 'read_file')
    assert.deepEqual(seenBodies[0].args, { path: 'package.json' })
    assert.deepEqual(seenBodies[0].pluginProfile, { enabledPluginIds: ['browser'] })
    assert.deepEqual(seenBodies[0].permissionProfile, {
      approvalMode: 'full-access',
      allowHighRiskTools: true,
    })
    assert.equal(seenBodies[0].allowHighRisk, true)

    writeFileSync(
      inputPath,
      JSON.stringify({
        url,
        workspaceRoot,
        taskId: 'self-task-client',
        toolName: 'run_command',
        args: {
          command: 'pwd',
        },
        requestedBy: 'external-ai',
      })
    )
    const toolOutput = await runTaskTools([
      'call',
      '--name',
      'velaros_self_iteration_probe_tool',
      '--input',
      inputPath,
      '--json',
    ])
    const toolPayload = JSON.parse(toolOutput) as {
      output: {
        probe: {
          toolName: string
        }
      }
    }

    assert.equal(toolPayload.output.probe.toolName, 'run_command')
    assert.equal(seenBodies.length, 2)
    assert.equal(seenBodies[1].toolName, 'run_command')
    assert.deepEqual(seenBodies[1].args, { command: 'pwd' })
  } finally {
    server.close()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client inspects internal runtime context through app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const seenBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/tasks/self-task-client/runtime-context') {
        const body = await readJsonBody(request)
        const executionProfile =
          body.executionProfile && typeof body.executionProfile === 'object'
            ? (body.executionProfile as Record<string, unknown>)
            : {}
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          runtimeContext: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRuntimeContextProbe',
            generatedAt: '2026-05-19T00:00:04.500Z',
            taskId: 'self-task-client',
            workspaceRoot: body.workspaceRoot,
            runId: body.runId ?? 'run-client',
            sessionId: body.sessionId ?? 'gateway:self-task-client',
            requestedBy: body.requestedBy ?? null,
            source: 'synthetic-probe',
            executionId: null,
            agentMode: executionProfile.agentMode ?? 'solo',
            orchestratorMode: executionProfile.orchestratorMode ?? 'off',
            orchestratorPhase: body.orchestratorPhase ?? null,
            promptFeatures: [],
            enabledToolCategories: ['general', 'workspace-inspect'],
            allowedTools: ['read_file'],
            toolCount: 1,
            tools: [],
            model: null,
            turnContext: null,
            systemPrompt: 'runtime prompt',
            systemPromptPreview: 'runtime prompt',
            messages: [],
            promptSegmentCount: 1,
            skippedPromptSegmentCount: 0,
            devEnvironmentContext: null,
            event: null,
            nextActions: [],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`
    const output = await runTaskClient([
      'runtime-context',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--message',
      '站在内部 AI 视角分析问题。',
      '--agent-mode',
      'solo',
      '--orchestrator-mode',
      'on',
      '--orchestrator-phase',
      'Discovery',
      '--force-synthetic-context',
      '--no-tool-schemas',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      runtimeContext: {
        promptSegmentCount: number
        source: string
      }
    }

    assert.equal(payload.kind, 'velaros.selfIterationTaskClientRuntimeContextRun')
    assert.equal(payload.runtimeContext.source, 'synthetic-probe')
    assert.equal(payload.runtimeContext.promptSegmentCount, 1)
    assert.equal(seenBodies.length, 1)
    assert.equal(seenBodies[0].workspaceRoot, workspaceRoot)
    assert.equal(seenBodies[0].message, '站在内部 AI 视角分析问题。')
    assert.deepEqual(seenBodies[0].executionProfile, {
      agentMode: 'solo',
      orchestratorMode: 'on',
    })
    assert.equal(seenBodies[0].orchestratorPhase, 'Discovery')
    assert.equal(seenBodies[0].preferLiveContext, false)
    assert.equal(seenBodies[0].includeToolSchemas, false)
  } finally {
    server.close()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client starts external AI takeover turns through app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const seenBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/tasks/self-task-client/takeover-turn') {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          takeoverTurn: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorTakeoverTurn',
            generatedAt: '2026-05-19T00:00:05.000Z',
            taskId: 'self-task-client',
            workspaceRoot: body.workspaceRoot,
            runId: body.runId ?? 'run-client',
            sessionId: body.sessionId ?? 'gateway:self-task-client',
            requestedBy: body.requestedBy ?? null,
            instruction: body.instruction,
            intent: body.intent ?? 'inspect',
            observations: body.observations ?? [],
            completedActions: body.completedActions ?? [],
            runtimeContext: {
              schemaVersion: 1,
              kind: 'velaros.selfIterationRuntimeContextProbe',
              generatedAt: '2026-05-19T00:00:04.500Z',
              taskId: 'self-task-client',
              workspaceRoot: body.workspaceRoot,
              runId: body.runId ?? 'run-client',
              sessionId: body.sessionId ?? 'gateway:self-task-client',
              requestedBy: body.requestedBy ?? null,
              source: 'synthetic-probe',
              executionId: null,
              agentMode: 'solo',
              orchestratorMode: 'on',
              orchestratorPhase: null,
              promptFeatures: [],
              enabledToolCategories: ['general', 'workspace-inspect'],
              allowedTools: ['read_file'],
              toolCount: 1,
              tools: [],
              model: null,
              turnContext: null,
              systemPrompt: 'runtime prompt',
              systemPromptPreview: 'runtime prompt',
              messages: [],
              promptSegmentCount: 1,
              skippedPromptSegmentCount: 0,
              devEnvironmentContext: null,
              event: null,
              nextActions: [],
            },
            actionRoutes: [
              {
                action: 'probe-tool',
                method: 'POST',
                path: '/tasks/self-task-client/tool-probe',
                description: 'Probe one tool.',
                requiredFields: ['workspaceRoot', 'toolName'],
              },
            ],
            takeoverProtocol: ['inspect context', 'probe tools'],
            event: null,
            nextActions: [],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`
    const output = await runTaskClient([
      'takeover-turn',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--instruction',
      '外部 AI 接管下一轮调试并先验证工具。',
      '--intent',
      'act',
      '--observation',
      '内部 AI 需要工具验证。',
      '--completed-action',
      '已读取 runtime context。',
      '--agent-mode',
      'solo',
      '--orchestrator-mode',
      'on',
      '--requested-by',
      'external-ai',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      takeoverTurn: {
        intent: string
        runtimeContext: {
          source: string
        }
        actionRoutes: unknown[]
      }
    }

    assert.equal(payload.kind, 'velaros.selfIterationTaskClientTakeoverTurnRun')
    assert.equal(payload.takeoverTurn.intent, 'act')
    assert.equal(payload.takeoverTurn.runtimeContext.source, 'synthetic-probe')
    assert.equal(payload.takeoverTurn.actionRoutes.length, 1)
    assert.equal(seenBodies.length, 1)
    assert.equal(seenBodies[0].instruction, '外部 AI 接管下一轮调试并先验证工具。')
    assert.equal(seenBodies[0].intent, 'act')
    assert.deepEqual(seenBodies[0].observations, ['内部 AI 需要工具验证。'])
    assert.deepEqual(seenBodies[0].completedActions, ['已读取 runtime context。'])
    assert.deepEqual(seenBodies[0].executionProfile, {
      agentMode: 'solo',
      orchestratorMode: 'on',
    })
  } finally {
    server.close()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('ai-manager CLI submits stable manager directives through app gateway', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const seenBodies: Array<Record<string, unknown>> = []
  const seenActionBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && url.pathname === '/ai-manager/manifest') {
        writeJsonResponse(response, {
          ok: true,
          manifest: {
            schemaVersion: 1,
            kind: 'velaros.aiManagerManifest',
            generatedAt: '2026-05-19T00:00:05.000Z',
            managerId: 'velaros-ai-manager',
            title: 'VelarOS AI Manager Control Plane',
            description: 'Test manifest.',
            backends: [],
            transports: [],
            capabilities: [],
            policy: {
              auditRequired: true,
              directiveEntryAction: 'takeover-turn',
              defaultActor: {
                id: 'external-ai',
                kind: 'external-ai',
              },
              supportedIntents: ['inspect', 'act'],
            },
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/ai-manager/directives') {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          directive: {
            schemaVersion: 1,
            kind: 'velaros.aiManagerDirectiveResult',
            generatedAt: '2026-05-19T00:00:05.500Z',
            directiveId: 'directive-test',
            managerId: 'velaros-ai-manager',
            backend: 'self-iteration',
            actor: body.actor,
            target: body.target,
            instruction: body.instruction,
            intent: body.intent,
            runtimeContext: {
              source: 'synthetic-probe',
            },
            takeoverTurn: null,
            actionRoutes: [],
            nextActions: [],
          },
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/ai-manager/directives') {
        writeJsonResponse(response, {
          ok: true,
          history: {
            schemaVersion: 1,
            kind: 'velaros.aiManagerDirectiveHistory',
            generatedAt: '2026-05-19T00:00:06.000Z',
            workspaceRoot: url.searchParams.get('workspaceRoot'),
            limit: Number(url.searchParams.get('limit') ?? 50),
            recordCount: 1,
            records: [
              {
                schemaVersion: 1,
                kind: 'velaros.aiManagerDirectiveRecord',
                generatedAt: '2026-05-19T00:00:06.000Z',
                directiveId: 'directive-test',
                managerId: 'velaros-ai-manager',
                backend: 'self-iteration',
                status: 'completed',
                createdAt: '2026-05-19T00:00:05.500Z',
                updatedAt: '2026-05-19T00:00:06.000Z',
                completedAt: '2026-05-19T00:00:06.000Z',
                actor: {
                  id: 'codex-supervisor',
                  kind: 'external-ai',
                },
                target: {
                  kind: 'self-iteration-task',
                  workspaceRoot: url.searchParams.get('workspaceRoot'),
                  taskId: 'self-task-client',
                },
                instruction: '外部 AI 作为管家接管这轮调试。',
                intent: 'act',
                request: {},
                result: null,
                error: null,
                artifacts: {
                  recordJson: '.velaros/ai-manager/directives/directive-test.json',
                },
              },
            ],
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/ai-manager/actions') {
        const body = await readJsonBody(request)
        const params = body.params as { toolName?: unknown } | undefined
        seenActionBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          action: {
            schemaVersion: 1,
            kind: 'velaros.aiManagerActionResult',
            generatedAt: '2026-05-19T00:00:06.500Z',
            actionId: 'action-test',
            directiveId: body.directiveId,
            managerId: 'velaros-ai-manager',
            backend: 'self-iteration',
            actor: body.actor,
            target: body.target,
            action: body.action,
            capabilityId: `self-iteration.${body.action}`,
            status: 'completed',
            outputKind: 'velaros.selfIterationToolProbe',
            output: {
              status: 'passed',
              toolName: params?.toolName,
            },
            nextActions: [],
          },
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/ai-manager/actions') {
        writeJsonResponse(response, {
          ok: true,
          history: {
            schemaVersion: 1,
            kind: 'velaros.aiManagerActionHistory',
            generatedAt: '2026-05-19T00:00:07.000Z',
            workspaceRoot: url.searchParams.get('workspaceRoot'),
            limit: Number(url.searchParams.get('limit') ?? 50),
            recordCount: 1,
            records: [
              {
                schemaVersion: 1,
                kind: 'velaros.aiManagerActionRecord',
                generatedAt: '2026-05-19T00:00:07.000Z',
                actionId: 'action-test',
                directiveId: url.searchParams.get('directiveId'),
                managerId: 'velaros-ai-manager',
                backend: 'self-iteration',
                status: 'completed',
                createdAt: '2026-05-19T00:00:06.500Z',
                updatedAt: '2026-05-19T00:00:07.000Z',
                completedAt: '2026-05-19T00:00:07.000Z',
                actor: {
                  id: 'codex-supervisor',
                  kind: 'external-ai',
                },
                target: {
                  kind: 'self-iteration-task',
                  workspaceRoot: url.searchParams.get('workspaceRoot'),
                  taskId: 'self-task-client',
                },
                action: 'probe-tool',
                capabilityId: 'self-iteration.probe-tool',
                request: {},
                result: null,
                error: null,
                artifacts: {
                  recordJson: '.velaros/ai-manager/actions/action-test.json',
                },
              },
            ],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`
    const manifestOutput = await runAiManagerCli(['manifest', '--url', url, '--json'])
    const manifestPayload = JSON.parse(manifestOutput) as {
      manifest: {
        kind: string
      }
    }
    assert.equal(manifestPayload.manifest.kind, 'velaros.aiManagerManifest')

    const directiveOutput = await runAiManagerCli([
      'directive',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--instruction',
      '外部 AI 作为管家接管这轮调试。',
      '--intent',
      'act',
      '--actor-id',
      'codex-supervisor',
      '--observation',
      '需要先确认内部工具。',
      '--json',
    ])
    const directivePayload = JSON.parse(directiveOutput) as {
      directive: {
        kind: string
        intent: string
      }
    }

    assert.equal(directivePayload.directive.kind, 'velaros.aiManagerDirectiveResult')
    assert.equal(directivePayload.directive.intent, 'act')
    assert.equal(seenBodies.length, 1)
    assert.deepEqual(seenBodies[0].target, {
      kind: 'self-iteration-task',
      workspaceRoot,
      taskId: 'self-task-client',
    })
    assert.deepEqual(seenBodies[0].actor, {
      id: 'codex-supervisor',
      kind: 'external-ai',
    })
    assert.equal(seenBodies[0].instruction, '外部 AI 作为管家接管这轮调试。')
    assert.deepEqual(seenBodies[0].observations, ['需要先确认内部工具。'])

    const historyOutput = await runAiManagerCli([
      'history',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--limit',
      '10',
      '--json',
    ])
    const historyPayload = JSON.parse(historyOutput) as {
      history: {
        kind: string
        limit: number
        records: Array<{
          directiveId: string
        }>
      }
    }

    assert.equal(historyPayload.history.kind, 'velaros.aiManagerDirectiveHistory')
    assert.equal(historyPayload.history.limit, 10)
    assert.equal(historyPayload.history.records[0].directiveId, 'directive-test')

    const actionOutput = await runAiManagerCli([
      'action',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--action',
      'probe-tool',
      '--directive-id',
      'directive-test',
      '--params-json',
      JSON.stringify({
        toolName: 'read_file',
        args: {
          path: 'package.json',
        },
      }),
      '--json',
    ])
    const actionPayload = JSON.parse(actionOutput) as {
      action: {
        kind: string
        action: string
        outputKind: string
      }
    }

    assert.equal(actionPayload.action.kind, 'velaros.aiManagerActionResult')
    assert.equal(actionPayload.action.action, 'probe-tool')
    assert.equal(actionPayload.action.outputKind, 'velaros.selfIterationToolProbe')
    assert.equal(seenActionBodies.length, 1)
    assert.equal(seenActionBodies[0].directiveId, 'directive-test')
    assert.equal(seenActionBodies[0].action, 'probe-tool')
    assert.deepEqual(seenActionBodies[0].params, {
      toolName: 'read_file',
      args: {
        path: 'package.json',
      },
    })

    const actionHistoryOutput = await runAiManagerCli([
      'action-history',
      '--url',
      url,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--directive-id',
      'directive-test',
      '--json',
    ])
    const actionHistoryPayload = JSON.parse(actionHistoryOutput) as {
      history: {
        kind: string
        records: Array<{
          actionId: string
        }>
      }
    }

    assert.equal(actionHistoryPayload.history.kind, 'velaros.aiManagerActionHistory')
    assert.equal(actionHistoryPayload.history.records[0].actionId, 'action-test')
  } finally {
    server.close()
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client turns failed evaluations into repair handoff requests', async () => {
  const workspaceRoot = createWorkspaceRoot()
  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'failed', 'needs-repair'),
      async (url) => {
        const output = await runTaskClient(
          [
            'status',
            '--url',
            url,
            '--workspace-root',
            workspaceRoot,
            '--task-id',
            'self-task-client',
            '--json',
          ]
        )
        const payload = JSON.parse(output) as {
          decision: {
            recommendedAction: string
            suggestedSupervisorAction: string
            repairRequest: {
              mode: string
              objective: string
              requiredEvidence: string[]
              executionProfile: Record<string, unknown>
              pluginProfile: Record<string, unknown>
              permissionProfile: Record<string, unknown>
              supervisorProfile: Record<string, unknown>
            }
          }
        }
        assert.equal(payload.decision.recommendedAction, 'repair')
        assert.equal(payload.decision.suggestedSupervisorAction, 'external-review')
        assert.equal(payload.decision.repairRequest.mode, 'repair')
        assert.match(payload.decision.repairRequest.objective, /Focused tests failed/)
        assert.deepEqual(payload.decision.repairRequest.requiredEvidence, [
          'tests',
          'diff',
          'quality-report',
        ])
        assert.deepEqual(
          payload.decision.repairRequest.executionProfile,
          DefaultSupervisorProfiles.executionProfile
        )
        assert.deepEqual(
          payload.decision.repairRequest.permissionProfile,
          DefaultSupervisorProfiles.permissionProfile
        )
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client observe joins task status with internal run events', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const eventRequests: Array<Record<string, unknown>> = []
  const status = createTaskStatus(workspaceRoot, 'passed', 'passed')

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && url.pathname === '/tasks/self-task-client') {
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/runs/events') {
        const body = await readJsonBody(request)
        eventRequests.push(body)
        writeJsonResponse(response, {
          ok: true,
          tail: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRunEventTail',
            generatedAt: '2026-05-19T00:00:02.000Z',
            request: body,
            activeRun: null,
            recentRuns: [],
            events: [
              {
                id: 'event-1',
                runId: 'run-client',
                kind: 'note',
                title: 'Runner completed',
                summary: 'Internal runner completed with fresh quality evidence.',
                payload: {
                  status: 'completed',
                },
                createdAt: 1,
              },
              {
                id: 'event-control',
                runId: 'run-client',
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
                createdAt: 2,
              },
              {
                id: 'event-approval',
                runId: 'run-client',
                kind: 'user-command',
                title: 'Supervisor approval granted',
                summary: '批准低风险工作区编辑。',
                payload: {
                  action: 'provide-approval',
                  requestedBy: 'external-ai',
                  delivery: 'ledger-only',
                  decision: 'approved',
                  riskLevel: 'low',
                  approvalId: 'approval-1',
                  target: 'workspace-edit',
                  reason: '批准低风险工作区编辑。',
                },
                createdAt: 3,
              },
              {
                id: 'event-quality',
                runId: 'run-client',
                kind: 'verification',
                title: 'Supervisor quality run recorded',
                summary: 'supervisor-quality-1: passed',
                payload: {
                  action: 'run-quality',
                  requestedBy: 'external-ai',
                  delivery: 'external-executed',
                  qualityRunId: 'supervisor-quality-1',
                  status: 'passed',
                  suiteIds: ['self-iteration:task-schema'],
                },
                createdAt: 4,
              },
            ],
            eventCount: 4,
            latestEventCreatedAt: 4,
            resumeBrief: 'Internal runner completed with fresh quality evidence.',
            nextPollRequest: {
              ...body,
              afterEventCreatedAt: 4,
            },
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const output = await runTaskClient([
      'observe',
      '--url',
      `http://127.0.0.1:${(address as AddressInfo).port}`,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--event-limit',
      '25',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      roles: {
        externalAi: string
        internalAi: string
      }
      decision: {
        recommendedAction: string
        profileControls: Array<{
          action: string
          profileKey: string
          appliesTo: string
          effectiveScope: string
          hotUpdateSupported: boolean
          profile: Record<string, unknown>
        }>
        nextRepairProfileOverrides: {
          executionProfile?: Record<string, unknown>
        }
      }
      eventTail: {
        eventCount: number
        resumeBrief: string
      }
      supervisorControls: Array<{
        action: string
        requestedBy: string
      }>
    }

    assert.equal(payload.kind, 'velaros.selfIterationSupervisorObservation')
    assert.equal(payload.roles.externalAi, 'developer-supervisor')
    assert.equal(payload.roles.internalAi, 'velaros-product-runtime-under-test')
    assert.equal(payload.decision.recommendedAction, 'stop-passed')
    assert.equal(payload.decision.profileControls.length, 1)
    assert.equal(payload.decision.profileControls[0].profileKey, 'executionProfile')
    assert.equal(payload.decision.profileControls[0].action, 'set-execution-profile')
    assert.equal(payload.decision.profileControls[0].appliesTo, 'next-repair-task')
    assert.equal(
      payload.decision.profileControls[0].effectiveScope,
      'next-dispatched-internal-run'
    )
    assert.equal(payload.decision.profileControls[0].hotUpdateSupported, false)
    assert.equal(payload.decision.nextRepairProfileOverrides.executionProfile?.agentMode, 'team')
    assert.equal(payload.eventTail.eventCount, 4)
    assert.match(payload.eventTail.resumeBrief, /Internal runner completed/)
    assert.equal(payload.supervisorControls.length, 3)
    assert.equal(payload.supervisorControls[0].action, 'set-execution-profile')
    assert.equal(payload.supervisorControls[0].requestedBy, 'external-ai')
    assert.equal(payload.supervisorControls[1].action, 'provide-approval')
    assert.equal(payload.supervisorControls[2].action, 'run-quality')
    assert.equal(eventRequests.length, 1)
    assert.equal(eventRequests[0].runId, 'run-client')
    assert.equal(eventRequests[0].eventLimit, 25)
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client reads dedicated supervisor event streams', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const status = createTaskStatus(workspaceRoot, 'passed', 'passed')
  const supervisorEventQueries: URLSearchParams[] = []

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && url.pathname === '/tasks/self-task-client') {
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/tasks/self-task-client/supervisor-events'
      ) {
        supervisorEventQueries.push(url.searchParams)
        writeJsonResponse(response, {
          ok: true,
          stream: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorEventStream',
            generatedAt: '2026-05-19T00:00:02.000Z',
            taskId: 'self-task-client',
            workspaceRoot,
            runId: 'run-client',
            sessionId: 'gateway:self-task-client',
            request: {
              taskId: 'self-task-client',
              workspaceRoot,
              sessionId: 'gateway:self-task-client',
              runId: 'run-client',
              eventLimit: 10,
            },
            eventTail: {
              schemaVersion: 1,
              kind: 'velaros.selfIterationRunEventTail',
              generatedAt: '2026-05-19T00:00:02.000Z',
              request: {},
              activeRun: null,
              recentRuns: [],
              events: [],
              eventCount: 1,
              latestEventCreatedAt: 7,
              resumeBrief: 'Supervisor controls available.',
              nextPollRequest: {
                afterEventCreatedAt: 7,
              },
            },
            controls: [
              {
                eventId: 'event-control',
                runId: 'run-client',
                action: 'run-quality',
                title: 'Supervisor quality run recorded',
                summary: 'supervisor-quality-1: passed',
                requestedBy: 'external-ai',
                delivery: 'external-executed',
                createdAt: 7,
                payload: {
                  action: 'run-quality',
                  requestedBy: 'external-ai',
                  qualityRunId: 'supervisor-quality-1',
                },
              },
            ],
            controlCount: 1,
            latestEventCreatedAt: 7,
            nextPollRequest: {
              taskId: 'self-task-client',
              workspaceRoot,
              sessionId: 'gateway:self-task-client',
              runId: 'run-client',
              eventLimit: 10,
              afterEventCreatedAt: 7,
            },
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const output = await runTaskClient([
      'supervisor-events',
      '--url',
      `http://127.0.0.1:${(address as AddressInfo).port}`,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--event-limit',
      '10',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      stream: {
        kind: string
        latestEventCreatedAt: number
      }
      controls: Array<{
        action: string
        delivery: string
      }>
    }

    assert.equal(payload.kind, 'velaros.selfIterationTaskClientSupervisorEventsRun')
    assert.equal(payload.stream.kind, 'velaros.selfIterationSupervisorEventStream')
    assert.equal(payload.stream.latestEventCreatedAt, 7)
    assert.equal(payload.controls.length, 1)
    assert.equal(payload.controls[0].action, 'run-quality')
    assert.equal(payload.controls[0].delivery, 'external-executed')
    assert.equal(supervisorEventQueries.length, 1)
    assert.equal(supervisorEventQueries[0].get('workspaceRoot'), workspaceRoot)
    assert.equal(supervisorEventQueries[0].get('eventLimit'), '10')
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client observe stops repair when supervisor turn budget is exhausted', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const status = createTaskStatus(workspaceRoot, 'failed', 'needs-repair')
  const request = status.request as {
    supervisorProfile: {
      loopMode: string
      maxSupervisorTurns: number
      stopOnFirstFailure: boolean
    }
  }
  request.supervisorProfile = {
    ...request.supervisorProfile,
    loopMode: 'supervised-auto-repair',
    maxSupervisorTurns: 1,
    stopOnFirstFailure: false,
  }

  try {
    await withTaskClientServer(
      status,
      async (url) => {
        const output = await runTaskClient([
          'observe',
          '--url',
          url,
          '--workspace-root',
          workspaceRoot,
          '--task-id',
          'self-task-client',
          '--json',
        ])
        const payload = JSON.parse(output) as {
          decision: {
            recommendedAction: string
            suggestedSupervisorAction: string
            repairRequest: Nullable<Record<string, unknown>>
            loopPolicy: {
              maxSupervisorTurns: number
              supervisorTurnCount: number
              remainingSupervisorTurns: number
              budgetExhausted: boolean
              stopReason: string
            }
          }
        }

        assert.equal(payload.decision.recommendedAction, 'stop-budget-exhausted')
        assert.equal(payload.decision.suggestedSupervisorAction, 'record-supervisor-turn')
        assert.equal(payload.decision.repairRequest, null)
        assert.equal(payload.decision.loopPolicy.maxSupervisorTurns, 1)
        assert.equal(payload.decision.loopPolicy.supervisorTurnCount, 1)
        assert.equal(payload.decision.loopPolicy.remainingSupervisorTurns, 0)
        assert.equal(payload.decision.loopPolicy.budgetExhausted, true)
        assert.equal(payload.decision.loopPolicy.stopReason, 'max-supervisor-turns-exhausted')
      },
      [
        {
          id: 'event-turn',
          runId: 'run-client',
          kind: 'user-command',
          title: 'Supervisor turn recorded',
          summary: '外部 supervisor 已完成一轮观察。',
          payload: {
            action: 'record-supervisor-turn',
            requestedBy: 'external-ai',
            delivery: 'ledger-only',
            observed: 'Focused tests failed.',
            decision: 'Try one repair.',
          },
          createdAt: 1,
        },
      ]
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client supervise observes and records without automatic action by default', async () => {
  const workspaceRoot = createWorkspaceRoot()

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'failed', 'needs-repair'),
      async (url, seenBodies) => {
        const output = await runTaskClient([
          'supervise',
          '--url',
          url,
          '--workspace-root',
          workspaceRoot,
          '--task-id',
          'self-task-client',
          '--json',
        ])
        const payload = JSON.parse(output) as {
          kind: string
          decision: {
            recommendedAction: string
          }
          action: {
            taken: boolean
            kind: string
            skippedReason: string
          }
          turn: {
            control: {
              action: string
            }
          }
        }

        assert.equal(payload.kind, 'velaros.selfIterationSupervisorLoopRun')
        assert.equal(payload.decision.recommendedAction, 'repair')
        assert.equal(payload.action.taken, false)
        assert.equal(payload.action.kind, 'none')
        assert.match(payload.action.skippedReason, /--act/)
        assert.equal(payload.turn.control.action, 'record-supervisor-turn')
        assert.equal(seenBodies.length, 1)
        assert.match(String(seenBodies[0].observed), /Result status: failed/)
        assert.match(String(seenBodies[0].decision), /Recommended action: repair/)
        assert.match(String(seenBodies[0].actionSummary), /No automatic action taken/)
        assert.match(String(seenBodies[0].reasonSummary), /autoRepairAllowed=false/)
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client supervise can submit a policy-allowed repair action', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const status = createTaskStatus(workspaceRoot, 'failed', 'needs-repair')
  allowSupervisorAutoRepair(status)

  try {
    await withTaskClientServer(status, async (url, seenBodies) => {
      const output = await runTaskClient([
        'supervise',
        '--url',
        url,
        '--workspace-root',
        workspaceRoot,
        '--task-id',
        'self-task-client',
        '--act',
        '--agent-mode',
        'team',
        '--model',
        'openrouter/auto',
        '--max-steps',
        '20',
        '--json',
      ])
      const payload = JSON.parse(output) as {
        kind: string
        action: {
          taken: boolean
          kind: string
        }
        turn: {
          control: {
            action: string
          }
        }
      }

      assert.equal(payload.kind, 'velaros.selfIterationSupervisorLoopRun')
      assert.equal(payload.action.taken, true)
      assert.equal(payload.action.kind, 'repair-task')
      assert.equal(payload.turn.control.action, 'record-supervisor-turn')
      assert.equal(seenBodies.length, 2)
      assert.equal(seenBodies[0].mode, 'repair')
      const executionProfile = seenBodies[0].executionProfile as Record<string, unknown>
      assert.equal(executionProfile.agentMode, 'team')
      assert.equal(executionProfile.modelId, 'openrouter/auto')
      assert.equal(executionProfile.maxSteps, 20)
      assert.match(String(seenBodies[1].actionSummary), /Executed repair-task/)
      assert.match(String(seenBodies[1].reasonSummary), /autoRepairAllowed=true/)
    })
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client supervise-loop runs bounded repairs and emits an external supervisor evaluation', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const initialStatus = createTaskStatus(workspaceRoot, 'failed', 'needs-repair')
  const firstRepairStatus = cloneTaskStatusWithId(
    createTaskStatus(workspaceRoot, 'failed', 'needs-repair'),
    'self-task-client-repair-1'
  )
  const secondRepairStatus = cloneTaskStatusWithId(
    createTaskStatus(workspaceRoot, 'passed', 'passed'),
    'self-task-client-repair-2'
  )
  allowSupervisorAutoRepair(initialStatus)
  allowSupervisorAutoRepair(firstRepairStatus)
  const statusesById = new Map<string, Record<string, unknown>>([
    ['self-task-client', initialStatus],
    ['self-task-client-repair-1', firstRepairStatus],
    ['self-task-client-repair-2', secondRepairStatus],
  ])
  const executeBodies: Array<Record<string, unknown>> = []
  const turnBodies: Array<Record<string, unknown>> = []
  const evaluationBodies: Array<Record<string, unknown>> = []
  let executeCount = 0
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const taskMatch =
        request.method === 'GET' ? /^\/tasks\/([^/]+)$/.exec(url.pathname) : null
      if (taskMatch) {
        const status = statusesById.get(decodeURIComponent(taskMatch[1]))
        if (!status) {
          response.writeHead(404)
          response.end()
          return
        }
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/runs/events') {
        const body = await readJsonBody(request)
        writeJsonResponse(response, {
          ok: true,
          tail: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRunEventTail',
            generatedAt: '2026-05-19T00:00:02.000Z',
            request: body,
            activeRun: null,
            recentRuns: [],
            events: [],
            eventCount: 0,
            latestEventCreatedAt: null,
            resumeBrief: null,
            nextPollRequest: body,
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/tasks/execute') {
        const body = await readJsonBody(request)
        executeBodies.push(body)
        executeCount += 1
        const templateStatus = executeCount === 1 ? firstRepairStatus : secondRepairStatus
        const returnedStatus: Record<string, unknown> = {
          ...templateStatus,
          request: body,
        }
        statusesById.set(String(returnedStatus.taskId), returnedStatus)
        writeJsonResponse(response, {
          ok: true,
          status: returnedStatus,
          result: returnedStatus.result,
          evaluation: returnedStatus.evaluation,
          artifacts: returnedStatus.artifacts,
        })
        return
      }
      const turnMatch =
        request.method === 'POST'
          ? /^\/tasks\/([^/]+)\/supervisor-turn$/.exec(url.pathname)
          : null
      if (turnMatch) {
        const body = await readJsonBody(request)
        turnBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:04.000Z',
            action: 'record-supervisor-turn',
            taskId: decodeURIComponent(turnMatch[1]),
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            nextActions: [],
          },
        })
        return
      }
      const evaluationMatch =
        request.method === 'POST'
          ? /^\/tasks\/([^/]+)\/supervisor-evaluation$/.exec(url.pathname)
          : null
      if (evaluationMatch) {
        const body = await readJsonBody(request)
        evaluationBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:05.000Z',
            action: 'record-supervisor-evaluation',
            taskId: decodeURIComponent(evaluationMatch[1]),
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            nextActions: [],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const output = await runTaskClient([
      'supervise-loop',
      '--url',
      `http://127.0.0.1:${(address as AddressInfo).port}`,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--act',
      '--loop-turn-limit',
      '3',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      loop: {
        executedTurns: number
        stopReason: string
        repairActionCount: number
      }
      evaluation: {
        kind: string
        outcome: string
        finalTaskId: string
        repairActions: number
        issues: Array<Record<string, unknown>>
      }
      evaluationControl: {
        control: {
          action: string
        }
      }
      turns: Array<{
        action: {
          taken: boolean
        }
      }>
    }

    assert.equal(payload.kind, 'velaros.selfIterationExternalSupervisorLoopRun')
    assert.equal(payload.loop.executedTurns, 2)
    assert.equal(payload.loop.stopReason, 'passed')
    assert.equal(payload.loop.repairActionCount, 2)
    assert.equal(payload.evaluation.kind, 'velaros.selfIterationExternalSupervisorEvaluation')
    assert.equal(payload.evaluation.outcome, 'passed')
    assert.equal(payload.evaluation.finalTaskId, 'self-task-client-repair-2')
    assert.equal(payload.evaluation.repairActions, 2)
    assert.equal(payload.evaluation.issues.length, 1)
    assert.equal(payload.evaluationControl.control.action, 'record-supervisor-evaluation')
    assert.equal(payload.turns.every((turn) => turn.action.taken), true)
    assert.equal(executeBodies.length, 2)
    assert.equal(turnBodies.length, 2)
    assert.equal(evaluationBodies.length, 1)
    assert.equal((evaluationBodies[0].evaluation as Record<string, unknown>).outcome, 'passed')
    assert.equal((evaluationBodies[0].loop as Record<string, unknown>).executedTurns, 2)
    assert.equal(executeBodies[0].mode, 'repair')
    assert.equal(executeBodies[1].mode, 'repair')
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client supervise-loop can verify repair actions with focused quality evidence', async () => {
  const workspaceRoot = process.cwd()
  const initialStatus = createTaskStatus(workspaceRoot, 'failed', 'needs-repair')
  const repairStatus = cloneTaskStatusWithId(
    createTaskStatus(workspaceRoot, 'passed', 'passed'),
    'self-task-client-verified-repair'
  )
  allowSupervisorAutoRepair(initialStatus)
  const statusesById = new Map<string, Record<string, unknown>>([
    ['self-task-client', initialStatus],
    ['self-task-client-verified-repair', repairStatus],
  ])
  const qualityBodies: Array<Record<string, unknown>> = []
  const qualityTaskIds: string[] = []
  const evaluationBodies: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const taskMatch =
        request.method === 'GET' ? /^\/tasks\/([^/]+)$/.exec(url.pathname) : null
      if (taskMatch) {
        const status = statusesById.get(decodeURIComponent(taskMatch[1]))
        if (!status) {
          response.writeHead(404)
          response.end()
          return
        }
        writeJsonResponse(response, {
          ok: true,
          status,
          result: status.result,
          evaluation: status.evaluation,
          artifacts: status.artifacts,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/runs/events') {
        const body = await readJsonBody(request)
        writeJsonResponse(response, {
          ok: true,
          tail: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRunEventTail',
            generatedAt: '2026-05-19T00:00:02.000Z',
            request: body,
            activeRun: null,
            recentRuns: [],
            events: [],
            eventCount: 0,
            latestEventCreatedAt: null,
            resumeBrief: null,
            nextPollRequest: body,
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/tasks/execute') {
        const body = await readJsonBody(request)
        const returnedStatus: Record<string, unknown> = {
          ...repairStatus,
          request: body,
        }
        statusesById.set(String(returnedStatus.taskId), returnedStatus)
        writeJsonResponse(response, {
          ok: true,
          status: returnedStatus,
          result: returnedStatus.result,
          evaluation: returnedStatus.evaluation,
          artifacts: returnedStatus.artifacts,
        })
        return
      }
      const turnMatch =
        request.method === 'POST'
          ? /^\/tasks\/([^/]+)\/supervisor-turn$/.exec(url.pathname)
          : null
      if (turnMatch) {
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:04.000Z',
            action: 'record-supervisor-turn',
            taskId: decodeURIComponent(turnMatch[1]),
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            nextActions: [],
          },
        })
        return
      }
      const qualityMatch =
        request.method === 'POST' ? /^\/tasks\/([^/]+)\/quality$/.exec(url.pathname) : null
      if (qualityMatch) {
        const body = await readJsonBody(request)
        qualityBodies.push(body)
        qualityTaskIds.push(decodeURIComponent(qualityMatch[1]))
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:05.000Z',
            action: 'run-quality',
            taskId: decodeURIComponent(qualityMatch[1]),
            runId: 'run-client',
            status: 'recorded',
            delivery: 'external-executed',
            event: {
              id: 'event-quality',
              runId: 'run-client',
              kind: 'verification',
              title: 'Supervisor quality run recorded',
              summary: `${String(body.qualityRunId)}: ${String(body.status)}`,
              payload: {
                action: 'run-quality',
                qualityRunId: body.qualityRunId,
                status: body.status,
                suiteIds: body.suiteIds,
              },
              createdAt: 5,
            },
            nextActions: [],
          },
        })
        return
      }
      const evaluationMatch =
        request.method === 'POST'
          ? /^\/tasks\/([^/]+)\/supervisor-evaluation$/.exec(url.pathname)
          : null
      if (evaluationMatch) {
        const body = await readJsonBody(request)
        evaluationBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          control: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationSupervisorControlResult',
            generatedAt: '2026-05-19T00:00:06.000Z',
            action: 'record-supervisor-evaluation',
            taskId: decodeURIComponent(evaluationMatch[1]),
            runId: 'run-client',
            status: 'recorded',
            delivery: 'ledger-only',
            nextActions: [],
          },
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const output = await runTaskClient([
      'supervise-loop',
      '--url',
      `http://127.0.0.1:${(address as AddressInfo).port}`,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--act',
      '--verify-after-action',
      '--suite',
      'self-iteration:task-schema',
      '--quality-policy',
      'focused',
      '--loop-turn-limit',
      '2',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      loop: {
        executedTurns: number
        stopReason: string
        qualityRunCount: number
        verifyAfterAction: boolean
      }
      evaluation: {
        outcome: string
        qualityRuns: number
        latestQualityStatus: string
        latestQualityRunId: string
        finalTaskId: string
      }
      turns: Array<{
        quality?: {
          quality: {
            status: string
            runId: string
          }
        }
      }>
    }

    assert.equal(payload.loop.executedTurns, 1)
    assert.equal(payload.loop.stopReason, 'passed')
    assert.equal(payload.loop.qualityRunCount, 1)
    assert.equal(payload.loop.verifyAfterAction, true)
    assert.equal(payload.evaluation.outcome, 'passed')
    assert.equal(payload.evaluation.qualityRuns, 1)
    assert.equal(payload.evaluation.latestQualityStatus, 'passed')
    assert.equal(payload.evaluation.finalTaskId, 'self-task-client-verified-repair')
    assert.equal(payload.turns[0].quality?.quality.status, 'passed')
    assert.equal(payload.turns[0].quality?.quality.runId, payload.evaluation.latestQualityRunId)
    assert.equal(qualityTaskIds[0], 'self-task-client-verified-repair')
    assert.equal(qualityBodies.length, 1)
    assert.deepEqual(qualityBodies[0].suiteIds, ['self-iteration:task-schema'])
    assert.equal(qualityBodies[0].qualityPolicy, 'focused')
    assert.equal(evaluationBodies.length, 1)
    assert.equal((evaluationBodies[0].evaluation as Record<string, unknown>).qualityRuns, 1)
    assert.equal(
      (evaluationBodies[0].evaluation as Record<string, unknown>).latestQualityStatus,
      'passed'
    )
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
  }
})

test('self-iteration task-client repair submits the generated repair request', async () => {
  const workspaceRoot = createWorkspaceRoot()
  const seenBodies: Array<Record<string, unknown>> = []
  const failedStatus = createTaskStatus(workspaceRoot, 'failed', 'needs-repair')
  const passedStatus = createTaskStatus(workspaceRoot, 'passed', 'passed')
  const supervisorEvents = [
    {
      id: 'event-execution-profile',
      runId: 'run-client',
      kind: 'user-command',
      title: 'Supervisor execution profile updated',
      summary: 'Execution profile recorded for repair.',
      payload: {
        action: 'set-execution-profile',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        profile: {
          agentMode: 'team',
          providerId: 'openrouter',
          modelId: 'openrouter/auto',
          thinkingDepth: 'deep',
          maxSteps: 18,
        },
      },
      createdAt: 10,
    },
    {
      id: 'event-permission-profile',
      runId: 'run-client',
      kind: 'user-command',
      title: 'Supervisor permission profile updated',
      summary: 'Permission profile recorded for repair.',
      payload: {
        action: 'set-permission-profile',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        profile: {
          approvalMode: 'full-access',
          allowHighRiskTools: true,
          allowDestructiveGit: false,
          allowOutsideWorkspaceWrite: false,
        },
      },
      createdAt: 11,
    },
    {
      id: 'event-plugin-profile',
      runId: 'run-client',
      kind: 'user-command',
      title: 'Supervisor plugin profile updated',
      summary: 'Plugin profile recorded for repair.',
      payload: {
        action: 'set-plugin-profile',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        profile: {
          enabledPluginIds: ['browser', 'filesystem'],
          disabledPluginIds: ['widget'],
          pluginConfigRefs: ['builtin:self-iteration', 'local:browser'],
        },
      },
      createdAt: 12,
    },
  ]

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && url.pathname === '/tasks/self-task-client') {
        writeJsonResponse(response, {
          ok: true,
          status: failedStatus,
          result: failedStatus.result,
          evaluation: failedStatus.evaluation,
          artifacts: failedStatus.artifacts,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/runs/events') {
        const body = await readJsonBody(request)
        writeJsonResponse(response, {
          ok: true,
          tail: {
            schemaVersion: 1,
            kind: 'velaros.selfIterationRunEventTail',
            generatedAt: '2026-05-19T00:00:02.000Z',
            request: body,
            activeRun: null,
            recentRuns: [],
            events: supervisorEvents,
            eventCount: supervisorEvents.length,
            latestEventCreatedAt: 12,
            resumeBrief: 'Supervisor controls available.',
            nextPollRequest: body,
          },
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/tasks/execute') {
        const body = await readJsonBody(request)
        seenBodies.push(body)
        writeJsonResponse(response, {
          ok: true,
          status: {
            ...passedStatus,
            request: body,
          },
          result: passedStatus.result,
          evaluation: passedStatus.evaluation,
          artifacts: passedStatus.artifacts,
        })
        return
      }
      response.writeHead(404)
      response.end()
    })()
  })

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    const address = server.address()
    assert.equal(typeof address, 'object')
    assert.ok(address)
    const output = await runTaskClient([
      'repair',
      '--url',
      `http://127.0.0.1:${(address as AddressInfo).port}`,
      '--workspace-root',
      workspaceRoot,
      '--task-id',
      'self-task-client',
      '--json',
    ])
    const payload = JSON.parse(output) as {
      kind: string
      source: {
        decision: {
          recommendedAction: string
          profileControls: Array<{
            profileKey: string
            action: string
            appliesTo: string
          }>
        }
      }
      repair: {
        request: {
          mode: string
          objective: string
          executionProfile: Record<string, unknown>
          pluginProfile: Record<string, unknown>
          permissionProfile: Record<string, unknown>
        }
      }
      decision: { recommendedAction: string }
    }

    assert.equal(payload.kind, 'velaros.selfIterationTaskClientRepairRun')
    assert.equal(payload.source.decision.recommendedAction, 'repair')
    assert.deepEqual(
      payload.source.decision.profileControls.map((control) => control.profileKey),
      ['executionProfile', 'pluginProfile', 'permissionProfile']
    )
    assert.equal(payload.source.decision.profileControls[0].appliesTo, 'next-repair-task')
    assert.equal(payload.repair.request.mode, 'repair')
    assert.match(payload.repair.request.objective, /Repair self-iteration task/)
    assert.equal(payload.decision.recommendedAction, 'stop-passed')
    assert.equal(seenBodies.length, 1)
    assert.equal(seenBodies[0].mode, 'repair')
    assert.deepEqual(seenBodies[0].executionProfile, {
      agentMode: 'team',
      providerId: 'openrouter',
      modelId: 'openrouter/auto',
      thinkingDepth: 'deep',
      maxSteps: 18,
    })
    assert.deepEqual(payload.repair.request.permissionProfile, {
      approvalMode: 'full-access',
      allowHighRiskTools: true,
      allowDestructiveGit: false,
      allowOutsideWorkspaceWrite: false,
    })
    assert.deepEqual(payload.repair.request.pluginProfile, {
      enabledPluginIds: ['browser', 'filesystem'],
      disabledPluginIds: ['widget'],
      pluginConfigRefs: ['builtin:self-iteration', 'local:browser'],
    })
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
    })
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})

test('self-iteration task-client repair accepts one-shot runtime profile overrides', async () => {
  const workspaceRoot = createWorkspaceRoot()

  try {
    await withTaskClientServer(
      createTaskStatus(workspaceRoot, 'failed', 'needs-repair'),
      async (url, seenBodies) => {
        const output = await runTaskClient([
          'repair',
          '--url',
          url,
          '--workspace-root',
          workspaceRoot,
          '--task-id',
          'self-task-client',
          '--agent-mode',
          'team',
          '--model',
          'openrouter/auto',
          '--max-steps',
          '20',
          '--enable-plugin',
          'browser',
          '--permission-mode',
          'full-access',
          '--allow-high-risk-tools',
          '--json',
        ])
        const payload = JSON.parse(output) as {
          repair: {
            request: {
              executionProfile: Record<string, unknown>
              pluginProfile: Record<string, unknown>
              permissionProfile: Record<string, unknown>
            }
          }
        }

        assert.equal(seenBodies.length, 1)
        assert.equal(seenBodies[0].mode, 'repair')
        const executionProfile = seenBodies[0].executionProfile as Record<string, unknown>
        const pluginProfile = seenBodies[0].pluginProfile as Record<string, unknown>
        const permissionProfile = seenBodies[0].permissionProfile as Record<string, unknown>
        assert.equal(executionProfile.agentMode, 'team')
        assert.equal(executionProfile.modelId, 'openrouter/auto')
        assert.equal(executionProfile.maxSteps, 20)
        assert.deepEqual(pluginProfile.enabledPluginIds, ['browser'])
        assert.deepEqual(pluginProfile.disabledPluginIds, ['widget'])
        assert.equal(permissionProfile.approvalMode, 'full-access')
        assert.equal(permissionProfile.allowHighRiskTools, true)
        assert.equal(permissionProfile.allowDestructiveGit, false)
        assert.deepEqual(payload.repair.request.executionProfile, seenBodies[0].executionProfile)
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})
