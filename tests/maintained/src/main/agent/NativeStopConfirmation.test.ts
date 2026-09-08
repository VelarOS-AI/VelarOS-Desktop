import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CODEX_ENGINE } from '@agent-engines/main/runtime/descriptors'
import { CodexAppServerDialect } from '@agent-engines/main/runtime/dialects/codexAppServer'
import type { CodexRpcEnvelope } from '@agent-engines/main/runtime/dialects/CodexAppServerClient'
import { EngineStopUnconfirmedError } from '@agent-engines/main/runtime/EngineStopConfirmation'
import type { EngineStreamItem } from '@agent-engines/main/runtime/types'

function fixture(timeout = 1_000) {
  let listener: ((event: CodexRpcEnvelope) => void) | undefined
  const calls: string[] = []
  const client = {
    async request(method: string) {
      calls.push(method)
      if (method === 'thread/start') return { thread: { id: 'thread-1' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      return {}
    },
    notify() {}, respond() {}, async close() {},
    onEnvelope(next: (event: CodexRpcEnvelope) => void) { listener = next; return () => { listener = undefined } },
  }
  const dialect = new CodexAppServerDialect(CODEX_ENGINE, {
    createClient: async () => client,
    stopConfirmationTimeoutMs: timeout,
  })
  const controller = new AbortController()
  const items: EngineStreamItem[] = []
  let finished = false
  const run = (async () => {
    try {
      for await (const item of dialect.startTurn({
        velarSessionId: 'session-1', turnSeq: 1, engineSessionId: null,
        prompt: 'hello', workspaceRoot: '/project', sandboxProfile: 'default',
        overrides: {}, signal: controller.signal, onEngineSessionId: async () => {},
      })) items.push(item)
    } finally { finished = true }
  })()
  void run.catch(() => {})
  return { dialect, controller, calls, items, run, finished: () => finished,
    emit: (event: CodexRpcEnvelope) => listener?.(event) }
}
async function started(f: ReturnType<typeof fixture>) {
  for (let i = 0; i < 30; i += 1) {
    if (f.calls.includes('turn/start')) { await Promise.resolve(); return }
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.fail('native turn did not start')
}

void test('interrupt acceptance keeps cancellation and output open until native turn/completed', async () => {
  const f = fixture()
  await started(f)
  f.controller.abort()
  let stopSettled = false
  const stop = f.dialect.cancel().then(() => { stopSettled = true })
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(f.calls.filter((method) => method === 'turn/interrupt').length, 1)
  assert.equal(stopSettled, false)
  assert.equal(f.finished(), false)
  f.emit({ method: 'item/agentMessage/delta', params: { delta: 'retained work' } })
  f.emit({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'interrupted' } } })
  await stop
  await f.run
  assert.equal(stopSettled, true)
  assert.equal(f.items.some((item) => 'type' in item && item.type === 'text-delta' && item.text === 'retained work'), true)
})

void test('missing terminal acknowledgement has a bounded unconfirmed error, not successful abortion', async () => {
  const f = fixture(15)
  await started(f)
  f.controller.abort()
  await assert.rejects(f.dialect.cancel(), EngineStopUnconfirmedError)
  await assert.rejects(f.run, EngineStopUnconfirmedError)
})

void test('transport disconnect during stopping preserves an unconfirmed error', async () => {
  const f = fixture()
  await started(f)
  f.controller.abort()
  const stop = f.dialect.cancel()
  f.emit({ method: 'transport/error', params: { error: 'connection lost' } })
  await assert.rejects(stop, EngineStopUnconfirmedError)
  await assert.rejects(f.run, EngineStopUnconfirmedError)
})
