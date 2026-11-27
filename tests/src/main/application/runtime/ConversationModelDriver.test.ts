import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ModelDriver, ModelTurnDelta, ModelTurnRequest } from '@velaros-ai/velaros/model'

import { ConversationModelDriver } from '../../../../../src/main/application/runtime/ConversationModelDriver'
import { ConversationModelQueue } from '../../../../../src/main/application/runtime/ConversationModelQueue'
import { ConversationContextCapacity } from '../../../../../src/main/domain/rules/ConversationContextCapacity'
import { contextUsageFromProvider } from '../../../../../src/main/domain/rules/ConversationRules'

const Request: ModelTurnRequest = {
  instructions: 'test',
  materials: [],
  compiledPrompt: 'test',
  response: { type: 'text' },
  mode: 'work',
  outputTokens: 12_000,
}

void test('shared model admission holds slots until stream completion and cancels queued work before dispatch', async () => {
  const queue = new ConversationModelQueue(1)
  const { driver, limits } = fixture()
  const model = new ConversationModelDriver(driver, limits, queue)
  const first = model.stream(Request, new AbortController().signal)[Symbol.asyncIterator]()
  await first.next()
  let dispatched = 0
  const abort = new AbortController()
  const cancelled = Array.fromAsync(
    model.stream(Request, abort.signal, async () => {
      dispatched += 1
    })
  )
  const failure = assert.rejects(cancelled, /cancel queued/)
  abort.abort(new Error('cancel queued'))
  await failure
  assert.equal(dispatched, 0)
  let nextStarted = false
  const next = Array.fromAsync(
    model.stream(Request, new AbortController().signal, async () => {
      nextStarted = true
    })
  )
  await Promise.resolve()
  assert.equal(nextStarted, false)
  await first.return?.()
  await next
  assert.equal(nextStarted, true)
})

function fixture(contextWindow?: number, tokens = 260_000) {
  const limits = new ConversationContextCapacity(contextWindow)
  let response: readonly ModelTurnDelta[] = [{ type: 'finish', reason: 'stop' }]
  const driver: ModelDriver = {
    id: 'provider/unknown-model',
    nativeTools: true,
    limits,
    estimate: async () => ({ tokens, precision: 'exact', basis: 'test' }),
    async *stream(request, signal) {
      assert.equal(request, Request)
      signal.throwIfAborted()
      yield* response
    },
  }
  const model = new ConversationModelDriver(driver, limits)
  return {
    model,
    driver,
    limits,
    reply: async (deltas: readonly ModelTurnDelta[], signal = new AbortController().signal) => {
      response = deltas
      return Array.fromAsync(model.stream(Request, signal))
    },
  }
}

void test('unknown capacity starts at a large provisional budget and provider usage keeps that distinction', () => {
  const { model } = fixture()
  assert.equal(model.limits.contextTokens, 1_000_000)
  assert.equal(model.limits.inputTokens, 983_904)
  assert.equal(model.nativeTools, true)
  const usage = contextUsageFromProvider({
    turn: 1,
    model: model.id,
    inputTokens: 260_000,
    limits: model.limits,
    timestamp: 1,
  })
  assert.equal(usage.contextWindowEstimated, true)
  assert.equal(usage.usableContextWindow, model.limits.inputTokens)
  assert.equal(usage.percent, (260_000 / model.limits.inputTokens) * 100)
})

void test('declared capacities remain authoritative, including small models', () => {
  for (const window of [4096, 8192, 32_000, 128_000, 2_000_000]) {
    const { limits } = fixture(window)
    assert.equal(limits.contextTokens, window)
    assert.equal(limits.contextWindowEstimated, false)
    assert(limits.inputTokens > 0)
    assert(limits.inputTokens + limits.outputTokens < window)
  }
})

