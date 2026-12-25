import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTick } from 'node:timers/promises'

import {
  createModelRequestClient,
  type ModelRequestClientApi,
  type ModelRequestObjectInput,
} from '@velaros-ai/velaros/model'

import {
  AssistanceService,
  type AssistanceServiceOptions,
} from '../../../../src/main/application/services/AssistanceService'
import type { ChatSuggestionDraftSet } from '../../../../src/main/domain/rules/AssistanceRules'

const request = {
  phase: 'new-session' as const,
  personId: null,
  sessionId: 'session',
  locale: 'en-US' as const,
}
const emptyDraft: ChatSuggestionDraftSet = { suggestions: [] }
const emptyResponse = { suggestions: [], memoryCount: 5 }

function stubSuggestionRequest(
  client: ModelRequestClientApi,
  generate: (input: ModelRequestObjectInput) => Promise<ChatSuggestionDraftSet>
) {
  client.generateObject = async <T>(input: ModelRequestObjectInput<T>) =>
    (await generate(input)) as T
}

function fixture(overrides: Partial<AssistanceServiceOptions> = {}) {
  const requests = createModelRequestClient()
  stubSuggestionRequest(requests, async () => emptyDraft)
  const selections: unknown[] = []
  const contexts: unknown[] = []
  const runtime: any = {
    model: 'configured-model',
    provider: (_model: string, options: unknown) => {
      contexts.push(options)
      return 'model'
    },
    modelRequestOptions: { requestPolicy: { temperature: 0.2 } },
  }
  const config: any = {
    chatConfig: { provider: 'openai', model: 'chat-model' },
    systemConfig: {
      auxiliaryModel: {
        provider: 'openai',
        model: 'configured-model',
        enabled: true,
        nextSuggestions: true,
        skillCapture: true,
      },
    },
  }
  const service = new AssistanceService({
    people: { get: async () => assert.fail('base suggestions must not read a person') },
    config,
    selectModel: (chat, _system, selection) => ({
      ...chat,
      provider: selection.provider ?? chat.provider,
      model: selection.model ?? chat.model,
    }),
    requests,
    assertAccess: () => {},
    readSuggestionMemories: () => ({ count: 5, content: 'remembered preferences' }),
    modelResolver: {
      resolve: async (selection) => {
        selections.push(selection)
        return runtime
      },
    },
    ...overrides,
  })
  return { service, runtime, requests, config, selections, contexts }
}

void test('uses the configured auxiliary model at the low reasoning level with the session context', async () => {
  const { service, requests, selections, contexts } = fixture()
  stubSuggestionRequest(requests, async (input) => {
    assert.match(String(input.system), /Write in English/u)
    assert.equal(input.endpoint, 'chat.suggestions.new-session')
    assert.equal(input.maxRetries, 0)
    assert.deepEqual(input.messages, [
      { role: 'user', content: 'Relevant long-term memories:\nremembered preferences' },
    ])
    return emptyDraft
  })
  assert.deepEqual(
    await service.generateSuggestions({ ...request, model: 'ignored-selection' }),
    emptyResponse
  )
  assert.deepEqual(selections, [
    {
      provider: 'openai',
      model: 'configured-model',
      reasoningLevel: 'low',
    },
  ])
  assert.deepEqual(contexts, [
    { requestPolicy: { temperature: 0.2 }, runtimeContext: { sessionId: 'session' } },
  ])
  await service.close()
})

void test('suggestions without a configured override use the requested conversation model', async () => {
  const { service, config, selections } = fixture()
  config.systemConfig.auxiliaryModel = {
    ...config.systemConfig.auxiliaryModel,
    provider: '',
    model: '',
    enabled: true,
  }
  assert.deepEqual(
    await service.generateSuggestions({ ...request, model: 'session-model' }),
    emptyResponse
  )
  assert.deepEqual(selections, [
    {
      provider: 'openai',
      model: 'session-model',
      reasoningLevel: 'low',
    },
  ])
  await service.close()
})

void test('next suggestions block history reads and late replies without disabling new-session ideas', async () => {
  const pending = Promise.withResolvers<void>()
  let reads = 0
  const { service, config } = fixture({
    nextSuggestions: async () => {
      reads++
      await pending.promise
      return [{ title: 'Check', reason: 'Test', prompt: 'Check the results', confidence: 0.95 }]
    },
  })
  const next = () =>
    service.generateSuggestions({
      sessionId: 'session',
      phase: 'next-turn',
      locale: 'en-US',
      inputId: 'fixture-input',
    })
  const running = next()
  config.systemConfig.auxiliaryModel.nextSuggestions = false
  pending.resolve()
  assert.deepEqual((await running).suggestions, [])
  assert.deepEqual((await next()).suggestions, [])
  assert.equal(reads, 1)
  assert.deepEqual(await service.generateSuggestions(request), emptyResponse)
  await service.close()
})

void test('disabled auxiliary features do not resolve models or read suggestion memories', async () => {
  const { service, config, selections } = fixture({
    readSuggestionMemories: () => assert.fail('disabled suggestions read memories'),
  })
  config.systemConfig.auxiliaryModel.enabled = false
  for (const phase of ['new-session', 'next-turn'] as const) {
    assert.deepEqual(
      await service.generateSuggestions({
        sessionId: 'session',
        locale: 'en-US',
        ...(phase === 'new-session'
          ? { phase, personId: null }
          : { phase, inputId: 'fixture-input' }),
      }),
      { suggestions: [], memoryCount: 0 }
    )
  }
  assert.deepEqual(selections, [])
  await service.close()
})

