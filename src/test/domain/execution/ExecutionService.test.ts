/**
 * @test-meta
 * title: 执行服务
 * summary: 领域 · 执行：验证执行服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { ExecutionStore, SubAgentGuidanceRelayRegistry } from '@velaros/agent-runtime'
import {
  type AgentEvent,
  ChatRuntimeEvents,
  type StreamStatePayload,
  type StreamTurnContextPayload,
} from '@velaros/core/types'

import { ExecutionService } from '../../../main/execution/domain/ExecutionService'
import { ExecutionEventBus } from '../../../main/execution/Events'
import { storagePathService } from '../../../main/storage/core/PathService'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'
import { WorkspaceAgentSignalsCoordinator } from '../../../main/workspace/domain/signals'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      caught: () => undefined,
    }),
  })
}

function createDeferred<T = void>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

function createTurnContext(): StreamTurnContextPayload {
  return {
    kind: 'turn-context',
    turn: 1,
    roleId: 'coder',
    roleLabel: 'Coder',
    roleDescription: 'Codes',
    workflowType: 'coding-task',
    roleExpectedOutput: 'implementation',
    roleSkillMarkdown: '',
    roleRouteNote: '',
    roleRuntimeModel: {
      provider: 'openai',
      model: 'gpt-test',
      contextWindow: 128000,
      resolutionSource: 'chat-config',
      resolutionTrace: [{ provider: 'openai', model: 'gpt-test', status: 'selected' }],
    },
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    recalledMemories: [],
    messages: [],
    allowedTools: ['ws_read'],
    enabledToolCategories: ['workspace-inspect'],
  }
}

test('ExecutionService mirrors structured agent events into the execution ledger', async () => {
  setTestLogger()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-service-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetExecutionRecordsPath =
    storagePathService.getExecutionRecordsPath.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getExecutionRecordsPath = () => join(rootDir, 'execution-records.json')

    const workspaceRootService = new WorkspaceRootService()
    const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
      workspaceRootService,
      async () => undefined,
      () => undefined
    )
    const service = new ExecutionService(workspaceRootService, workspaceAgentSignals)
    const forwardedEvents: AgentEvent[] = []

    const execution = await service.runManagedExecution({
      sourceSessionId: 'session-ledger',
      messages: [{ role: 'user', content: '检查执行事件账本' }] as ModelMessage[],
      events: new ExecutionEventBus({
        agent: (event) => forwardedEvents.push(event),
      }),
      run: async ({ events }) => {
        events.emitTurnContext(createTurnContext())
        events.emitToolStart({
          toolCallId: 'tool-1',
          toolName: 'ws_read',
          args: { paths: ['src/main/index.ts'], maxChars: 20_000 },
        })
        events.emitToolDone({
          toolCallId: 'tool-1',
          result: { ok: true, content: 'x'.repeat(2000) },
        })
        events.emitAssistantRaw({
          kind: 'assistant-raw',
          turn: 1,
          content: [{ type: 'text', text: 'done' }],
        })
        events.emitRuntime(ChatRuntimeEvents.done())
      },
    })

    assert.equal(execution.status, 'completed')
    assert.deepEqual(
      forwardedEvents.map((event) => event.type),
      ['turn-context', 'tool-start', 'tool-done', 'assistant-raw', 'runtime']
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'turn-context-captured'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'tool-call-started'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'tool-call-completed'),
      true
    )
    assert.equal(
      execution.events.some((event) => event.kind === 'assistant-output-captured'),
      true
    )
    assert.equal(
      execution.events.some(
        (event) =>
          event.kind === 'runtime-state-captured' &&
          (event.payload as { kind?: string }).kind === 'done'
      ),
      true
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getExecutionRecordsPath = originalGetExecutionRecordsPath
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionService uses an injected execution store for managed execution event retention', async () => {
  setTestLogger()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-service-store-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetExecutionRecordsPath =
    storagePathService.getExecutionRecordsPath.bind(storagePathService)
  const store = new ExecutionStore({ persist: false, eventRetentionLimit: 2 })
  let service: Nullable<ExecutionService> = null

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getExecutionRecordsPath = () => join(rootDir, 'execution-records.json')

    const workspaceRootService = new WorkspaceRootService()
    const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
      workspaceRootService,
      async () => undefined,
      () => undefined
    )
    service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
    const forwardedEvents: AgentEvent[] = []

    const execution = await service.runManagedExecution({
      sourceSessionId: 'session-injected-store',
      messages: [{ role: 'user', content: '检查注入存储的事件保留策略' }] as ModelMessage[],
      events: new ExecutionEventBus({
        agent: (event) => forwardedEvents.push(event),
      }),
      run: async ({ events }) => {
        events.emitToolStart({
          toolCallId: 'tool-retention',
          toolName: 'ws_read',
          args: { paths: ['src/main/index.ts'] },
        })
        events.emitToolDone({
          toolCallId: 'tool-retention',
          result: { ok: true },
        })
        events.emitAssistantRaw({
          kind: 'assistant-raw',
          turn: 1,
          content: [{ type: 'text', text: 'done' }],
        })
      },
    })

    assert.equal(execution.status, 'completed')
    assert.deepEqual(
      forwardedEvents.map((event) => event.type),
      ['tool-start', 'tool-done', 'assistant-raw']
    )
    assert.equal(execution.events.length, 2)
    assert.deepEqual(
      execution.events.map((event) => event.kind),
      ['execution-status-changed', 'task-status-changed']
    )
    assert.equal(store.get(execution.id)?.events.length, 2)
  } finally {
    await service?.disposeAsync()
    await store.disposeAsync()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getExecutionRecordsPath = originalGetExecutionRecordsPath
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionService does not duplicate state aborts for runtime abort events', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
  const forwardedEvents: AgentEvent[] = []
  const stateEvents: StreamStatePayload[] = []

  try {
    const execution = await service.runManagedExecution({
      sourceSessionId: 'session-runtime-abort',
      messages: [{ role: 'user', content: '停止当前运行' }] as ModelMessage[],
      events: new ExecutionEventBus({
        agent: (event) => forwardedEvents.push(event),
        state: (payload) => stateEvents.push(payload),
      }),
      run: async ({ events }) => {
        events.emitRuntime(
          ChatRuntimeEvents.aborted('模型运行被终止', undefined, 'EXECUTION_ABORTED')
        )
      },
    })

    assert.equal(execution.status, 'aborted')
    assert.equal(
      forwardedEvents.some((event) => event.type === 'runtime' && event.payload.kind === 'aborted'),
      true
    )
    assert.deepEqual(
      stateEvents.filter((event) => event.kind === 'aborted'),
      []
    )
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService abortSubAgentWorkerForSourceSession only stops the targeted worker', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const guidanceRelayRegistry = new SubAgentGuidanceRelayRegistry()
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, {
    store,
    guidanceRelayRegistry,
  })
  let runStarted!: () => void
  let capturedExecutionId: Nullable<string> = null
  const runReady = new Promise<void>((resolve) => {
    runStarted = resolve
  })

  try {
    const runPromise = service.runManagedExecution({
      sourceSessionId: 'session-worker-abort',
      messages: [{ role: 'user', content: 'run workers' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController, execution }) => {
        capturedExecutionId = execution.id
        runStarted()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })

    await runReady

    assert.ok(capturedExecutionId)

    const exploreHandle = guidanceRelayRegistry.registerWorker({
      executionId: capturedExecutionId!,
      threadId: 'thread-explore',
      title: 'Explore',
      description: null,
      prompt: 'explore',
      agentName: 'Scout',
      subagentType: 'explore',
    })
    const editHandle = guidanceRelayRegistry.registerWorker({
      executionId: capturedExecutionId!,
      threadId: 'thread-edit',
      title: 'Edit',
      description: null,
      prompt: 'edit',
      agentName: 'Coder',
      subagentType: 'edit',
    })

    const result = service.abortSubAgentWorkerForSourceSession({
      sessionId: 'session-worker-abort',
      threadId: 'thread-explore',
      reason: 'stop explore',
    })

    assert.equal(result.aborted, true)
    assert.equal(exploreHandle.abortSignal.aborted, true)
    assert.equal(editHandle.abortSignal.aborted, false)

    assert.equal(service.abortSourceSession('session-worker-abort'), true)
    await runPromise
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService worker controls are isolated by workspace context', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const guidanceRelayRegistry = new SubAgentGuidanceRelayRegistry()
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, {
    store,
    guidanceRelayRegistry,
  })
  const contextAReady = createDeferred<void>()
  const contextBReady = createDeferred<void>()
  let contextAExecutionId: Nullable<string> = null
  let contextBExecutionId: Nullable<string> = null

  try {
    const contextARun = service.runManagedExecution({
      sourceSessionId: 'session-worker-context',
      sourceWorkspaceContextId: 'ctx-a',
      messages: [{ role: 'user', content: 'ctx a workers' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController, execution }) => {
        contextAExecutionId = execution.id
        contextAReady.resolve()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })
    const contextBRun = service.runManagedExecution({
      sourceSessionId: 'session-worker-context',
      sourceWorkspaceContextId: 'ctx-b',
      messages: [{ role: 'user', content: 'ctx b workers' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController, execution }) => {
        contextBExecutionId = execution.id
        contextBReady.resolve()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })

    await contextAReady.promise
    await contextBReady.promise
    assert.ok(contextAExecutionId)
    assert.ok(contextBExecutionId)
    assert.notEqual(contextAExecutionId, contextBExecutionId)

    const contextAHandle = guidanceRelayRegistry.registerWorker({
      executionId: contextAExecutionId!,
      threadId: 'thread-shared',
      title: 'Shared',
      description: null,
      prompt: 'ctx a',
      agentName: 'Scout',
      subagentType: 'explore',
    })
    const contextBHandle = guidanceRelayRegistry.registerWorker({
      executionId: contextBExecutionId!,
      threadId: 'thread-shared',
      title: 'Shared',
      description: null,
      prompt: 'ctx b',
      agentName: 'Scout',
      subagentType: 'explore',
    })

    const relayResult = service.relaySubAgentGuidanceForSourceSession({
      sessionId: 'session-worker-context',
      workspaceContextId: 'ctx-b',
      threadId: 'thread-shared',
      message: 'ctx b guidance',
    })
    const abortResult = service.abortSubAgentWorkerForSourceSession({
      sessionId: 'session-worker-context',
      workspaceContextId: 'ctx-a',
      threadId: 'thread-shared',
      reason: 'stop ctx a worker',
    })

    assert.equal(relayResult.relayed, true)
    assert.equal(abortResult.aborted, true)
    assert.equal(contextAHandle.abortSignal.aborted, true)
    assert.equal(contextBHandle.abortSignal.aborted, false)
    assert.equal(contextAHandle.consumeRelayedGuidance(), null)
    assert.equal(contextBHandle.consumeRelayedGuidance(), 'ctx b guidance')

    assert.equal(service.abortSourceSession('session-worker-context', 'ctx-a'), true)
    assert.equal(service.abortSourceSession('session-worker-context', 'ctx-b'), true)
    await Promise.all([contextARun, contextBRun])
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService abortSourceSessionAllContexts stops every workspace context run', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
  const contextAReady = createDeferred<void>()
  const contextBReady = createDeferred<void>()
  let contextAAborted = false
  let contextBAborted = false

  try {
    const contextARun = service.runManagedExecution({
      sourceSessionId: 'session-safety-stop',
      sourceWorkspaceContextId: 'ctx-a',
      messages: [{ role: 'user', content: 'ctx a long run' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController }) => {
        contextAReady.resolve()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener(
            'abort',
            () => {
              contextAAborted = true
              resolve()
            },
            { once: true }
          )
        })
      },
    })
    const contextBRun = service.runManagedExecution({
      sourceSessionId: 'session-safety-stop',
      sourceWorkspaceContextId: 'ctx-b',
      messages: [{ role: 'user', content: 'ctx b long run' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController }) => {
        contextBReady.resolve()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener(
            'abort',
            () => {
              contextBAborted = true
              resolve()
            },
            { once: true }
          )
        })
      },
    })

    await contextAReady.promise
    await contextBReady.promise

    assert.equal(
      service.abortSourceSessionAllContexts('session-safety-stop', 'safety stop'),
      true
    )
    await Promise.all([contextARun, contextBRun])

    assert.equal(contextAAborted, true)
    assert.equal(contextBAborted, true)
    assert.equal(service.abortSourceSessionAllContexts('session-safety-stop'), false)
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService reports whether a source session abort found an active execution', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
  let runStarted!: () => void
  const runReady = new Promise<void>((resolve) => {
    runStarted = resolve
  })

  try {
    const runPromise = service.runManagedExecution({
      sourceSessionId: 'session-abort-report',
      messages: [{ role: 'user', content: '停止当前运行' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController }) => {
        runStarted()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })

    await runReady

    assert.equal(service.abortSourceSession('session-abort-report'), true)
    await runPromise
    assert.equal(service.abortSourceSession('session-abort-report'), false)
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService records the supersede abort reason when a newer session run replaces it', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
  let firstRunStarted!: () => void
  const firstRunReady = new Promise<void>((resolve) => {
    firstRunStarted = resolve
  })

  try {
    const firstRun = service.runManagedExecution({
      sourceSessionId: 'session-superseded',
      messages: [{ role: 'user', content: '第一轮执行' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController }) => {
        firstRunStarted()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })

    await firstRunReady
    await service.runManagedExecution({
      sourceSessionId: 'session-superseded',
      messages: [{ role: 'user', content: '第二轮执行' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async () => undefined,
    })

    const firstExecution = await firstRun

    assert.equal(firstExecution.status, 'aborted')
    assert.equal(firstExecution.error, '运行被新的请求取代。')
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService does not supersede a different workspace context in the same source session', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, { store })
  const firstRunReady = createDeferred<void>()
  const firstRelease = createDeferred<void>()
  let firstAborted = false

  try {
    const firstRun = service.runManagedExecution({
      sourceSessionId: 'session-context-execution',
      sourceWorkspaceContextId: 'ctx-a',
      messages: [{ role: 'user', content: 'ctx a' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController }) => {
        firstRunReady.resolve()
        await Promise.race([
          firstRelease.promise,
          new Promise<void>((resolve) => {
            abortController.signal.addEventListener(
              'abort',
              () => {
                firstAborted = true
                resolve()
              },
              { once: true }
            )
          }),
        ])
      },
    })

    await firstRunReady.promise
    await service.runManagedExecution({
      sourceSessionId: 'session-context-execution',
      sourceWorkspaceContextId: 'ctx-b',
      messages: [{ role: 'user', content: 'ctx b' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async () => undefined,
    })

    assert.equal(firstAborted, false)
    firstRelease.resolve()
    const firstExecution = await firstRun
    assert.equal(firstExecution.status, 'completed')
  } finally {
    await service.disposeAsync()
  }
})

test('ExecutionService relaySubAgentGuidanceForSourceSession enqueues guidance for the targeted worker', async () => {
  setTestLogger()
  const workspaceRootService = new WorkspaceRootService()
  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async () => undefined,
    () => undefined
  )
  const guidanceRelayRegistry = new SubAgentGuidanceRelayRegistry()
  const store = new ExecutionStore({ persist: false })
  const service = new ExecutionService(workspaceRootService, workspaceAgentSignals, {
    store,
    guidanceRelayRegistry,
  })
  let runStarted!: () => void
  let capturedExecutionId: Nullable<string> = null
  const runReady = new Promise<void>((resolve) => {
    runStarted = resolve
  })

  try {
    const runPromise = service.runManagedExecution({
      sourceSessionId: 'session-worker-guidance',
      messages: [{ role: 'user', content: 'run workers' }] as ModelMessage[],
      events: new ExecutionEventBus(),
      run: async ({ abortController, execution }) => {
        capturedExecutionId = execution.id
        runStarted()
        await new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    })

    await runReady
    assert.ok(capturedExecutionId)

    const handle = guidanceRelayRegistry.registerWorker({
      executionId: capturedExecutionId!,
      threadId: 'thread-explore',
      title: 'Explore',
      description: null,
      prompt: 'explore',
      agentName: 'Scout',
      subagentType: 'explore',
    })

    const result = service.relaySubAgentGuidanceForSourceSession({
      sessionId: 'session-worker-guidance',
      threadId: 'thread-explore',
      message: 'focus on auth module',
    })

    assert.equal(result.relayed, true)
    assert.equal(handle.consumeRelayedGuidance(), 'focus on auth module')

    assert.equal(service.abortSourceSession('session-worker-guidance'), true)
    await runPromise
  } finally {
    await service.disposeAsync()
  }
})