void test('a rejected request learns the explicit maximum before recovery observes the error', async () => {
  const f = fixture()
  const limits = f.model.limits
  const response: ModelTurnDelta[] = [
    {
      type: 'error',
      code: 'context-limit',
      message:
        "This model's maximum context length is 200,000 tokens. You requested 260,000 tokens.",
    },
  ]
  assert.deepEqual(await f.reply(response), response)
  assert.equal(f.model.limits, limits)
  assert.equal(limits.contextTokens, 200_000)
  assert.equal(limits.inputTokens, 183_904)
  assert.equal(limits.contextWindowEstimated, false)
  await f.reply(response)
  assert.equal(limits.contextTokens, 200_000)
  assert.equal(limits.contextWindowEstimated, false)
})

void test('provider input-only maxima are distinguished from requested input and total windows', async () => {
  for (const message of [
    'prompt is too long: 260000 tokens > 200000 maximum',
    'input token count (260000) exceeds the maximum number of tokens allowed (200000)',
    'maximum input tokens: 200,000; received 260,000',
  ]) {
    const f = fixture()
    const reply = await f.reply([{ type: 'error', code: 'provider', message }])
    assert.equal(reply[0]?.type, 'error')
    assert.deepEqual(reply, [{ type: 'error', code: 'context-limit', message }])
    assert.equal(f.limits.inputTokens, 200_000 - 4096)
    assert.equal(f.limits.contextWindowEstimated, false)
  }
})

void test('a context rejection without a maximum tightens near the failed request', async () => {
  const f = fixture()
  await f.reply([{ type: 'error', code: 'context-limit', message: 'context_length_exceeded' }])
  assert.equal(f.limits.inputTokens, 234_000)
  assert.equal(f.limits.contextWindowEstimated, true)
})

void test('learning a small input capacity cannot regain rejected input when output reserve shrinks', async () => {
  const f = fixture()
  await f.reply([{ type: 'error', code: 'context-limit', message: 'maximum input tokens: 8192' }])
  assert(f.limits.inputTokens < 8192)
  assert(f.limits.outputTokens < 12_000)
  assert(f.limits.inputTokens + f.limits.outputTokens < f.limits.contextTokens)
})

void test('provider failures, accepted output and cancellation preserve capacity and stream identity', async () => {
  const f = fixture()
  const response: ModelTurnDelta[] = [
    { type: 'reasoning', text: 'thinking' },
    { type: 'text', text: 'answer' },
    { type: 'tool-call', value: { id: 'call', name: 'exec', input: { code: '1 + 1' } } },
    { type: 'usage', inputTokens: 180_000, outputTokens: 100 },
    { type: 'finish', reason: 'stop' },
  ]
  assert.deepEqual(await f.reply(response), response)
  const failure: ModelTurnDelta[] = [
    { type: 'error', code: 'provider', message: 'rate limit: 200000 tokens per minute' },
  ]
  assert.deepEqual(await f.reply(failure), failure)
  assert.equal(f.limits.contextTokens, 1_000_000)
  const rateFailure: ModelTurnDelta[] = [
    {
      type: 'error',
      code: 'provider',
      message: 'rate limit: 260000 tokens > 200000 maximum per minute',
      retryAfterMs: 1000,
    },
  ]
  assert.deepEqual(await f.reply(rateFailure), rateFailure)
  assert.equal(f.limits.contextTokens, 1_000_000)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(f.reply(response, controller.signal), { name: 'AbortError' })
  assert.equal(f.limits.contextTokens, 1_000_000)
})

void test('Desktop finishes local estimation before dispatch registration and forwards the host identity', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  let registrations = 0
  let calls = 0
  f.driver.estimate = async () => {
    entered.resolve()
    await ready.promise
    return { tokens: 10, precision: 'exact', basis: 'fixture' }
  }
  f.driver.stream = async function* (request) {
    assert.equal(registrations, 1)
    assert.equal(request.budgetRequestId, 'desktop-physical-request')
    calls++
    yield { type: 'finish', reason: 'stop' }
  }
  const request = { ...Request, budgetRequestId: 'desktop-physical-request' }
  const pending = Array.fromAsync(
    f.model.stream(request, new AbortController().signal, async () => {
      registrations++
    })
  )
  await entered.promise
  assert.equal(registrations, 0)
  ready.resolve()
  await pending
  assert.equal(calls, 1)
  assert.equal(registrations, 1)
})

