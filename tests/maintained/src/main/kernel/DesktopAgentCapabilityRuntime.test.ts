import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AgentCapabilityExecutionContext,
  SoloExecutionService,
} from '@velaros-ai/agent'
import { AgentCapabilityExecutionEventType } from '@velaros-ai/agent/protocol/agent-capability'

import {
  createDesktopImplicitBackgroundWait,
  DesktopAgentCapabilityRuntime,
} from '../../../../../src/main/kernel/AgentCapabilityRuntime'

function deferred(): {
  promise: Promise<void>
  resolve: () => void
} {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

void test('prefers wait-any and forwards the optional parking controls', async () => {
  const controller = new AbortController()
  const onWaiting = () => undefined
  let fallbackCalls = 0
  let observedSessionId: string | undefined
  let observedInput: { signal?: AbortSignal; onWaiting?: () => void } | undefined
  const wait = createDesktopImplicitBackgroundWait(
    {
      waitForSession: async () => {
        fallbackCalls += 1
        return []
      },
      waitForNextTerminalForSession: async (sessionId, input) => {
        observedSessionId = sessionId
        observedInput = input
        return { job: { id: 'job-1' } }
      },
    },
    'session-wait-any'
  )

  assert.equal(await wait({ signal: controller.signal, onWaiting }), true)
  assert.equal(fallbackCalls, 0)
  assert.equal(observedSessionId, 'session-wait-any')
  assert.equal(observedInput?.signal, controller.signal)
  assert.equal(observedInput?.onWaiting, onWaiting)
})

void test('falls back to the 0.6.7 zero-argument wait-all port', async () => {
  const calls: Array<{ sessionId: string; input: Record<string, never> }> = []
  const wait = createDesktopImplicitBackgroundWait(
    {
      waitForSession: async (sessionId, input) => {
        calls.push({ sessionId, input })
        return [{ job: { id: 'job-legacy' } }]
      },
    },
    'session-legacy'
  )

  assert.equal(await wait(), true)
  assert.deepEqual(calls, [{ sessionId: 'session-legacy', input: {} }])
})

void test('waits for ordered Kernel event delivery before Agent execution settles', async () => {
  const deliveryGate = deferred()
  const delivered: unknown[] = []
  const execution = {
    run: async ({ events }: Parameters<SoloExecutionService['run']>[0]) => {
      events.emitTextDelta('first')
      events.emitState({
        kind: 'done',
        message: 'complete',
      })
      return { status: 'completed' }
    },
  } as unknown as SoloExecutionService
  const runtime = new DesktopAgentCapabilityRuntime(execution)
  let deliveryCount = 0
  const context: AgentCapabilityExecutionContext = {
    signal: new AbortController().signal,
    publish: async (type, payload) => {
      deliveryCount += 1
      if (deliveryCount === 2) await deliveryGate.promise
      delivered.push({ type, payload })
    },
  }

  let settled = false
  const resultPromise = runtime
    .execute(
      undefined,
      {
        protocolVersion: 1,
        execution: {
          id: 'session-1',
          source: {
            productId: 'velaros.desktop',
            sessionId: 'session-1',
          },
        },
        messages: [],
        config: {
          modelSelection: {
            provider: 'openai',
            model: 'test',
            apiKey: 'test',
            baseURL: 'https://example.test',
          },
        },
      },
      context
    )
    .finally(() => {
      settled = true
    })

  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
  assert.equal(settled, false)
  assert.equal(deliveryCount, 2)

  deliveryGate.resolve()
  assert.deepEqual(await resultPromise, { status: 'completed' })
  assert.deepEqual(delivered, [
    {
      type: AgentCapabilityExecutionEventType,
      payload: {
        protocolVersion: 1,
        executionId: 'session-1',
        sourceProductId: 'velaros.desktop',
        sourceSessionId: 'session-1',
        channel: 'agent',
        payload: { type: 'text-delta', text: 'first' },
      },
    },
    {
      type: AgentCapabilityExecutionEventType,
      payload: {
        protocolVersion: 1,
        executionId: 'session-1',
        sourceProductId: 'velaros.desktop',
        sourceSessionId: 'session-1',
        channel: 'state',
        payload: {
          kind: 'done',
          message: 'complete',
        },
      },
    },
  ])
})

void test('normalizes the product-neutral v1 Agent envelope and correlates events', async () => {
  let observedRun: Parameters<SoloExecutionService['run']>[0] | undefined
  const execution = {
    run: async (input: Parameters<SoloExecutionService['run']>[0]) => {
      observedRun = input
      input.events.emitTextDelta('shared-daemon')
      return { status: 'completed' }
    },
  } as unknown as SoloExecutionService
  const runtime = new DesktopAgentCapabilityRuntime(execution)
  const delivered: Array<{ type: string; payload: unknown }> = []
  const context: AgentCapabilityExecutionContext = {
    signal: new AbortController().signal,
    publish: async (type, payload) => {
      delivered.push({ type, payload })
    },
  }

  const result = await runtime.execute(
    undefined,
    {
      protocolVersion: 1,
      execution: {
        id: 'execution-1',
        source: {
          productId: 'velaros.workbench',
          sessionId: 'workbench-session-1',
          correlationId: 'correlation-1',
        },
        scopeMetadata: {
          resourceId: 'project-1',
          surface: 'project',
        },
      },
      messages: [],
      config: {
        modelSelection: {
          provider: 'openai',
          model: 'test',
          apiKey: 'workbench-key',
          baseURL: 'https://workbench.example.test',
        },
      },
    },
    context
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(observedRun?.sourceSessionId, 'workbench-session-1')
  assert.deepEqual(observedRun?.sourceScopeMetadata, {
    resourceId: 'project-1',
    surface: 'project',
  })
  assert.deepEqual(observedRun?.config.modelSelection, {
    provider: 'openai',
    model: 'test',
    apiKey: 'workbench-key',
    baseURL: 'https://workbench.example.test',
  })
  assert.equal(observedRun?.config.scope, 'project')
  assert.equal(observedRun?.config.agentSurfaceId, 'chat')
  assert.equal(observedRun?.config.permissionConfirmationMode, 'standard-open')
  assert.equal(observedRun?.config.unattended, false)

  assert.deepEqual(delivered, [
    {
      type: AgentCapabilityExecutionEventType,
      payload: {
        protocolVersion: 1,
        executionId: 'execution-1',
        sourceProductId: 'velaros.workbench',
        sourceSessionId: 'workbench-session-1',
        sessionCorrelationId: 'correlation-1',
        channel: 'agent',
        payload: {
          type: 'text-delta',
          text: 'shared-daemon',
        },
      },
    },
  ])
})

void test('权限确认策略与授权集只认宿主，调用方递上来的一律 VALIDATION 拒绝（S3）', async () => {
  let observedRun: Parameters<SoloExecutionService['run']>[0] | undefined
  const execution = {
    run: async (input: Parameters<SoloExecutionService['run']>[0]) => {
      observedRun = input
      return { status: 'completed' }
    },
  } as unknown as SoloExecutionService
  // 宿主设置：用户把策略调紧到「每次都问」。
  const runtime = new DesktopAgentCapabilityRuntime(execution, undefined, {
    resolvePermissionConfirmationMode: () => 'ask-every-time',
  })
  const context: AgentCapabilityExecutionContext = {
    signal: new AbortController().signal,
    publish: async () => undefined,
  }
  const envelope = (config: Record<string, unknown>) => ({
    protocolVersion: 1,
    execution: {
      id: 'execution-permission',
      source: { productId: 'velaros.mod', sessionId: 'mod-session-1' },
    },
    messages: [],
    config: {
      modelSelection: { provider: 'openai', model: 'test' },
      ...config,
    },
  })

  await runtime.execute(undefined, envelope({}), context)
  assert.equal(observedRun?.config.permissionConfirmationMode, 'ask-every-time')

  // 调用方想自带安全轴 —— strict schema 直接判非法，而不是静默采信。
  // `grantedPermissions` 那条授权轴已整条删除，未知字段仍被同一道 strict 门挡住（防回潮）。
  await assert.rejects(
    runtime.execute(undefined, envelope({ permissionConfirmationMode: 'never-ask' }), context),
    /Desktop Agent execution input is invalid/
  )
  await assert.rejects(
    runtime.execute(undefined, envelope({ grantedPermissions: ['process:exec:unsafe'] }), context),
    /Desktop Agent execution input is invalid/
  )
  // 被拒的两次没有落到执行层，宿主解析出来的那次仍然是最后一次观测。
  assert.equal(observedRun?.config.permissionConfirmationMode, 'ask-every-time')
})

void test('rejects the unpublished flat Desktop Agent execute shape', async () => {
  const execution = {
    run: async () => ({ status: 'completed' }),
  } as unknown as SoloExecutionService
  const runtime = new DesktopAgentCapabilityRuntime(execution)

  await assert.rejects(
    runtime.execute(
      undefined,
      {
        sourceSessionId: 'desktop-session-1',
        sourceWorkspaceContextId: 'legacy-project-context',
        messages: [],
        config: {
          modelSelection: {
            provider: 'openai',
            model: 'test',
          },
        },
      },
      {
        signal: new AbortController().signal,
        publish: async () => undefined,
      }
    ),
    /Agent capability execution input is invalid/
  )
})

void test('drains accepted events before propagating Agent execution failure', async () => {
  const deliveryGate = deferred()
  const executionError = new Error('execution failed')
  const execution = {
    run: async ({ events }: Parameters<SoloExecutionService['run']>[0]) => {
      events.emitTextDelta('before-error')
      throw executionError
    },
  } as unknown as SoloExecutionService
  const runtime = new DesktopAgentCapabilityRuntime(execution)
  let deliveryStarted = false
  const context: AgentCapabilityExecutionContext = {
    signal: new AbortController().signal,
    publish: async () => {
      deliveryStarted = true
      await deliveryGate.promise
    },
  }

  let settled = false
  const resultPromise = runtime
    .execute(
      undefined,
      {
        protocolVersion: 1,
        execution: {
          id: 'execution-error',
          source: {
            productId: 'velaros.desktop',
            sessionId: 'session-error',
          },
        },
        messages: [],
        config: {
          modelSelection: {
            provider: 'openai',
            model: 'test',
            apiKey: 'test',
            baseURL: 'https://example.test',
          },
        },
      },
      context
    )
    .finally(() => {
      settled = true
    })

  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
  assert.equal(deliveryStarted, true)
  assert.equal(settled, false)

  deliveryGate.resolve()
  await assert.rejects(resultPromise, executionError)
  assert.equal(settled, true)
})
