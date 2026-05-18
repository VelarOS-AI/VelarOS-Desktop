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
  run: (url: string, seenBodies: Array<Record<string, unknown>>) => T | Promise<T>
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
      }
    )
  } finally {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
})
