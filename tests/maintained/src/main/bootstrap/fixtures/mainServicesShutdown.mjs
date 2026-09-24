import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mock } from 'bun:test'
import { EventEmitter } from 'node:events'

const repository = resolve(import.meta.dirname, '../../../../../..')
const source = (path) => resolve(repository, 'src', path)
const noop = () => undefined
const appEvents = new EventEmitter()
let environmentCloses = 0
let ipcRegistrations = 0
let ipcReleases = 0
mock.module('electron', () => ({
  app: { getVersion: () => 'test', once: appEvents.once.bind(appEvents) },
}))
mock.module('@velaros-ai/agent', () => ({ configureAppRuntimeFacts: noop }))
mock.module(source('mods/mainRegistry.ts'), () => ({
  BundledDesktopModMainTrustPolicy: {},
  createDesktopModMainCapabilities: () => [],
  createDesktopModMainKernelModules: () => [],
  createDesktopModMainServiceInitializers: ({ services }) => ({
    initialize: noop,
    dispose: () => services.calls.push('mods'),
  }),
}))
mock.module(source('main/platform/bootstrap/assembly/SharedResources.ts'), () => ({
  storagePathService: {},
  shellEnvironment: {
    dispose: async () => {
      environmentCloses++
    },
  },
}))
mock.module(source('main/platform/bootstrap/ipc.ts'), () => ({
  createApplicationIpcRegistry: () => ({
    register: () => {
      ipcRegistrations++
      return () => {
        ipcReleases++
      }
    },
  }),
}))

const { MainServices } = await import(source('main/platform/bootstrap/runtime/MainServices.ts'))
const { createConversationRuntime } = await import(
  source('main/platform/application/runtime/ConversationRuntime.ts')
)
const { AssistanceService } = await import(
  source('main/platform/application/services/AssistanceService.ts')
)
const { RuntimeInspectionService } = await import(
  source('main/platform/application/services/RuntimeInspectionService.ts')
)
const { assembleHookState } = await import(
  source('main/platform/bootstrap/assembly/HooksAssembly.ts')
)
const { BrowserPreviewService } = await import(
  source('main/platform/application/services/BrowserPreviewService.ts')
)
const { sessionAccess } = await import(source('main/platform/application/runtime/SessionAccess.ts'))

