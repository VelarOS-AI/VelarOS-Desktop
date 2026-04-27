import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentEvent, StreamStatePayload } from '../../../shared/types'
import { ExecutionEventBus } from '../../../main/events/ExecutionEventBus'

test('ExecutionEventBus withAgentTap forwards agent events after tapping them', () => {
  const calls: string[] = []
  const base = new ExecutionEventBus({
    agent: (event) => calls.push(`base:${event.type}`),
  })
  const tapped = base.withAgentTap((event) => calls.push(`tap:${event.type}`))

  tapped.emitTextDelta('hello')

  assert.deepEqual(calls, ['tap:text-delta', 'base:text-delta'])
})

test('ExecutionEventBus forwards state and debug events through tapped buses', () => {
  const calls: string[] = []
  const base = new ExecutionEventBus({
    state: (payload) => calls.push(`state:${payload.kind}`),
    debug: (payload) => calls.push(`debug:${payload.kind}`),
  })
  const tapped = base.withAgentTap(() => calls.push('tap'))

  tapped.emitState({ kind: 'done' } as StreamStatePayload)
  tapped.emitDebug({
    kind: 'execution-graph',
    executionId: 'execution-1',
    sourceSessionId: 'session-1',
    status: 'completed',
    currentTaskId: null,
    currentRecommendedAction: null,
    currentExecutionAdvice: null,
    planView: null,
    roleId: null,
    roleLabel: null,
    tasks: [],
    events: [],
  })

  assert.deepEqual(calls, ['state:done', 'debug:execution-graph'])
})

test('ExecutionEventBus emits typed tool lifecycle agent events', () => {
  const events: AgentEvent[] = []
  const bus = new ExecutionEventBus({
    agent: (event) => events.push(event),
  })

  bus.emitToolStart({
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'src/main.ts' },
  })
  bus.emitToolDone({
    toolCallId: 'tool-1',
    result: { ok: true },
  })

  assert.deepEqual(
    events.map((event) => event.type),
    ['tool-start', 'tool-done']
  )
  assert.equal(events[0]?.type === 'tool-start' ? events[0].toolName : null, 'read_file')
  assert.deepEqual(events[1]?.type === 'tool-done' ? events[1].result : null, { ok: true })
})
