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
} from '../../../../../apps/desktop/src/main/kernel/Runtime'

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
  const resultPromise = runtime.execute(
    undefined,
    {
      sourceSessionId: 'session-1',
      messages: [],
      config: {
        provider: 'openai',
        model: 'test',
        apiKey: 'test',
        baseURL: 'https://example.test',
      },
    },
    context
  ).finally(() => {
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
        sourceSessionId: 'session-1',
        channel: 'agent',
        payload: { type: 'text-delta', text: 'first' },
      },
    },
    {
      type: AgentExecutionEventType,
      payload: {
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
  const resultPromise = runtime.execute(
    undefined,
    {
      sourceSessionId: 'session-error',
      messages: [],
      config: {
        provider: 'openai',
        model: 'test',
        apiKey: 'test',
        baseURL: 'https://example.test',
      },
    },
    context
  ).finally(() => {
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