function deferred() {
  let resolve
  const promise = new Promise((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

const previewEntered = deferred()
const previewReleased = deferred()
let previewSignal,
  previewStops = 0
const preview = new BrowserPreviewService({
  createLease: () => sessionAccess.createLease(),
  automationMode: () => 'external',
  context: () => ({ url: 'https://example.com' }),
  source: {
    startPreviewFrameStream: async (_session, _context, _options, _emit, signal) => {
      previewSignal = signal
      previewEntered.resolve()
      await previewReleased.promise
    },
    stopPreviewFrameStream: async () => {
      previewStops++
    },
  },
})
const previewClient = { id: 1, isDestroyed: () => false, onDestroyed: () => noop, send: noop }
const configured = deferred()
let signal
const runtime = createConversationRuntime({
  dataDir: '/unused-main-services-shutdown-test',
  runner: { run: () => assert.fail('shutdown regression must not execute code') },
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
  assertAccess: () => sessionAccess.assertAuthenticated(),
  config: {
    systemConfig: {
      thinkingDepth: 'balanced',
      auxiliaryModels: {
        thinkingTranslation: { enabled: true, provider: 'openai', model: 'test' },
      },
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
const assistanceRequest = { sessionId: 'active', locale: 'en-US', text: 'thinking' }
const inspectionEntered = deferred()
const inspectionReleased = deferred()
const inspection = new RuntimeInspectionService({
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
await inspectionEntered.promise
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
const engineReleased = deferred()
const engineFailure = new Error('engine close failed')
const speechReleased = deferred()
const cliReleased = deferred()
const outputReleased = deferred()
const workspaceReleased = deferred()
const attachmentReleased = deferred()
const streamReleased = deferred()
const streamFailure = new Error('Stream recovery cleanup failed')
const cliFailure = new Error('CLI cleanup failed')
const consentReleased = deferred()
const consentFailure = new Error('consent cleanup failed')
let speechInterrupted = 0
const mark = (name) => () => {
  calls.push(name)
}
const services = new MainServices({
  calls,
  conversationRuntime: runtime,
  browserPreviewService: preview,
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
  commandOutputStore: {
    close: async () => {
      calls.push('command-output-close')
      if (process.argv[2] === 'output-close') await outputReleased.promise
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
  modMainContributions: [],
  modService: {},
  velarHookHttpServer: { revokeAuthenticatedConnections: noop, stop: async () => {} },
  attachmentService: {
    close: async () => {
      calls.push('attachments')
      if (process.argv[2] === 'attachment-close') await attachmentReleased.promise
    },
  },
  systemDomainService: { terminateAllBackgroundTasks: async () => {} },
  historyService: {
    close: async () => {
      calls.push('chat-write')
      if (process.argv[2] === 'blocked-disposal') await historyReleased.promise
    },
  },
  browserResources: { runtime: { closeAllSessions: noop }, close: mark('browser-resources') },
  memoryService: { close: mark('memory-store') },
  engineChatService: {
    close: async () => {
      calls.push('engine')
      if (process.argv[2] === 'engine-close') await engineReleased.promise
      if (process.argv[2] === 'engine-failed') throw engineFailure
    },
    interrupt: async () => {},
  },
  toolBootstrap: { registerDefaults: noop },
  kernelRuntime: { dispose: mark('kernel') },
  kernelStateBackend: { close: mark('kernel-store') },
  desktopUpdateService: { dispose: mark('update') },
  appResourcePluginInstaller: { dispose: mark('resources') },
  whisperTranscriptionService: {
    dispose: () => {
      calls.push('speech')
      return process.argv[2] === 'speech-close' ? speechReleased.promise : Promise.resolve()
    },
    interrupt: () => {
      speechInterrupted++
    },
  },
  productAnalyticsConsent: {
    start: noop,
    dispose: () => {
      calls.push('consent')
      if (process.argv[2] === 'consent-failed') return Promise.reject(consentFailure)
      return process.argv[2] === 'consent-close' ? consentReleased.promise : Promise.resolve()
    },
  },
  cloudAccountService: { flushProductAnalytics: mark('analytics') },
})
services.registerHandlers()
services.registerHandlers()
assert.equal(ipcRegistrations, 1)
const request = (sessionId) => ({
  sessionId,
  messages: [{ role: 'user', textBlocks: ['继续'], toolCalls: [] }],
})
sessionAccess.setAuthenticated(true)
const assistanceCancelled = assert.rejects(assistance.translateThinking(assistanceRequest), {
  code: 'CANCELLED',
})
await assistanceConfigured.promise
const run = runtime.resolve('active').submit({}, request('active'))
const cancelled = Promise.allSettled([run.accepted, run.completed])
await configured.promise
let previewCancelled
if (process.argv[2] === 'preview-close') {
  previewCancelled = assert.rejects(
    preview.start(previewClient, { sessionId: 'preview' }),
    /stopped/
  )
  await previewEntered.promise
}
const unhandled = []
const onUnhandled = (error) => unhandled.push(error)
process.on('unhandledRejection', onUnhandled)
try {
  const completion = services.disposeAsync()
  if (process.argv[2] === 'reentrant-close') assert.equal(reentrantClose, completion)
  const finished = Promise.allSettled([completion])
  // 准入必须在 disposeAsync 返回前关闭，而非等到清理队列走到会话步骤。
  assert.throws(() => runtime.resolve('immediate').submit({}, request('immediate')))
  assert.equal(services.disposeAsync(), completion)
  assert.equal(speechInterrupted, 1)
  if (process.argv[2] === 'speech-close') {
    await new Promise((done) => setImmediate(done))
    assert.deepEqual(calls, [
      'engine',
      'cli',
      'attachments',
      'speech',
      'resources',
      'consent',
      'cli-interrupt',
    ])
    speechReleased.resolve()
  }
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
  if (process.argv[2] === 'preview-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(previewSignal.aborted, true)
    assert.equal(calls.includes('chat-write'), false)
    await assert.rejects(preview.start(previewClient, { sessionId: 'late' }), /stopping/)
    previewReleased.resolve()
    await previewCancelled
    assert.equal(previewStops, 1)
  }
  await cancelled
  await assistanceCancelled
  assert.equal(assistanceSignal.aborted, true)
  await assert.rejects(assistance.translateThinking(assistanceRequest), { code: 'UNAVAILABLE' })
  await new Promise((done) => setImmediate(done))
  assert.equal(signal.aborted, true)
  assert.equal(sessionAccess.authenticated, true)
  assert.equal(closeCalls, 1)
  assert.equal(environmentCloses, 1)
  assert.deepEqual(unhandled, [])
  assert.throws(() => runtime.resolve('later').submit({}, request('later')))
  if (process.argv[2] === 'blocked-disposal') {
    assert.equal(calls.includes('chat-write'), true)
    historyReleased.resolve()
  }
  if (process.argv[2] === 'engine-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('execution'), false)
    assert.equal(calls.includes('chat-write'), false)
    engineReleased.resolve()
  }
  if (process.argv[2] === 'stream-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('browser-resources'), true)
    assert.equal(calls.includes('stream-recovery'), true)
    assert.equal(calls.includes('command-output-close'), false)
    streamReleased.resolve()
  }
  if (process.argv[2] === 'attachment-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('browser-resources'), true)
    assert.equal(calls.includes('command-output-close'), false)
    attachmentReleased.resolve()
  }
  if (process.argv[2] === 'output-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('browser-resources'), true)
    assert.equal(calls.includes('command-output-close'), true)
    assert.equal(calls.includes('memory-store'), false)
    outputReleased.resolve()
  }
  if (process.argv[2] === 'workspace-close') {
    await new Promise((done) => setImmediate(done))
    assert.equal(calls.includes('workspaces'), true)
    assert.equal(calls.includes('memory-store'), true)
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
  if (
    ['failed-close', 'consent-failed', 'cli-failed', 'stream-failed', 'engine-failed'].includes(
      process.argv[2]
    )
  ) {
    assert.equal(outcome.status, 'rejected')
    assert.ok(outcome.reason instanceof AggregateError)
    assert.deepEqual(
      outcome.reason.errors.map((error) => error.cause),
      [
        process.argv[2] === 'engine-failed'
          ? engineFailure
          : process.argv[2] === 'stream-failed'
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
    'engine',
    'cli',
    'attachments',
    'speech',
    'resources',
    'consent',
    'cli-interrupt',
    'chat-write',
    'mods',
    'kernel',
    'kernel-store',
    'browser-resources',
    'stream-recovery',
    'command-output-close',
    'memory-store',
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
  assert.throws(() => runtime.resolve('finished').submit({}, request('finished')))
  assert.deepEqual(unhandled, [])
} finally {
  process.off('unhandledRejection', onUnhandled)
  historyReleased.resolve()
  engineReleased.resolve()
  speechReleased.resolve()
  consentReleased.resolve()
  cliReleased.resolve()
  outputReleased.resolve()
  workspaceReleased.resolve()
  attachmentReleased.resolve()
  streamReleased.resolve()
  await close()
}
process.stdout.write('main services shutdown verified\n')
