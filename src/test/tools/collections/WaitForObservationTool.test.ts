/**
 * @test-meta
 * title: 等待观测工具
 * summary: 工具 · 集合工具集合：等待观测工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { SystemBackgroundTaskRecord } from '@velaros/core/types'

import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
import { observeHttp } from '../../../main/tools/collections/builtin/WaitForObservationNetworkObservers'
import { waitForObservationTools } from '../../../main/tools/collections/builtin/WaitForObservation.tool'

const waitForObservation = waitForObservationTools.wait_for_observation
const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

function backgroundTask(overrides: Partial<SystemBackgroundTaskRecord>): SystemBackgroundTaskRecord {
  return {
    id: 'task-1',
    runId: 'run-1',
    sessionId: null,
    scope: 'workspace',
    command: 'bun run dev',
    cwd: '/project',
    pid: 123,
    logPath: null,
    ports: [],
    reason: null,
    terminateCommand: null,
    forceTerminateCommand: null,
    fallbackTerminateCommand: null,
    requested: true,
    autoStarted: false,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    status: 'running',
    recentOutput: null,
    ...overrides,
  }
}

test('wait_for_observation is registered as a builtin tool', () => {
  assert.equal(builtinTools.wait_for_observation.execute, waitForObservation.execute)
})

test('wait_for_observation keeps schemas and observers split', () => {
  const schemaPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservation.ts'
  )
  const observerPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservationObservers.ts'
  )
  const systemObserverPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservationSystemObservers.ts'
  )
  const networkObserverPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservationNetworkObservers.ts'
  )
  const browserObserverPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservationBrowserObservers.ts'
  )
  const runnerPath = resolve(
    RootDir,
    'src/main/tools/collections/builtin/WaitForObservationRunner.ts'
  )

  assert.equal(existsSync(observerPath), true)
  assert.equal(existsSync(systemObserverPath), true)
  assert.equal(existsSync(networkObserverPath), true)
  assert.equal(existsSync(browserObserverPath), true)
  assert.equal(existsSync(runnerPath), true)
  for (const path of [
    schemaPath,
    observerPath,
    systemObserverPath,
    networkObserverPath,
    browserObserverPath,
    runnerPath,
  ]) {
    assert.equal(readFileSync(path, 'utf8').split('\n').length <= 220, true, path)
  }
})

test('wait_for_observation waits for the requested duration target', async () => {
  const startedAt = Date.now()
  const ctx = {
    abortSignal: new AbortController().signal,
  } as any

  const result = (await waitForObservation.execute(
    {
      reason: 'Let a short asynchronous UI update settle.',
      timeoutMs: 10,
      intervalMs: 5,
      target: {
        kind: 'duration',
      },
    },
    ctx
  )) as {
    status: string
    elapsedMs: number
    observation: { matched: boolean }
  }

  assert.equal(result.status, 'observed')
  assert.equal(result.observation.matched, true)
  assert.ok(Date.now() - startedAt >= 8)
  assert.ok(result.elapsedMs >= 8)
})

test('wait_for_observation observes absolute file targets without a workspace root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-observe-file-'))
  const targetPath = join(root, 'general.txt')

  try {
    await writeFile(targetPath, 'ready\n', 'utf8')

    const result = (await waitForObservation.execute(
      {
        reason: 'Wait for a system scratch file created by another tool.',
        timeoutMs: 20,
        intervalMs: 5,
        target: {
          kind: 'file',
          path: targetPath,
          expected: 'exists',
        },
      },
      {
        abortSignal: new AbortController().signal,
        hasWorkspaceRoot: () => false,
        workspace: {
          getRootPath: () => {
            throw new Error('workspace root should not be required for absolute file targets')
          },
        },
      } as any
    )) as {
      status: string
      observation: {
        matched: boolean
        evidence: { path?: string; exists?: boolean }
      }
    }

    assert.equal(result.status, 'observed')
    assert.equal(result.observation.matched, true)
    assert.equal(result.observation.evidence.exists, true)
    assert.equal(result.observation.evidence.path, targetPath)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('wait_for_observation observes a background task after polling', async () => {
  let calls = 0
  const ctx = {
    abortSignal: new AbortController().signal,
    system: {
      listBackgroundTasks: async () => {
        calls += 1
        return [
          backgroundTask({
            status: calls >= 2 ? 'exited' : 'running',
            recentOutput: calls >= 2 ? 'ready in 420ms' : 'starting',
          }),
        ]
      },
    },
  } as any

  const result = (await waitForObservation.execute(
    {
      reason: 'Wait for the dev server process to settle.',
      timeoutMs: 80,
      intervalMs: 5,
      target: {
        kind: 'background_task',
        taskId: 'task-1',
        expected: 'exited',
      },
    },
    ctx
  )) as {
    status: string
    attempts: number
    observation: {
      matched: boolean
      summary: string
      evidence: { status?: string; recentOutput?: string }
    }
  }

  assert.equal(result.status, 'observed')
  assert.equal(result.observation.matched, true)
  assert.equal(result.observation.evidence.status, 'exited')
  assert.equal(result.observation.evidence.recentOutput, 'ready in 420ms')
  assert.ok(result.attempts >= 2)
})

test('wait_for_observation http observer refuses metadata addresses before fetch', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = ((async () => {
    fetchCalls += 1
    return new Response('unexpected')
  }) as typeof fetch)

  try {
    const observation = await observeHttp(
      {
        kind: 'http',
        url: 'http://169.254.169.254/latest/meta-data/',
      },
      {
        abortSignal: new AbortController().signal,
      } as any
    )

    assert.equal(fetchCalls, 0)
    assert.equal(observation.matched, false)
    assert.match(observation.summary, /refusing to fetch internal address/)
    assert.match(String(observation.evidence?.error), /169\.254\.169\.254/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('wait_for_observation times out with the last background task evidence', async () => {
  const ctx = {
    abortSignal: new AbortController().signal,
    system: {
      listBackgroundTasks: async () => [
        backgroundTask({
          status: 'running',
          recentOutput: 'still compiling',
        }),
      ],
    },
  } as any

  const result = (await waitForObservation.execute(
    {
      reason: 'Wait for compilation to print the ready marker.',
      timeoutMs: 20,
      intervalMs: 5,
      target: {
        kind: 'background_task',
        taskId: 'task-1',
        expected: 'output_includes',
        textIncludes: 'ready in',
      },
    },
    ctx
  )) as {
    status: string
    observation: {
      matched: boolean
      summary: string
      evidence: { status?: string; recentOutput?: string }
    }
  }

  assert.equal(result.status, 'timeout')
  assert.equal(result.observation.matched, false)
  assert.match(result.observation.summary, /ready in/)
  assert.equal(result.observation.evidence.status, 'running')
  assert.equal(result.observation.evidence.recentOutput, 'still compiling')
})
