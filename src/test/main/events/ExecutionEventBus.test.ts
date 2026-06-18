/**
 * @test-meta
 * title: 执行事件总线
 * summary: 主进程 · 事件：验证执行事件总线的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AgentEvent, StreamStatePayload } from '@velaros/core/types'

import { ExecutionEventBus } from '../../../main/execution/Events'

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
  bus.emitToolMetadata({
    toolCallId: 'tool-1',
    title: 'Reading source',
    metadata: { path: 'src/main.ts' },
    timestamp: 122,
  })
  bus.emitToolProgress({
    toolCallId: 'tool-1',
    chunk: 'reading file',
    timestamp: 123,
  })
  bus.emitToolDone({
    toolCallId: 'tool-1',
    result: { ok: true },
  })

  assert.deepEqual(
    events.map((event) => event.type),
    ['tool-start', 'tool-metadata', 'tool-progress', 'tool-done']
  )
  assert.equal(events[0]?.type === 'tool-start' ? events[0].toolName : null, 'read_file')
  assert.equal(
    events[1]?.type === 'tool-metadata' ? events[1].title : null,
    'Reading source'
  )
  assert.equal(events[2]?.type === 'tool-progress' ? events[2].chunk : null, 'reading file')
  assert.deepEqual(events[3]?.type === 'tool-done' ? events[3].result : null, { ok: true })
})

test('ExecutionEventBus worker bus hides worker chatter but forwards workspace refresh effects', () => {
  const events: AgentEvent[] = []
  const bus = new ExecutionEventBus({
    agent: (event) => events.push(event),
  })
  const workerBus = bus.forWorkerExecution()

  workerBus.emitTextDelta('hidden worker output')
  workerBus.emitToolStart({
    toolCallId: 'worker-tool-1',
    toolName: 'edit_file',
    args: { path: 'src/main.ts' },
  })
  workerBus.emitToolDone({
    toolCallId: 'worker-tool-1',
    result: { changed: true },
    effects: {
      workspaceRefresh: true,
      fileChanged: true,
      changedRoot: '/tmp/project',
    },
  })

  assert.equal(events.length, 1)
  assert.equal(events[0]?.type, 'tool-done')
  assert.equal(
    events[0]?.type === 'tool-done' ? events[0].toolCallId : null,
    'worker:worker-tool-1'
  )
  assert.equal(events[0]?.type === 'tool-done' ? events[0].result : undefined, null)
})

test('ExecutionEventBus worker bus maps worker text into thread deltas when scoped', () => {
  const events: AgentEvent[] = []
  const bus = new ExecutionEventBus({
    agent: (event) => events.push(event),
  })
  const workerBus = bus.forWorkerExecution({
    threadId: 'task-1',
    taskId: 'task-1',
    nodeId: 'discover',
    title: '理解代码上下文',
    agentName: 'Scout',
    roleId: 'operator',
    phase: 'researching',
    workspaceTarget: { kind: 'project', rootPath: '/tmp/project' },
  })

  workerBus.emitTextDelta('hello')

  assert.equal(events.length, 1)
  assert.equal(events[0]?.type, 'worker-thread')
  assert.equal(events[0]?.type === 'worker-thread' ? events[0].payload.event : null, 'delta')
  assert.equal(events[0]?.type === 'worker-thread' ? events[0].payload.agentName : null, 'Scout')
  assert.equal(events[0]?.type === 'worker-thread' ? events[0].payload.text : null, 'hello')
})

test('ExecutionEventBus worker bus forwards worker tool events as thread chat events', () => {
  const events: AgentEvent[] = []
  const bus = new ExecutionEventBus({
    agent: (event) => events.push(event),
  })
  const workerBus = bus.forWorkerExecution({
    threadId: 'task-1',
    taskId: 'task-1',
    title: '检查实现',
    agentName: 'Forge',
    roleId: 'coder',
    phase: 'verifying',
  })

  workerBus.emitToolStart({
    toolCallId: 'worker-tool-1',
    toolName: 'run_command',
    args: { cmd: 'bun test' },
  })
  workerBus.emitToolProgress({
    toolCallId: 'worker-tool-1',
    chunk: 'running test suite',
    timestamp: 123,
  })
  workerBus.emitToolMetadata({
    toolCallId: 'worker-tool-1',
    title: 'Running tests',
    metadata: { command: 'bun test' },
    timestamp: 124,
  })
  workerBus.emitToolDone({
    toolCallId: 'worker-tool-1',
    result: { status: 'passed' },
    effects: { workspaceRefresh: false },
  })

  const workerEvents = events.filter((event) => event.type === 'worker-thread')

  assert.equal(workerEvents.length, 4)
  assert.equal(workerEvents[0]?.type === 'worker-thread' ? workerEvents[0].payload.agentName : null, 'Forge')
  assert.equal(workerEvents[0]?.type === 'worker-thread' ? workerEvents[0].payload.event : null, 'chat-event')
  assert.equal(
    workerEvents[0]?.type === 'worker-thread' ? workerEvents[0].payload.chatEvent?.type : null,
    'tool-start'
  )
  assert.equal(
    workerEvents[1]?.type === 'worker-thread' ? workerEvents[1].payload.chatEvent?.type : null,
    'tool-progress'
  )
  assert.equal(
    workerEvents[1]?.type === 'worker-thread'
      ? workerEvents[1].payload.chatEvent?.type === 'tool-progress'
        ? workerEvents[1].payload.chatEvent.chunk
        : null
      : null,
    'running test suite'
  )
  assert.equal(
    workerEvents[2]?.type === 'worker-thread' ? workerEvents[2].payload.chatEvent?.type : null,
    'tool-metadata'
  )
  assert.equal(
    workerEvents[2]?.type === 'worker-thread'
      ? workerEvents[2].payload.chatEvent?.type === 'tool-metadata'
        ? workerEvents[2].payload.chatEvent.title
        : null
      : null,
    'Running tests'
  )
  assert.equal(
    workerEvents[3]?.type === 'worker-thread' ? workerEvents[3].payload.chatEvent?.type : null,
    'tool-done'
  )
})

test('ExecutionEventBus worker bus maps reconnecting runtime into thread chat events', () => {
  const events: AgentEvent[] = []
  const bus = new ExecutionEventBus({
    agent: (event) => events.push(event),
  })
  const workerBus = bus.forWorkerExecution({
    threadId: 'task-1',
    taskId: 'task-1',
    title: '检查网络恢复',
    agentName: 'Scout',
    roleId: 'operator',
    phase: 'researching',
  })

  workerBus.emitRuntime({
    kind: 'reconnecting',
    attempt: 2,
    maxAttempts: 5,
    message:
      'Cannot connect to API: Client network socket disconnected before secure TLS connection was established',
  })

  assert.equal(events.length, 1)
  assert.equal(events[0]?.type, 'worker-thread')
  assert.equal(events[0]?.type === 'worker-thread' ? events[0].payload.event : null, 'chat-event')
  assert.equal(
    events[0]?.type === 'worker-thread' ? events[0].payload.chatEvent?.type : null,
    'runtime-state'
  )
  assert.equal(
    events[0]?.type === 'worker-thread'
      ? events[0].payload.chatEvent?.type === 'runtime-state'
        ? events[0].payload.chatEvent.payload.kind
        : null
      : null,
    'reconnecting'
  )
})
