import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { mock } from 'bun:test'

import { ConversationFixturePerson, createConversationFixtureIdentity } from '../../../../fixtures/conversationPerson.ts'

const repository = resolve(import.meta.dirname, '../../../../..')
const source = (path) => resolve(repository, 'src', path)
const noop = () => undefined
const appEvents = new EventEmitter()
let environmentCloses = 0
let ipcRegistrations = 0
let ipcReleases = 0
mock.module('electron', () => ({
  app: { getVersion: () => 'test', once: appEvents.once.bind(appEvents) },
  powerMonitor: new EventEmitter(),
}))
mock.module(source('main/bootstrap/assembly/SharedResources.ts'), () => ({
  storagePathService: {},
  shellEnvironment: {
    dispose: async () => {
      environmentCloses++
    },
  },
}))
mock.module(source('main/bootstrap/ipc.ts'), () => ({
  createApplicationIpcRegistry: () => ({
    register: () => {
      ipcRegistrations++
      return () => {
        ipcReleases++
      }
    },
  }),
}))

const { MainServices } = await import(source('main/bootstrap/runtime/MainServices.ts'))
const { createConversationRuntime } = await import(
  source('main/application/runtime/ConversationRuntime.ts')
)
const { AssistanceService } = await import(source('main/application/services/AssistanceService.ts'))
const { RuntimeInspectionService } = await import(
  source('main/application/services/RuntimeInspectionService.ts')
)
const { assembleHookState } = await import(source('main/bootstrap/assembly/HooksAssembly.ts'))
const { sessionAccess } = await import(source('main/application/runtime/SessionAccess.ts'))

