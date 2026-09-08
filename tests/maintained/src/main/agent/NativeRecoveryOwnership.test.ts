import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CODEX_ENGINE } from '@agent-engines/main/runtime/descriptors'
import { CodexAppServerDialect } from '@agent-engines/main/runtime/dialects/codexAppServer'
import type { CodexRpcEnvelope } from '@agent-engines/main/runtime/dialects/CodexAppServerClient'
import { EngineSessionService } from '@agent-engines/main/runtime/EngineSessionService'
import { EngineSessionLedger, type EngineTurnWalStore } from '@agent-engines/main/runtime/EngineSessionLedger'
import type { EngineDriver } from '@agent-engines/main/runtime/EngineDriver'
import { EngineRunUnconfirmedError } from '@agent-engines/main/runtime/EngineStopConfirmation'
import type { EngineStreamItem, EngineTurnRequest } from '@agent-engines/main/runtime/types'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
function request(turnSeq: number): EngineTurnRequest {
  return { velarSessionId: 'session', turnSeq, engineSessionId: turnSeq === 1 ? null : 'thread', prompt: 'work', workspaceRoot: '/project', sandboxProfile: 'default', overrides: {}, signal: new AbortController().signal, onEngineSessionId: async () => {} }
}
function fakeClient(handler: (method: string) => Promise<unknown>) {
  let listener: ((event: CodexRpcEnvelope) => void) | undefined
  let disconnected = false
  const calls: string[] = []
  return {
    calls,
    emit(event: CodexRpcEnvelope) {
      if (event.method === 'transport/error') disconnected = true
      listener?.(event)
    },
    async request(method: string) {
      calls.push(method)
      if (disconnected) throw new Error('closed transport reused')
      return handler(method)
    },
    notify() {}, respond() {}, async close() {},
    onEnvelope(next: (event: CodexRpcEnvelope) => void) { listener = next; return () => { listener = undefined } },
  }
}
async function collect(stream: AsyncIterable<EngineStreamItem>) {
  const items: EngineStreamItem[] = []
  for await (const item of stream) items.push(item)
  return items
}

void test('transport loss reconnects the native client and recovers the existing turn without starting new work', async () => {
  const started = gate()
  const clients = [
    fakeClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread' } }
      if (method === 'turn/start') { started.resolve(); return { turn: { id: 'turn-1' } } }
      return {}
    }),
    fakeClient(async (method) => {
      if (method === 'thread/read') return { thread: { id: 'thread', turns: [{ id: 'turn-1', status: 'completed', items: [{ type: 'agentMessage', text: 'recovered output' }] }] } }
      return { thread: { id: 'thread' } }
    }),
  ]
  let connections = 0
  const dialect = new CodexAppServerDialect(CODEX_ENGINE, { createClient: async () => clients[connections++]! })
  const first = collect(dialect.startTurn(request(1)))
  await started.promise
  await Promise.resolve()
  clients[0]!.emit({ method: 'transport/error', params: { error: 'lost' } })
  await assert.rejects(first)
  let terminal: string | undefined
  const recovered = await collect(dialect.reattach({
    velarSessionId: 'session', engineSessionId: 'thread', turnSeq: 1,
    lastEventSeq: 0, deliveredTextChars: 0, pendingApprovals: [], workspaceRoot: '/project',
    signal: new AbortController().signal, onTerminalState: (state) => { terminal = state },
  }))
  assert.equal(connections, 2)
  assert.equal(terminal, 'completed')
  assert.equal(clients[1]!.calls.includes('turn/start'), false)
  assert.equal(recovered.some((item) => 'type' in item && item.type === 'text-delta' && item.text === 'recovered output'), true)
})

