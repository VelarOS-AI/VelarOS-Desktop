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
        'bun run self-iteration:task-status -- --task-id self-task-client --full --json',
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
          'bun run self-iteration:task-status -- --task-id self-task-client --full --json',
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
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_append_message'))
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
  assert.ok(payload.tools.some((tool) => tool.name === 'velaros_self_iteration_abort_run'))
  assert.ok(executionProfileSchema)
  assert.deepEqual(executionProfileSchema.required, ['agentMode'])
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
      const profileMatch =
        request.method === 'POST'
          ? /^\/tasks\/self-task-client\/([^/]+)$/.exec(url.pathname)
          : null
      if (profileMatch) {
        const actionByPath: Record<string, string> = {
          approval: 'provide-approval',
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
      decision: { recommendedAction: string }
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
      source: { decision: { recommendedAction: string } }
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