function deferred() {
  let resolve
  const promise = new Promise((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

const configured = deferred()
const runtimeDirectory = mkdtempSync(join(tmpdir(), 'velaros-main-services-person-'))
let signal
const runtime = createConversationRuntime({
  ...createConversationFixtureIdentity(),
  dataDir: runtimeDirectory,
  nodeExecutable: process.execPath,
  configure: async (_request, currentSignal) => {
    signal = currentSignal
    configured.resolve()
    await new Promise((_resolve, reject) => {
      currentSignal.addEventListener('abort', () => reject(currentSignal.reason), { once: true })
    })
    assert.fail('shutdown must cancel model preparation')
  },
  stream: () => ({ flush: async () => {}, handleEvent: noop, handleExecutionState: noop }),
})
let closeCalls = 0
let reentrantClose
const closeFailure = new Error('conversation close failed')
const close = runtime.close.bind(runtime)
runtime.close = () => {
  closeCalls++
  if (process.argv[2] === 'reentrant-close') reentrantClose = services.disposeAsync()
  const closed = close()
  return process.argv[2] === 'failed-close'
    ? closed.then(() => {
        throw closeFailure
      })
    : closed
}
const assistanceConfigured = deferred()
let assistanceSignal
const assistance = new AssistanceService({
  people: { get: async () => assert.fail('unused person') },
  selectModel: (chat, _system, selection) => ({ ...chat, ...selection }),
  assertAccess: () => sessionAccess.assertAuthenticated(),
  readSuggestionMemories: () => ({ count: 5, content: 'remembered preferences' }),
  config: {
    systemConfig: {
      auxiliaryModel: { enabled: true, provider: 'openai', model: 'test' },
    },
    modelProviders: { findRuntimeConfig: () => ({ apiKey: '', baseURL: '' }) },
  },
  modelResolver: {
    resolve: (_selection, _context, signal) => {
      assistanceSignal = signal
      assistanceConfigured.resolve()
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      )
    },
  },
})
const assistanceRequest = { sessionId: 'active', locale: 'en-US', phase: 'new-session', personId: null }
const inspectionEntered = deferred()
const inspectionReleased = deferred()
const inspection = new RuntimeInspectionService({
  activity: () => ({ executionEventCount: 0, lastExecutionEventAt: null }),
  sessions: {
    resolveHookMemberSessionId: async () => {
      inspectionEntered.resolve()
      await inspectionReleased.promise
      return { sessionId: 'active', found: true }
    },
  },
  execution: { resolve: () => assert.fail('interrupted inspection cannot reach execution') },
})
const inspectionCancelled = assert.rejects(inspection.wait({ sessionId: 'active' }), {
  code: 'CANCELLED',
})
await Promise.race([
  inspectionEntered.promise,
  inspectionCancelled.then(() => assert.fail('inspection ended before entering its held read')),
])
const hookState = assembleHookState()
const hookRenderer = Object.assign(new EventEmitter(), { id: 99, isDestroyed: () => false })
const hookReady = hookState.hookBridge.waitFor(hookRenderer, 30_000)
const hookPong = hookState.hookBridge.waitForPong(hookRenderer, 'shutdown-ping', 30_000)
hookState.velarHookGuideRelay.register('shutdown-bubble')
const hookGuide = hookState.velarHookGuideRelay.waitForResult('shutdown-bubble', 30_000)
const hookDeliveryCancelled = assert.rejects(
  hookState.hookTaskDelivery.deliver({
    commandId: 'shutdown-task',
    sessionId: 'active',
    fingerprint: 'task',
    sender: hookRenderer,
    authorization: { assertCurrent: noop },
    dispatch: noop,
  }),
  { code: 'CANCELLED' }
)
const calls = []
const historyReleased = deferred()
const windowsReleased = deferred()
const cliReleased = deferred()
const workspaceReleased = deferred()
const attachmentReleased = deferred()
const streamReleased = deferred()
const streamFailure = new Error('Stream recovery cleanup failed')
const cliFailure = new Error('CLI cleanup failed')
const consentReleased = deferred()
const consentFailure = new Error('consent cleanup failed')
const mark = (name) => () => {
  calls.push(name)
}
const services = new MainServices(
  {
    calls,
    conversationRuntime: runtime,
    assistanceService: assistance,
    runtimeInspection: inspection,
    hookBridge: hookState.hookBridge,
    hookTaskDelivery: hookState.hookTaskDelivery,
    velarHookGuideRelay: hookState.velarHookGuideRelay,
    workspaceRootService: {
      close: async () => {
        calls.push('workspaces')
        if (process.argv[2] === 'workspace-close') await workspaceReleased.promise
      },
    },
    streamRecoveryStore: {
      close: async () => {
        calls.push('stream-recovery')
        if (process.argv[2] === 'stream-close') await streamReleased.promise
        if (process.argv[2] === 'stream-failed') throw streamFailure
      },
    },
    cliService: {
      interrupt: () => {
        calls.push('cli-interrupt')
        return Promise.resolve()
      },
      dispose: () => {
        calls.push('cli')
        if (process.argv[2] === 'cli-failed') return Promise.reject(cliFailure)
        return process.argv[2] === 'cli-close' ? cliReleased.promise : Promise.resolve()
      },
    },
    shellHosts: {
      dispose: () => {
        calls.push('shell-hosts')
        return Promise.resolve()
      },
    },
    features: {
      prepareBundled: async () => {
        assert.equal(ipcRegistrations, 1)
        calls.push('prepare-bundled')
      },
      dispose: mark('features'),
    },
    featureAccess: { close: noop },
    publicApi: { stop: async () => {} },
    browserService: { start: noop, close: () => calls.push('browser') },
    velarHookHttpServer: { revokeAuthenticatedConnections: noop, stop: async () => {} },
    attachmentService: {
      close: async () => {
        calls.push('attachments')
        if (process.argv[2] === 'attachment-close') await attachmentReleased.promise
      },
    },
    historyService: {
      close: async () => {
        calls.push('chat-write')
        if (process.argv[2] === 'blocked-disposal') await historyReleased.promise
      },
    },
    desktopUpdateService: { dispose: mark('update') },
    scheduledTasks: { close: async () => {} },
    productAnalyticsLifecycle: {
      start: noop,
      dispose: () => {
        calls.push('consent')
        if (process.argv[2] === 'consent-failed') return Promise.reject(consentFailure)
        return process.argv[2] === 'consent-close' ? consentReleased.promise : Promise.resolve()
      },
    },
    cloudAccountService: { flushProductAnalytics: mark('analytics'), subscribeSessionEnded: () => noop },
  },
  async () => {
    calls.push('windows')
    assert.equal(calls.includes('shell-hosts'), true)
    assert.equal(calls.includes('browser'), true)
    assert.equal(calls.includes('chat-write'), false)
    assert.equal(calls.includes('stream-recovery'), false)
    assert.equal(ipcReleases, 0)
    if (process.argv[2] === 'windows-close') await windowsReleased.promise
  }
)
services.registerHandlers()
services.registerHandlers()
assert.equal(ipcRegistrations, 1)
assert.equal(calls.filter((entry) => entry === 'prepare-bundled').length, 1)
const request = (sessionId) => ({
  sessionId,
  personId: ConversationFixturePerson.id,
  message: { role: 'user', textBlocks: ['继续'], toolCalls: [] },
})
sessionAccess.setAuthenticated(true)
const assistanceCancelled = assert.rejects(assistance.generateSuggestions(assistanceRequest), {
  code: 'CANCELLED',
})
await Promise.race([
  assistanceConfigured.promise,
  assistanceCancelled.then(() => assert.fail('assistance ended before model resolution')),
])
const run = runtime.resolve('active').submit(request('active'))
const cancelled = Promise.allSettled([run.accepted, run.completed])
await Promise.race([
  configured.promise,
  cancelled.then((receipts) => assert.fail(`run ended before configuration: ${JSON.stringify(receipts)}`)),
])
const unhandled = []
const onUnhandled = (error) => unhandled.push(error)
process.on('unhandledRejection', onUnhandled)
try {
  const completion = services.disposeAsync()
  if (process.argv[2] === 'reentrant-close') assert.equal(reentrantClose, completion)
  const finished = Promise.allSettled([completion])
  // 准入必须在 disposeAsync 返回前关闭，而非等到清理队列走到会话步骤。
  assert.throws(() => runtime.resolve('immediate').submit(request('immediate')))
  assert.equal(services.disposeAsync(), completion)
  if (process.argv[2] === 'cli-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('chat-write'), false)
    assert.equal(calls.includes('cli-interrupt'), true)
    cliReleased.resolve()
  }
  assert.deepEqual(await Promise.all([hookReady, hookPong, hookGuide]), [false, false, null])
  await hookDeliveryCancelled
  assert.equal(hookRenderer.listenerCount('destroyed'), 0)
  assert.throws(() => hookState.velarHookGuideRelay.register('late'), { code: 'UNAVAILABLE' })
  await inspectionCancelled
  await assert.rejects(inspection.status({ sessionId: 'active' }), { code: 'UNAVAILABLE' })
  inspectionReleased.resolve()
  await cancelled
  await assistanceCancelled
  assert.equal(assistanceSignal.aborted, true)
  await assert.rejects(assistance.generateSuggestions(assistanceRequest), { code: 'UNAVAILABLE' })
  await new Promise((done) => setImmediate(done))
  assert.equal(signal.aborted, true)
  assert.equal(sessionAccess.authenticated, true)
  assert.equal(closeCalls, 1)
  assert.equal(environmentCloses, 1)
  assert.deepEqual(unhandled, [])
  assert.throws(() => runtime.resolve('later').submit(request('later')))
  if (process.argv[2] === 'windows-close') {
    assert.equal(calls.includes('windows'), true)
    assert.equal(calls.includes('chat-write'), false)
    assert.equal(calls.includes('stream-recovery'), false)
    windowsReleased.resolve()
  }
  if (process.argv[2] === 'blocked-disposal') {
    assert.equal(calls.includes('chat-write'), true)
    historyReleased.resolve()
  }
  if (process.argv[2] === 'stream-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('chat-write'), true)
    assert.equal(calls.includes('stream-recovery'), true)
    assert.equal(calls.includes('workspaces'), false)
    streamReleased.resolve()
  }
  if (process.argv[2] === 'attachment-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('stream-recovery'), true)
    assert.equal(calls.includes('workspaces'), false)
    attachmentReleased.resolve()
  }
  if (process.argv[2] === 'workspace-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('workspaces'), true)
    assert.equal(calls.includes('stream-recovery'), true)
    assert.equal(calls.includes('update'), false)
    workspaceReleased.resolve()
  }
  if (process.argv[2] === 'consent-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('analytics'), false)
    assert.equal(calls.includes('update'), true)
    consentReleased.resolve()
  }
  const [outcome] = await finished
  if (['failed-close', 'consent-failed', 'cli-failed', 'stream-failed'].includes(process.argv[2])) {
    assert.equal(outcome.status, 'rejected')
    assert.ok(outcome.reason instanceof AggregateError)
    assert.deepEqual(
      outcome.reason.errors.map((error) => error.cause),
      [
        process.argv[2] === 'stream-failed'
          ? streamFailure
          : process.argv[2] === 'cli-failed'
            ? cliFailure
            : process.argv[2] === 'consent-failed'
              ? consentFailure
              : closeFailure,
      ]
    )
  } else {
    assert.equal(outcome.status, 'fulfilled')
  }
  assert.deepEqual(calls, [
    'prepare-bundled',
    'cli',
    'attachments',
    'consent',
    'browser',
    'cli-interrupt',
    'features',
    'shell-hosts',
    'windows',
    'chat-write',
    'stream-recovery',
    'workspaces',
    'update',
    'analytics',
  ])
  assert.equal(services.disposeAsync(), completion)
  assert.equal(ipcReleases, 0)
  appEvents.emit('will-quit')
  appEvents.emit('will-quit')
  assert.equal(ipcReleases, 1)
  assert.equal(closeCalls, 1)
  assert.equal(environmentCloses, 1)
  assert.throws(() => runtime.resolve('finished').submit(request('finished')))
  assert.deepEqual(unhandled, [])
} finally {
  process.off('unhandledRejection', onUnhandled)
  historyReleased.resolve()
  windowsReleased.resolve()
  consentReleased.resolve()
  cliReleased.resolve()
  workspaceReleased.resolve()
  attachmentReleased.resolve()
  streamReleased.resolve()
  await close()
  await rm(runtimeDirectory, { recursive: true, force: true })
}
process.stdout.write('main services shutdown verified\n')