void test('previous turn output and terminal events cannot settle the next turn before or after its start response', async () => {
  const secondStarted = gate()
  const releaseSecond = gate()
  let turns = 0
  const client = fakeClient(async (method) => {
    if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread' } }
    if (method === 'turn/start') {
      turns += 1
      if (turns === 2) { secondStarted.resolve(); await releaseSecond.promise }
      return { turn: { id: `turn-${turns}` } }
    }
    return {}
  })
  const dialect = new CodexAppServerDialect(CODEX_ENGINE, { createClient: async () => client })
  const first = collect(dialect.startTurn(request(1)))
  while (turns < 1) await Promise.resolve()
  await Promise.resolve()
  client.emit({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn-1', status: 'completed' } } })
  await first
  let settled = false
  const second = collect(dialect.startTurn(request(2))).then((items) => { settled = true; return items })
  await secondStarted.promise
  client.emit({ method: 'turn/started', params: { threadId: 'thread', turn: { id: 'turn-1' } } })
  client.emit({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn-1', delta: 'old output' } })
  client.emit({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn-1', status: 'completed' } } })
  client.emit({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn-2', delta: 'early output' } })
  releaseSecond.resolve()
  await new Promise((resolve) => setTimeout(resolve, 2))
  const endedFromOldFrame = settled
  client.emit({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn-1', status: 'completed' } } })
  client.emit({ method: 'item/agentMessage/delta', params: { threadId: 'other-thread', turnId: 'turn-2', delta: 'foreign output' } })
  client.emit({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn-2', delta: 'new output' } })
  client.emit({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn-2', status: 'completed' } } })
  const items = await second
  assert.equal(endedFromOldFrame, false)
  assert.deepEqual(items.filter((item) => 'type' in item && item.type === 'text-delta').map((item) => 'text' in item ? item.text : ''), ['early output', 'new output'])
})

class MemoryWalStore implements EngineTurnWalStore {
  private readonly lines = new Map<string, string[]>()
  async readLines(id: string) { return [...(this.lines.get(id) ?? [])] }
  async appendLine(id: string, line: string) { this.lines.set(id, [...(this.lines.get(id) ?? []), line.trim()]) }
  async replaceLines(id: string, lines: readonly string[]) { this.lines.set(id, [...lines]) }
  async remove(id: string) { this.lines.delete(id) }
}

void test('connection loss and an unsuccessful recovery retain the same orphaned WAL until native terminal state is read', async () => {
  const started = gate()
  const firstClient = fakeClient(async (method) => {
    if (method === 'thread/start') return { thread: { id: 'thread' } }
    if (method === 'turn/start') { started.resolve(); return { turn: { id: 'turn-1' } } }
    return {}
  })
  const recoveryClient = fakeClient(async (method) => method === 'thread/read'
    ? { thread: { id: 'thread', turns: [{ id: 'turn-1', status: 'completed', items: [{ type: 'agentMessage', text: 'retained recovery' }] }] } }
    : { thread: { id: 'thread' } })
  let connections = 0
  const dialect = new CodexAppServerDialect(CODEX_ENGINE, { createClient: async () => {
    connections += 1
    if (connections === 1) return firstClient
    if (connections === 2) throw new Error('temporary connection failure')
    return recoveryClient
  } })
  const service = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () => ({
    engineId: 'codex', startTurn: dialect.startTurn.bind(dialect), reattach: dialect.reattach.bind(dialect),
    cancel: dialect.cancel.bind(dialect), close: dialect.close.bind(dialect), approve: dialect.approve.bind(dialect),
  } as unknown as EngineDriver))
  const first = collect(service.run({ velarSessionId: 'session', engineId: 'codex', prompt: 'work', workspaceRoot: '/project', signal: new AbortController().signal }))
  await started.promise
  await Promise.resolve()
  firstClient.emit({ method: 'transport/error', params: { error: 'lost' } })
  await assert.rejects(first, EngineRunUnconfirmedError)
  assert.equal((await service.getLatestTurn('session'))?.state, 'orphaned')
  const recover = () => collect(service.reattach({ velarSessionId: 'session', workspaceRoot: '/project', signal: new AbortController().signal }))
  await assert.rejects(recover(), EngineRunUnconfirmedError)
  assert.equal((await service.getLatestTurn('session'))?.state, 'orphaned')
  const items = await recover()
  assert.equal(connections, 3)
  assert.equal((await service.getLatestTurn('session'))?.state, 'completed')
  assert.equal((await service.getLatestTurn('session'))?.turnSeq, 1)
  assert.equal(recoveryClient.calls.includes('turn/start'), false)
  assert.equal(items.some((item) => 'type' in item && item.type === 'text-delta' && item.text === 'retained recovery'), true)
})
