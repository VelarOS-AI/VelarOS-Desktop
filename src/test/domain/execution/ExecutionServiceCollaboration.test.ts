/**
 * @test-meta
 * title: 执行协作状态
 * summary: 领域 · 执行：验证主 Agent 执行会在工作区协作层登记并清理 actor。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { ExecutionStore } from '@velaros/agent-runtime'

import { ExecutionService } from '../../../main/execution/domain/ExecutionService'
import { ExecutionEventBus } from '../../../main/execution/Events'
import { WorkspaceCollaborationCoordinator } from '../../../main/workspace/collaboration'
import { WorkspaceAgentSignalsCoordinator } from '../../../main/workspace/domain'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'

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

test('ExecutionService registers a main-agent collaboration actor during managed solo runs', async () => {
  setTestLogger()
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-execution-collaboration-'))
  const sessionId = 'session-collaboration'
  const workspaceRootService = new WorkspaceRootService()
  workspaceRootService.addRoot(sessionId, rootPath)
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, {
    store,
    workspaceCollaborationCoordinator: collaborationCoordinator,
  })
  let finishRun!: () => void
  const runCanFinish = new Promise<void>((resolve) => {
    finishRun = resolve
  })
  let runStarted!: () => void
  const runReady = new Promise<void>((resolve) => {
    runStarted = resolve
  })

  try {
    const executionPromise = service.runManagedExecution({
      sourceSessionId: sessionId,
      messages: [{ role: 'user', content: 'edit workspace' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      collaborationActor: {
        kind: 'main-agent',
        operation: 'main agent run',
        summary: 'running agent turn',
      },
      run: async () => {
        runStarted()
        await runCanFinish
      },
    })

    await runReady

    const activeSnapshot = collaborationCoordinator.getSnapshot(rootPath)
    const activeActor = activeSnapshot.actors.find((actor) => actor.kind === 'main-agent')
    assert.equal(activeActor?.sessionId, sessionId)
    assert.equal(activeActor?.summary, 'running agent turn')

    finishRun()
    const execution = await executionPromise

    assert.equal(execution.status, 'completed')
    assert.equal(collaborationCoordinator.getSnapshot(rootPath).actors.length, 0)
  } finally {
    finishRun?.()
    await service.disposeAsync()
    await store.disposeAsync()
    await rm(rootPath, { recursive: true, force: true })
  }
})
