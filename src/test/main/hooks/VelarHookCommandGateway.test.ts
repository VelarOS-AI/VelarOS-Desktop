/**
 * @test-meta
 * title: Velar Hooks command gateway
 * summary: 主进程 · Hooks：验证外部命令统一经过 gateway 记录与校验，不直接触发执行循环。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { VelarHookCommandGateway } from '../../../main/hooks/VelarHookCommandGateway'
import { VelarHookRuntime } from '../../../main/hooks/VelarHookRuntime'

test('VelarHookCommandGateway dispatches send_task through the supplied adapter and records lifecycle events', async () => {
  const runtime = new VelarHookRuntime({ now: () => 100 })
  const calls: unknown[] = []
  const gateway = new VelarHookCommandGateway(runtime, {
    sendTask: async (command) => {
      calls.push(command)
      return { executionId: 'execution-1' }
    },
    abortSession: async () => ({ aborted: true }),
    provideGuidance: async () => ({ delivered: true }),
    getStatus: async () => ({ running: false }),
    getTranscript: async () => ({ found: false }),
    getDebug: async () => ({ found: false }),
    resolveConfirmation: async () => ({ resolved: true, approved: true }),
    getRuntimeStatus: async () => ({ running: false }),
    waitForIdle: async () => ({ running: false, waited: true, timedOut: false }),
    listSessions: async () => ({ folders: [] }),
    resolveSessionId: async (rawSessionId) => ({ sessionId: rawSessionId, found: true }),
  })

  const result = await gateway.execute({
    id: 'command-1',
    kind: 'send_task',
    source: 'codex',
    sessionId: 'session-a',
    message: 'hello from codex',
  })

  assert.equal(result.ok, true)
  assert.equal(result.status, 'completed')
  assert.equal(calls.length, 1)
  assert.equal((calls[0] as { message: string }).message, 'hello from codex')
  assert.deepEqual(
    runtime.listEvents().events.map((event) => event.kind),
    ['command.received', 'command.accepted', 'command.completed']
  )
})

test('VelarHookCommandGateway rejects invalid commands without calling adapters', async () => {
  const runtime = new VelarHookRuntime({ now: () => 100 })
  let callCount = 0
  const gateway = new VelarHookCommandGateway(runtime, {
    sendTask: async () => {
      callCount += 1
      return {}
    },
    abortSession: async () => ({ aborted: true }),
    provideGuidance: async () => ({ delivered: true }),
    getStatus: async () => ({ running: false }),
    getTranscript: async () => ({ found: false }),
    getDebug: async () => ({ found: false }),
    resolveConfirmation: async () => ({ resolved: true, approved: true }),
    getRuntimeStatus: async () => ({ running: false }),
    waitForIdle: async () => ({ running: false, waited: true, timedOut: false }),
    listSessions: async () => ({ folders: [] }),
    resolveSessionId: async (rawSessionId) => ({ sessionId: rawSessionId, found: true }),
  })

  const result = await gateway.execute({
    kind: 'send_task',
    source: 'codex',
    sessionId: 'session-a',
    message: '   ',
  })

  assert.equal(result.ok, false)
  assert.equal(result.status, 'rejected')
  assert.equal(callCount, 0)
  assert.deepEqual(
    runtime.listEvents().events.map((event) => event.kind),
    ['command.received', 'command.rejected']
  )
})

test('VelarHookCommandGateway dispatches resolve_confirmation through the supplied adapter', async () => {
  const runtime = new VelarHookRuntime({ now: () => 100 })
  const calls: unknown[] = []
  const gateway = new VelarHookCommandGateway(runtime, {
    sendTask: async () => ({}),
    abortSession: async () => ({ aborted: true }),
    provideGuidance: async () => ({ delivered: true }),
    getStatus: async () => ({ running: false }),
    getTranscript: async () => ({ found: false }),
    getDebug: async () => ({ found: false }),
    resolveConfirmation: async (command) => {
      calls.push(command)
      return { resolved: true, approved: command.approved }
    },
    getRuntimeStatus: async () => ({ running: false }),
    waitForIdle: async () => ({ running: false, waited: true, timedOut: false }),
    listSessions: async () => ({ folders: [] }),
    resolveSessionId: async (rawSessionId) => ({ sessionId: rawSessionId, found: true }),
  })

  const result = await gateway.execute({
    id: 'command-approve',
    kind: 'resolve_confirmation',
    source: 'codex',
    sessionId: 'session-a',
    approved: true,
  })

  assert.equal(result.ok, true)
  assert.equal(result.status, 'completed')
  assert.equal(calls.length, 1)
  assert.equal((calls[0] as { approved: boolean }).approved, true)
  // 结果附带解析后的成员 id + 是否命中，便于调用方知道命令实际落到哪个成员。
  assert.deepEqual(result.data, {
    resolved: true,
    approved: true,
    resolvedSessionId: 'session-a',
    sessionFound: true,
  })
})
