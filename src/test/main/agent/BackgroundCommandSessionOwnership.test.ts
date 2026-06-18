/**
 * @test-meta
 * title: 后台命令会话归属
 * summary: Main · Agent：命令工具上下文必须把当前 sessionId 注入命令执行选项，供后台任务统一归属和终止。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemToolContext } from '../../../main/agent/context/SystemTools'
import { WorkspaceToolContext } from '../../../main/agent/context/WorkspaceTools'

test('workspace tool context injects sessionId into runCommand options', async () => {
  let capturedOptions: unknown
  const workspace = new WorkspaceToolContext().buildWorkspace({
    abortSignal: new AbortController().signal,
    execution: null,
    sessionId: 'session-owned',
    workspaceRootService: {
      runWithRootOverride: async (_sessionId: string, _path: string, action: () => unknown) =>
        action(),
      hasActiveProjectRoot: () => true,
      getActiveRootPath: () => '/project',
      addRoot: () => [],
    },
    workspaceDomainService: {
      getRootPath: () => '/project',
      runCommand: async (_command: string, options: unknown) => {
        capturedOptions = options
        return { ok: true }
      },
    },
    workspaceKernelRegistry: {
      getOrCreate: () => ({}),
    },
  } as any)

  await workspace.runCommand('bun run dev', { background: true }, false)

  assert.deepEqual(capturedOptions, {
    background: true,
    sessionId: 'session-owned',
  })
})

test('system tool context injects sessionId into runCommand options', async () => {
  let capturedOptions: unknown
  const system = new SystemToolContext().buildSystem({
    sessionId: 'session-system',
    systemDomainService: {
      runCommand: async (_command: string, options: unknown) => {
        capturedOptions = options
        return { ok: true }
      },
    },
  } as any)

  await system.runCommand('bun run dev', { background: true }, false)

  assert.deepEqual(capturedOptions, {
    background: true,
    sessionId: 'session-system',
  })
})

test('system tool context injects sessionId into background task termination requests', () => {
  let capturedRequest: unknown
  const system = new SystemToolContext().buildSystem({
    sessionId: 'session-system',
    systemDomainService: {
      terminateBackgroundTask: (request: unknown) => {
        capturedRequest = request
        return {
          taskId: 'task-1',
          sessionId: 'session-system',
          pid: 123,
          signal: 'SIGTERM',
          statusBefore: 'running',
          statusAfter: 'exited',
          terminated: true,
          message: 'terminated',
        }
      },
    },
  } as any)

  const result = (system as any).terminateBackgroundTask({ taskId: 'task-1' })

  assert.deepEqual(capturedRequest, {
    taskId: 'task-1',
    sessionId: 'session-system',
  })
  assert.equal(result.terminated, true)
})
