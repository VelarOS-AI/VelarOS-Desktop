import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AgentCapabilityExecutionContext,
  SoloExecutionService,
} from '@velaros-ai/agent-runtime'

import {
  AgentExecutionEventType,
  DesktopAgentCapabilityRuntime,
  OrderedKernelEventPublisher,
} from '../../../../../apps/desktop/src/main/kernel/AgentCapabilityRuntime'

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
      type: AgentExecutionEventType,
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
      type: AgentExecutionEventType,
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
  assert.ok(observedRun?.config.grantedPermissions?.includes('fs:read'))
  assert.ok(observedRun?.config.grantedPermissions?.includes('fs:write'))
  assert.equal(observedRun?.config.permissionConfirmationMode, 'standard-open')
  assert.equal(observedRun?.config.unattended, false)

  assert.deepEqual(delivered, [
    {
      type: AgentExecutionEventType,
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
    /Desktop Agent execution input is invalid/
  )
})

void test('drains later events after a delivery failure and ignores producers after close', async () => {
  const delivered: number[] = []
  const failures: unknown[] = []
  const publisher = new OrderedKernelEventPublisher(
    async (_type, payload) => {
      const value = payload as number
      if (value === 1) throw new Error('subscriber failed')
      delivered.push(value)
    },
    (error) => {
      failures.push(error)
    }
  )

  publisher.enqueue('event', 1)
  publisher.enqueue('event', 2)
  await publisher.closeAndDrain()
  publisher.enqueue('event', 3)
  await publisher.closeAndDrain()

  assert.equal(failures.length, 1)
  assert.match(String(failures[0]), /subscriber failed/)
  assert.deepEqual(delivered, [2])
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