void test('Desktop dispatch registration failure sends no provider request', async () => {
  const f = fixture()
  const failure = new Error('fixture accounting failure')
  let calls = 0
  f.driver.stream = async function* () {
    calls++
    yield { type: 'finish', reason: 'stop' }
  }
  await assert.rejects(
    Array.fromAsync(
      f.model.stream(Request, new AbortController().signal, async () => {
        throw failure
      })
    ),
    (error) => error === failure
  )
  assert.equal(calls, 0)
})

void test('Desktop preserves received usage after cancellation while stopping subsequent output', async () => {
  const f = fixture()
  const cancel = new AbortController()
  f.driver.stream = async function* () {
    cancel.abort()
    yield { type: 'usage', inputTokens: 19, outputTokens: 7 }
    yield { type: 'text', text: 'late answer' }
  }
  const iterator = f.model.stream(Request, cancel.signal)[Symbol.asyncIterator]()
  assert.deepEqual((await iterator.next()).value, {
    type: 'usage',
    inputTokens: 19,
    outputTokens: 7,
  })
  await assert.rejects(iterator.next(), { name: 'AbortError' })
})

void test('an initial gateway 403 tries the other protocol once and keeps it after completion', async () => {
  const { driver, limits } = fixture()
  driver.stream = async function* () {
    yield { type: 'error', code: 'provider', message: 'Forbidden', httpStatus: 403 }
  }
  let resolved = 0
  let saved = 0
  let registered = 0
  const alternate: ModelDriver = {
    ...driver,
    id: 'openai-responses/unknown-model',
    async *stream() {
      yield { type: 'text', text: 'OK' }
      assert.equal(saved, resolved - 1)
      yield { type: 'finish', reason: 'stop' }
    },
  }
  const model = new ConversationModelDriver(driver, limits, undefined, {
    resolve: async () => {
      resolved++
      return alternate
    },
    onSuccess: () => {
      saved++
    },
  })
  const signal = new AbortController().signal
  const result = await Array.fromAsync(
    model.stream(Request, signal, async () => {
      registered++
    })
  )
  assert.deepEqual(result, [
    { type: 'text', text: 'OK' },
    { type: 'finish', reason: 'stop' },
  ])
  assert.equal(model.id, alternate.id)
  assert.equal(registered, 1)
  assert.equal(saved, 1)
  alternate.stream = async function* () {
    yield { type: 'finish', reason: 'stop' }
  }
  await Array.fromAsync(model.stream(Request, signal))
  assert.equal(resolved, 1)
  assert.equal(saved, 1)
})

void test('a gateway failure after output leaves the current protocol in use', async () => {
  const { driver, limits } = fixture()
  driver.stream = async function* () {
    yield { type: 'text', text: 'partial' }
    yield { type: 'error', code: 'provider', message: 'Forbidden', httpStatus: 403 }
  }
  const model = new ConversationModelDriver(driver, limits, undefined, {
    resolve: async () => assert.fail('partial output must prevent fallback'),
    onSuccess: () => assert.fail('no protocol change'),
  })
  const results = await Array.fromAsync(model.stream(Request, new AbortController().signal))
  assert.deepEqual(
    results.map((event) => event.type),
    ['text', 'error']
  )
})

void test('a failed alternate does not become the preferred gateway protocol', async () => {
  const { driver, limits } = fixture()
  const refusal = {
    type: 'error',
    code: 'provider',
    message: 'Forbidden',
    httpStatus: 403,
  } as const
  driver.stream = async function* () {
    yield refusal
  }
  let resolved = 0
  const model = new ConversationModelDriver(driver, limits, undefined, {
    resolve: async () => {
      resolved++
      return { ...driver, id: 'openai-responses/unknown-model' }
    },
    onSuccess: () => assert.fail('rejected requests cannot change settings'),
  })
  const signal = new AbortController().signal
  assert.deepEqual(await Array.fromAsync(model.stream(Request, signal)), [refusal])
  assert.deepEqual(await Array.fromAsync(model.stream(Request, signal)), [refusal])
  assert.equal(model.id, driver.id)
  assert.equal(resolved, 1)
})