void test('timeout includes model resolution and stops a late resolver from starting a request', async (t) => {
  const keepAlive = setTimeout(() => {}, 1_000)
  t.after(() => clearTimeout(keepAlive))
  const resolved = Promise.withResolvers<any>()
  let signal: AbortSignal | undefined
  const { service, requests, runtime } = fixture({
    suggestionsTimeoutMs: 10,
    modelResolver: {
      resolve: (_selection, _context, currentSignal) => {
        signal = currentSignal
        return resolved.promise
      },
    },
  })
  stubSuggestionRequest(requests, async () =>
    assert.fail('timed-out resolution must not make a request')
  )
  await assert.rejects(service.generateSuggestions(request), { code: 'TIMEOUT' })
  assert.equal(signal?.aborted, true)
  let closed = false
  const closing = service.close().then(() => {
    closed = true
  })
  await nextTick()
  assert.equal(closed, false, 'close waits for actual resolver cleanup')
  resolved.resolve(runtime)
  await closing
})

void test('interrupt cancels resolution, shares its receipt and permits later work', async () => {
  const entered = Promise.withResolvers<void>()
  const resolved = Promise.withResolvers<any>()
  let signal: AbortSignal | undefined
  const { service, runtime, requests } = fixture({
    modelResolver: {
      resolve: (_selection, _context, currentSignal) => {
        signal = currentSignal
        entered.resolve()
        return resolved.promise
      },
    },
  })
  let calls = 0
  stubSuggestionRequest(requests, async () => {
    calls++
    return emptyDraft
  })
  const pending = assert.rejects(service.generateSuggestions(request), { code: 'CANCELLED' })
  await entered.promise
  const interrupting = service.interrupt()
  assert.equal(service.interrupt(), interrupting)
  assert.equal(signal?.aborted, true)
  await pending
  await assert.rejects(service.generateSuggestions(request), { code: 'UNAVAILABLE' })
  resolved.resolve(runtime)
  await interrupting
  assert.equal(calls, 0)
  assert.deepEqual(await service.generateSuggestions(request), emptyResponse)
  assert.equal(calls, 1)
  await service.close()
})

void test('close aborts a live suggestion request, waits for cleanup and permanently seals admission', async () => {
  const { service, requests } = fixture()
  const entered = Promise.withResolvers<void>()
  const released = Promise.withResolvers<ChatSuggestionDraftSet>()
  let signal: AbortSignal | undefined
  stubSuggestionRequest(requests, (input) => {
    signal = input.abortSignal
    entered.resolve()
    return released.promise
  })
  const pending = assert.rejects(service.generateSuggestions(request), { code: 'CANCELLED' })
  await entered.promise
  const closing = service.close()
  assert.equal(service.close(), closing)
  assert.equal(signal?.aborted, true)
  await pending
  let closed = false
  void closing.then(() => {
    closed = true
  })
  await nextTick()
  assert.equal(closed, false)
  released.resolve(emptyDraft)
  await closing
  await assert.rejects(service.generateSuggestions(request), { code: 'UNAVAILABLE' })
})

void test('resolver reentry sees its registered operation and shared close receipt', async () => {
  let closing: Promise<void> | undefined
  const { service, runtime, requests } = fixture({
    modelResolver: {
      resolve: async () => {
        closing = service.close()
        return runtime
      },
    },
  })
  stubSuggestionRequest(requests, async () =>
    assert.fail('close during resolution must stop execution')
  )
  await assert.rejects(service.generateSuggestions(request), { code: 'CANCELLED' })
  assert.equal(service.close(), closing)
  await closing
})

void test('denied account access cannot read memory or resolve a model', async () => {
  const denied = new Error('account access denied')
  const { service } = fixture({
    assertAccess: () => {
      throw denied
    },
    readSuggestionMemories: () => assert.fail('memory read after logout'),
    modelResolver: { resolve: async () => assert.fail('model resolution after logout') },
  })
  await assert.rejects(service.generateSuggestions(request), (error) => error === denied)
})

void test('account logout interrupts auxiliary work and login permits a fresh request', async () => {
  const { createAccountRuntime } = await import(
    '../../../../src/main/application/runtime/AccountRuntime'
  )
  const { createSessionAccess } = await import(
    '../../../../src/main/application/runtime/SessionAccess'
  )
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const { service, requests } = fixture({ assertAccess: () => access.assertAuthenticated() })
  const entered = Promise.withResolvers<void>()
  stubSuggestionRequest(requests, ({ abortSignal }) => {
    entered.resolve()
    return new Promise((_resolve, reject) =>
      abortSignal?.addEventListener('abort', () => reject(abortSignal.reason), { once: true })
    )
  })
  const account = createAccountRuntime({
    access,
    ingress: { async start() {}, async stop() {}, revokeAuthenticatedConnections() {} },
    interrupt: [() => service.interrupt()],
    async refreshSession() {},
    onAccountReady() {},
  })
  await account.start()
  const cancelled = assert.rejects(service.generateSuggestions(request), { code: 'CANCELLED' })
  await entered.promise
  access.setAuthenticated(false)
  await cancelled
  await access.waitForTransition()
  await assert.rejects(service.generateSuggestions(request), { code: 'AUTH' })
  access.setAuthenticated(true)
  await access.waitForTransition()
  stubSuggestionRequest(requests, async () => emptyDraft)
  assert.deepEqual(await service.generateSuggestions(request), emptyResponse)
  await account.disposeAsync()
  await service.close()
})
