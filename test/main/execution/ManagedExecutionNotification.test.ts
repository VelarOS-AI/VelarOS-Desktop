import { expect, test } from 'bun:test'

import { ExecutionStore } from '@velaros/agent-runtime'
import type { ExecutionRecord } from '@velaros/core/types'

import { ExecutionService } from '../../../src/main/execution/domain/ExecutionService'
import { ExecutionEventBus } from '../../../src/main/execution/Events'

function createExecutionService(input: {
  notified: ExecutionRecord[]
}): ExecutionService {
  return new ExecutionService(
    {
      getActiveRootPath: () => null,
      getExecutionRootPath: () => '/tmp/project',
    } as any,
    {
      beginExecutionSession: () => undefined,
      dispose: () => undefined,
    } as any,
    {
      store: new ExecutionStore({ persist: false }),
      notifyTerminalExecution: (execution) => {
        input.notified.push(execution)
      },
    }
  )
}

test('managed execution notifies terminal completion', async () => {
  const notified: ExecutionRecord[] = []
  const service = createExecutionService({ notified })

  const execution = await service.runManagedExecution({
    sourceSessionId: 'session-1',
    messages: [{ role: 'user', content: 'Run verification' }],
    events: ExecutionEventBus.noop(),
    run: async () => undefined,
  })

  expect(execution.status).toBe('completed')
  expect(notified.map((record) => [record.sourceSessionId, record.status, record.summary])).toEqual([
    ['session-1', 'completed', 'Run verification'],
  ])
})

test('managed execution notification failure does not change terminal status', async () => {
  const service = new ExecutionService(
    {
      getActiveRootPath: () => null,
      getExecutionRootPath: () => '/tmp/project',
    } as any,
    {
      beginExecutionSession: () => undefined,
      dispose: () => undefined,
    } as any,
    {
      store: new ExecutionStore({ persist: false }),
      notifyTerminalExecution: () => {
        throw new Error('notification failed')
      },
    }
  )

  const execution = await service.runManagedExecution({
    sourceSessionId: 'session-1',
    messages: [{ role: 'user', content: 'Run verification' }],
    events: ExecutionEventBus.noop(),
    run: async () => undefined,
  })

  expect(execution.status).toBe('completed')
})

test('managed execution notifies failed terminal status before rethrow', async () => {
  const notified: ExecutionRecord[] = []
  const service = createExecutionService({ notified })

  await expect(
    service.runManagedExecution({
      sourceSessionId: 'session-1',
      messages: [{ role: 'user', content: 'Run verification' }],
      events: ExecutionEventBus.noop(),
      run: async () => {
        throw new Error('build failed')
      },
    })
  ).rejects.toThrow('build failed')

  expect(notified.map((record) => [record.sourceSessionId, record.status, record.error])).toEqual([
    ['session-1', 'failed', 'build failed'],
  ])
})
