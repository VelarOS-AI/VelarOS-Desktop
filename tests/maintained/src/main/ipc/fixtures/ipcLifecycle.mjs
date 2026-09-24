import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { mock } from 'bun:test'

const handlers = new Map()
const native = new EventEmitter()
native.handle = (channel, handler) => {
  if (handlers.has(channel)) throw new Error('duplicate handler')
  handlers.set(channel, handler)
}
native.removeHandler = (channel) => handlers.delete(channel)
let windows = []
let resolvePermissionSession = () => {
  throw new Error('session test not initialized')
}
let openDialog = async () => ({ canceled: true, filePaths: [] })
const shellCalls = []
let openPathFailure = ''
mock.module('electron', () => ({
  ipcMain: native,
  app: { getVersion: () => 'test' },
  session: {
    get defaultSession() {
      return resolvePermissionSession('default')
    },
    fromPartition: (partition) => resolvePermissionSession(partition),
  },
  desktopCapturer: {},
  Notification: {},
  shell: {
    openPath: async (path) => {
      shellCalls.push(['openPath', path])
      return openPathFailure
    },
    showItemInFolder: (path) => shellCalls.push(['showItemInFolder', path]),
  },
  systemPreferences: {},
  BrowserWindow: {
    getAllWindows: () => windows,
    fromWebContents: (sender) => windows.find((window) => window.webContents === sender),
  },
  dialog: { showOpenDialog: (options) => openDialog(options) },
}))
const root = resolve(import.meta.dirname, '../../../../../..')
const { IpcEndpoint, createIpcRegistry, typedIpc } = await import(
  resolve(root, 'src/main/platform/adapters/ipc/index.ts')
)
const { IpcChannel } = await import(resolve(root, 'packages/ipc/src/channels.ts'))
const event = (url) => {
  const frame = { url }
  frame.top = frame
  return { senderFrame: frame }
}
const trusted = event('file:///desktop/index.html')

if (process.argv[2] === 'browser-preview') {
  const { createBrowserPreviewIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/BrowserPreviewIpc.ts'))
  const { BrowserPreviewService } = await import(resolve(root, 'src/main/platform/application/services/BrowserPreviewService.ts'))
  let starts = 0, stops = 0, emit
  const service = new BrowserPreviewService({
    createLease: () => ({ assertCurrent: () => {} }),
    automationMode: () => 'external',
    context: () => ({ url: 'https://example.com' }),
    source: {
      startPreviewFrameStream: async (_id, _context, _options, onEvent) => { starts++; emit = onEvent },
      stopPreviewFrameStream: async () => { stops++ },
    },
  })
  const release = createBrowserPreviewIpc(service).register()
  const sent = []
  let destroyed = false
  const sender = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => destroyed, send: (...args) => sent.push(args) })
  const caller = { ...trusted, sender }
  const start = handlers.get(IpcChannel.Chat_StartBrowserPreviewStream)
  assert.equal((await start(caller, { sessionId: '' })).ok, false)
  assert.equal((await start({ ...event('https://untrusted.example'), sender }, { sessionId: 'session' })).ok, false)
  assert.equal(starts, 0)
  assert.equal((await start(caller, { sessionId: 'session' })).ok, true)
  const frame = { kind: 'frame', frame: { dataUrl: 'data:image/jpeg;base64,AA==', width: 1, height: 1, url: 'https://example.com', title: null, capturedAt: 1 } }
  emit(frame)
  assert.deepEqual(sent, [[IpcChannel.Chat_BrowserPreviewEvent, frame]])
  assert.equal((await handlers.get(IpcChannel.Chat_StopBrowserPreviewStream)(caller)).ok, true)
  assert.equal(stops, 1)
  assert.equal(sender.listenerCount('destroyed'), 0)
  assert.equal((await start(caller, { sessionId: 'session' })).ok, true)
  destroyed = true
  sender.emit('destroyed')
  await service.close()
  assert.equal(stops, 2)
  emit(frame)
  assert.equal(sent.length, 1)
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'hooks') {
  const { createVelarHooksIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/VelarHooksIpc.ts'))
  const { VelarHookCommandGateway } = await import(resolve(root, 'src/main/platform/adapters/hooks/VelarHookCommandGateway.ts'))
  const { VelarHookRuntime } = await import(resolve(root, 'src/main/platform/adapters/hooks/VelarHookRuntime.ts'))
  const { AppError } = await import('@velaros-ai/core/error')
  const runtime = new VelarHookRuntime()
  let authenticated = false, executed = 0, submitted = 0
  const assertAuthenticated = () => { if (!authenticated) throw new AppError('AUTH', 'logged out') }
  const gateway = new VelarHookCommandGateway({ runtime, policy: { engineIds: [], spaces: [] },
    sessionAccess: { createLease: () => ({ assertCurrent: assertAuthenticated }) },
    adapters: {
      resolveSessionId: async (sessionId) => ({ sessionId, found: true }),
      listPeers: async () => { executed++; return {} },
      getStatus: async () => { executed++; return {} },
    },
  })
  const adapter = createVelarHooksIpc(runtime, gateway, { submitResult: () => { submitted++ } }, { assertAuthenticated })
  const release = adapter.register()
  assert.equal(adapter.register(), release)
  assert.equal(handlers.size, 3)
  const invoke = (channel, value) => handlers.get(channel)(trusted, value)
  assert.equal((await invoke(IpcChannel.VelarHooks_InvokeCommand, { kind: 'list_peers', sessionId: 'member' })).ok, true)
  assert.equal((await invoke(IpcChannel.VelarHooks_InvokeCommand, { kind: 'get_status', sessionId: 'member' })).ok, false)
  assert.equal((await invoke(IpcChannel.VelarHooks_InvokeCommand, null)).ok, false)
  assert.equal((await invoke(IpcChannel.VelarHooks_ListEvents)).ok, false)
  assert.equal((await invoke(IpcChannel.Onboarding_GuideResult, { bubbleId: 'bubble', kind: 'next' })).ok, false)
  assert.equal(executed, 1)
  assert.equal(submitted, 0)
  authenticated = true
  assert.equal((await invoke(IpcChannel.VelarHooks_ListEvents)).ok, true)
  assert.equal((await invoke(IpcChannel.Onboarding_GuideResult, { bubbleId: 'bubble', kind: 'next' })).ok, true)
  assert.equal(submitted, 1)
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'assistance') {
  const { createAssistanceIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/AssistanceIpc.ts'))
  let calls = 0
  const adapter = createAssistanceIpc({
    translateThinking: async () => { calls++; return { text: 'translated' } },
    generateSuggestions: async () => { calls++; return { suggestions: [], memoryCount: 0 } },
  })
  const release = adapter.register()
  assert.equal(adapter.register(), release)
  assert.equal(handlers.size, 2)
  const translate = handlers.get(IpcChannel.Chat_TranslateThinking)
  assert.deepEqual(await translate(trusted, { sessionId: 'session', messageId: 'message', blockIndex: 0, locale: 'en-US', text: 'thinking' }), { ok: true, data: { text: 'translated' } })
  const suggestions = handlers.get(IpcChannel.Chat_GenerateSuggestions)
  assert.equal((await suggestions(trusted, { sessionId: 'session', locale: 'en-US', phase: 'new-session' })).ok, true)
  assert.equal(calls, 2)
  assert.equal((await translate(trusted, { sessionId: 'session', messageId: 'message', blockIndex: 0, locale: 'en-US', text: 3 })).ok, false)
  assert.equal((await translate(trusted, { sessionId: 'session', messageId: 'message', blockIndex: 0, locale: 'en-US', text: 'thinking', thinkingDepth: 'unknown' })).ok, false)
  assert.equal((await translate(event('https://untrusted.example'), { sessionId: 'session', messageId: 'message', blockIndex: 0, locale: 'en-US', text: 'thinking' })).ok, false)
  assert.equal(calls, 2)
  release()
  assert.equal(handlers.size, 0)
  adapter.register()()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'history') {
  const { createHistoryIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/HistoryIpc.ts'))
  const calls = []
  const invoke = (channel, request) => handlers.get(channel)(trusted, request)
  const record = (name, value) => (...args) => { calls.push([name, ...args]); return Promise.resolve(value) }
  const adapter = createHistoryIpc({
    service: {
      saveSession: record('save'), deleteSession: record('delete'), savePayloads: record('save-payloads'), saveFolders: record('save-folders'),
      loadSessions: record('load-all', []), loadStartupSession: record('startup', {activeEntry:null, sessionCount:0}),
      saveSessionSync: (...args) => { calls.push(['save-sync', ...args]) },
      savePayloadsSync: (...args) => { calls.push(['payloads-sync', ...args]) },
      saveFoldersSync: (...args) => { calls.push(['folders-sync', ...args]) },
    },
    state: {
      loadOlderMessages: record('older', {messages: [], loadedFromIndex: 0, hasMore: false}),
      loadWorkerThreadDetail: record('worker', null),
    },
    folders: {load: record('folders', null)},
    payloads: {loadSessionPayloads: record('payloads', {messages: {}, toolResults: {}, widgetArtifacts: {}})},
    search: {searchSessions: record('search', {query: 'needle', groups: []})},
  })
  const release = adapter.register()
  assert.equal(handlers.size, 11)
  assert.equal(adapter.register(), release)
  assert.deepEqual(await invoke(IpcChannel.Chat_SearchSessions, {query:'needle', limit: 5}), {ok: true, data: {query:'needle',groups:[]}})
  await handlers.get(IpcChannel.Chat_LoadFolderRegistry)(trusted)
  await invoke(IpcChannel.Chat_LoadOlderMessages, {sessionId:'s',beforeIndex:100,count:60,branchId:'main'})
  assert.deepEqual(await invoke(IpcChannel.Chat_LoadWorkerThreadDetail, {sessionId:'s',threadId:'worker'}), {ok: true, data: {workerThread:null}})
  await invoke(IpcChannel.Chat_LoadSessionWorkspacePayloads, {sessionId:'s'})
  assert.deepEqual(calls, [
    ['search',{query:'needle',limit:5}], ['folders'], ['older','s',100,60,'main'], ['worker','s','worker'], ['payloads','s'],
  ])
  assert.equal((await invoke(IpcChannel.Chat_SearchSessions, {query:42})).ok, false)
  assert.equal((await handlers.get(IpcChannel.Chat_SearchSessions)(event('https://untrusted.example'), {query:'needle'})).ok, false)
  assert.equal(calls.length, 5)
  const save = {sessionId:'s',snapshot:{version:1,session:{},timelines:[]}}
  const folders = {version:1,activeFolderId:'',folders:[],updatedAt:1}
  for (const [channel, input] of [
    [IpcChannel.Chat_SaveSessionState, save],
    [IpcChannel.Chat_DeleteSessionState, {sessionId:'s'}],
    [IpcChannel.Chat_PersistSessionWorkspacePayloads, {sessions:[]}],
    [IpcChannel.Chat_SaveFolderRegistry, {snapshot:folders}],
  ]) assert.equal((await invoke(channel, input)).ok, true)
  await handlers.get(IpcChannel.Chat_LoadAllSessionStates)(trusted)
  await handlers.get(IpcChannel.Chat_LoadStartupSessionState)(trusted)
  for (const [channel, input] of [
    [IpcChannel.Chat_SaveSessionStateSync, save],
    [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, {sessions:[]}],
    [IpcChannel.Chat_SaveFolderRegistrySync, {snapshot:folders}],
  ]) {
    const sync = {...trusted, returnValue:'pending'}
    native.emit(channel, sync, input)
    assert.notEqual(sync.returnValue, 'pending')
    assert.equal(native.listenerCount(channel), 1)
  }
  assert.deepEqual(calls.slice(5), [['save',save],['delete','s'],['save-payloads',[]],['save-folders',folders],['load-all'],['startup'],['save-sync',save],['payloads-sync',[]],['folders-sync',folders]])
  release(); release()
  assert.equal(native.eventNames().length, 0)
  assert.equal(handlers.size, 0)
}

if (process.argv[2] === 'desktop-domains') {
  const { createWorkspaceIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/WorkspaceIpc.ts'))
  const { createAttachmentIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/AttachmentIpc.ts')
  )
  const calls = []
  const service = (prefix, answers = {}) =>
    new Proxy(
      {},
      {
        get:
          (_target, name) =>
          (...args) => {
            calls.push({ name: `${prefix}.${String(name)}`, args })
            return name in answers ? answers[name](...args) : { accepted: true }
          },
      }
    )
  const roots = service('roots', {
    resolveWorkspaceRootPath: (_sessionId, path) => resolve(root, path),
  })
  const adapters = [createWorkspaceIpc(roots), createAttachmentIpc(service('attachments'))]
  const release = createIpcRegistry({ adapters }).register()
  const expected = [
    'Desktop_GetSpaceOverview',
    'Project_AddRoot',
    'Project_RemoveRoot',
    'Project_SetActiveRoot',
    'System_DeleteSession',
    'System_OpenPath',
    'System_ReadLocalAttachmentFile',
    'System_RevealPath',
    'System_SetSystemWorkspaceActive',
    'System_WriteLocalAttachmentFile',
  ]
  assert.deepEqual([...handlers.keys()].sort(), expected.map((name) => IpcChannel[name]).sort())
  const invoke = async (channel, request) => {
    const result = await handlers.get(channel)(trusted, request)
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.data
  }
  await invoke(IpcChannel.Project_AddRoot, {
    sessionId: 'project-member',
    path: '/project',
    activate: true,
  })
  assert.deepEqual(
    calls.slice(-2).map((call) => [call.name, call.args]),
    [
      ['roots.addRoot', ['project-member', '/project', { activate: true }]],
      ['roots.getOverview', ['project-member']],
    ]
  )
  await invoke(IpcChannel.System_SetSystemWorkspaceActive, { sessionId: 'workspace-member' })
  assert.deepEqual(
    calls.slice(-2).map((call) => [call.name, call.args]),
    [
      ['roots.setSystemWorkspaceActive', ['workspace-member']],
      ['roots.getOverview', ['workspace-member']],
    ]
  )
  // 路径先按会话解析，再交给系统；打不开和找不到都如实失败。
  const packagePath = resolve(root, 'package.json')
  assert.deepEqual(
    await invoke(IpcChannel.System_OpenPath, { sessionId: 'project-member', path: 'package.json' }),
    { path: packagePath, opened: true }
  )
  assert.deepEqual(calls.at(-1), {
    name: 'roots.resolveWorkspaceRootPath',
    args: ['project-member', 'package.json'],
  })
  assert.deepEqual(shellCalls.at(-1), ['openPath', packagePath])
  openPathFailure = 'no application'
  const unopened = await handlers.get(IpcChannel.System_OpenPath)(trusted, {
    sessionId: 'project-member',
    path: 'package.json',
  })
  assert.equal(unopened.ok, false)
  openPathFailure = ''
  assert.deepEqual(
    await invoke(IpcChannel.System_RevealPath, { sessionId: 'project-member', path: 'package.json' }),
    { path: packagePath, revealed: true }
  )
  assert.deepEqual(shellCalls.at(-1), ['showItemInFolder', packagePath])
  const revealsBefore = shellCalls.length
  const missing = await handlers.get(IpcChannel.System_RevealPath)(trusted, {
    sessionId: 'project-member',
    path: 'missing-file.txt',
  })
  assert.equal(missing.ok, false)
  assert.equal(shellCalls.length, revealsBefore)
  const before = calls.length
  const bad = await handlers.get(IpcChannel.System_ReadLocalAttachmentFile)(trusted, {
    sessionId: 'member',
    path: 12,
  })
  assert.equal(bad.ok, false)
  assert.equal(calls.length, before)
  await invoke(IpcChannel.System_ReadLocalAttachmentFile, {
    sessionId: 'member',
    path: '/attachment',
  })
  assert.equal(calls.at(-1).name, 'attachments.read')
  release()
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'rollback') {
  const conflict = () => 'foreign owner'
  native.handle(IpcChannel.App_OpenChatWindow, conflict)
  const listener = () => {}
  let subscriptionReleased = 0
  native.on(IpcChannel.App_ReloadWindowIgnoringCache, listener)
  class Endpoint extends IpcEndpoint {
    registerHandlers() {
      this.onRelease(() => {
        subscriptionReleased++
      })
      this.handleRaw(IpcChannel.App_GetVersion, () => '1')
      this.handleSync(IpcChannel.App_ReloadWindowIgnoringCache, () => undefined)
      this.handleRaw(IpcChannel.App_OpenChatWindow, () => undefined)
    }
  }
  const endpoint = new Endpoint()
  assert.throws(() => endpoint.register(), /duplicate/)
  assert.equal(subscriptionReleased, 1)
  assert.equal(handlers.get(IpcChannel.App_OpenChatWindow), conflict)
  assert.equal(handlers.has(IpcChannel.App_GetVersion), false)
  assert.deepEqual(native.listeners(IpcChannel.App_ReloadWindowIgnoringCache), [listener])
  native.removeHandler(IpcChannel.App_OpenChatWindow)
  const release = endpoint.register()
  assert.equal(endpoint.register(), release)
  release()
  release()
  const next = endpoint.register()
  release()
  assert.equal(handlers.get(IpcChannel.App_GetVersion)(trusted), '1')
  next()
  assert.equal(handlers.size, 0)
  assert.deepEqual(native.listeners(IpcChannel.App_ReloadWindowIgnoringCache), [listener])
  const calls = []
  const failure = new Error('later adapter failed')
  const registry = createIpcRegistry({
    adapters: [
      {
        register: () => {
          calls.push('register')
          return () => calls.push('release')
        },
      },
      {
        register: () => {
          throw failure
        },
      },
    ],
  })
  assert.throws(
    () => registry.register(),
    (error) => error === failure
  )
  assert.deepEqual(calls, ['register', 'release'])
  const cleanupFailure = new Error('cleanup failed')
  const complete = createIpcRegistry({
    adapters: [
      { register: () => () => calls.push('first released') },
      {
        register: () => () => {
          throw cleanupFailure
        },
      },
    ],
  }).register()
  assert.throws(
    complete,
    (error) => error instanceof AggregateError && error.errors[0] === cleanupFailure
  )
  assert.equal(calls.at(-1), 'first released')
  complete()
} else if (['account-subscription', 'update-subscription'].includes(process.argv[2])) {
  const account = process.argv[2] === 'account-subscription'
  const module = await import(
    resolve(root, `src/main/platform/adapters/ipc/${account ? 'CloudAccountIpc' : 'DesktopUpdateIpc'}.ts`)
  )
  const createAdapter = account ? module.createCloudAccountIpc : module.createDesktopUpdateIpc
  const channel = account
    ? IpcChannel.Account_SessionInvalidated
    : IpcChannel.App_UpdateStateChanged
  const payload = account
    ? { reason: 'device-revoked' }
    : { revision: 1, phase: 'idle', channel: 'stable', currentVersion: '1.0.0' }
  const listeners = new Set()
  const sent = []
  windows = [
    {
      isDestroyed: () => false,
      webContents: {
        id: 1,
        isDestroyed: () => false,
        mainFrame: { isDestroyed: () => false, detached: false },
        send: (channel, payload) => sent.push([channel, payload]),
      },
    },
  ]
  const adapter = createAdapter({
    [account ? 'subscribeSessionInvalidated' : 'subscribe']: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  const notify = () => {
    for (const listener of listeners) listener(payload)
  }
  const first = adapter.register()
  assert.equal(adapter.register(), first)
  notify()
  assert.deepEqual(sent, [[channel, payload]])
  first()
  assert.equal(listeners.size, 0)
  assert.equal(handlers.size, 0)
  notify()
  assert.equal(sent.length, 1)
  const second = adapter.register()
  first()
  notify()
  assert.equal(sent.length, 2)
  assert.equal(listeners.size, 1)
  second()
  assert.equal(listeners.size, 0)
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'analytics-consent') {
  const { assembleProductAnalyticsConsent } = await import(
    resolve(root, 'src/main/platform/bootstrap/assembly/RendererIntegration.ts')
  )
  const listeners = new Set()
  const sent = []
  windows = [
    {
      isDestroyed: () => false,
      webContents: {
        id: 1,
        isDestroyed: () => false,
        mainFrame: { isDestroyed: () => false, detached: false },
        send: (channel, payload) => sent.push([channel, payload]),
      },
    },
  ]
  let system = {
    preserved: 'current',
    advancedRuntime: {
      preserved: 'advanced',
      productAnalyticsEnabled: true,
      productAnalyticsNoticeRequired: false,
      productAnalyticsNoticeResolved: false,
      productAnalyticsConsentDecision: 'unresolved',
      productAnalyticsConsentReceiptRecorded: false,
    },
  }
  const config = {
    get systemConfig() {
      return system
    },
    set systemConfig(value) {
      system = value
      for (const listener of [...listeners]) listener()
    },
    onSystemConfigChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const decisions = []
  let flushes = 0
  const service = assembleProductAnalyticsConsent(config, {
    recordConsent: async (decision, signal) => {
      decisions.push(decision)
      assert.equal(signal.aborted, false)
    },
    flushAnalytics: async () => {
      flushes++
    },
  })
  service.start()
  service.requireNotice()
  config.systemConfig = {
    ...system,
    advancedRuntime: {
      ...system.advancedRuntime,
      productAnalyticsNoticeResolved: true,
      productAnalyticsConsentDecision: 'allowed',
    },
  }
  await service.synchronize()
  assert.deepEqual(decisions, ['allowed'])
  assert.equal(flushes, 1)
  assert.equal(system.advancedRuntime.productAnalyticsConsentReceiptRecorded, true)
  assert.equal(system.preserved, 'current')
  assert.equal(system.advancedRuntime.preserved, 'advanced')
  assert.deepEqual(
    sent,
    Array.from({ length: 2 }, () => [IpcChannel.Config_ChangedExternally, { key: 'system' }])
  )
  await service.dispose()
  assert.equal(listeners.size, 0)
} else if (process.argv[2] === 'environment') {
  mock.module('@electron-toolkit/utils', () => ({ electronApp: {}, is: { dev: true } }))
  mock.module(resolve(root, 'src/main/platform/bootstrap/assembly/SharedResources.ts'), () => ({
    storagePathService: {},
  }))
  const { ApplicationEnvironment } = await import(
    resolve(root, 'src/main/platform/bootstrap/runtime/ApplicationEnvironment.ts')
  )
  for (const workspace of [null, '/development/desktop']) {
    const environment = new ApplicationEnvironment({
      appDisplayName: 'test',
      developmentWorkspaceRoot: workspace,
      providerScriptRegistry: {},
      sessionPermissions: {},
    })
    const release = environment.register()
    const invoke = handlers.get(IpcChannel.Development_GetWorkspaceRoot)
    assert.deepEqual(await invoke(trusted), { ok: true, data: workspace })
    assert.equal((await invoke(trusted, { unexpected: true })).ok, false)
    assert.equal((await invoke(event('https://untrusted.example.com'))).ok, false)
    release()
    assert.equal(handlers.size, 0)
  }
} else if (process.argv[2] === 'session-permissions') {
  process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173'
  const { assembleSessionPermissions, installSessionPermissions } = await import(
    resolve(root, 'src/main/platform/bootstrap/assembly/RendererIntegration.ts')
  )
  const { BrowserWebviewPartitions } = await import(
    resolve(root, 'src/mods/browser/shared/browserWebviewPartition.ts')
  )
  const captures = new Map()
  resolvePermissionSession = (partition) => {
    const handlers = {}
    captures.set(partition, handlers)
    return {
      setPermissionRequestHandler: (handler) => {
        handlers.request = handler
      },
      setPermissionCheckHandler: (handler) => {
        handlers.check = handler
      },
      setDevicePermissionHandler: (handler) => {
        handlers.device = handler
      },
    }
  }
  const service = assembleSessionPermissions()
  assert.deepEqual(installSessionPermissions(service), BrowserWebviewPartitions)
  assert.deepEqual([...captures.keys()], ['default', ...BrowserWebviewPartitions])
  const contents = (url) => ({ isDestroyed: () => false, getURL: () => url })
  for (const [partition, handlers] of captures) {
    assert.equal(typeof handlers.request, 'function')
    assert.equal(typeof handlers.check, 'function')
    assert.equal(handlers.device({}), false)
    assert.equal(
      handlers.check(contents('https://example.com'), 'media', 'https://example.com', {}),
      false
    )
    assert.equal(
      handlers.check(null, 'fullscreen', 'https://example.com', {}),
      partition !== 'default'
    )
    let granted
    handlers.request(
      contents('https://example.com'),
      'media',
      (value) => {
        granted = value
      },
      { requestingUrl: 'https://example.com' }
    )
    assert.equal(granted, false)
  }
  const renderer = captures.get('default')
  for (const origin of ['file:///desktop/index.html', 'http://localhost:5173/workspace']) {
    assert.equal(renderer.check(contents(origin), 'media', origin, {}), true)
    let granted
    renderer.request(
      contents(origin),
      'media',
      (value) => {
        granted = value
      },
      { requestingUrl: origin }
    )
    assert.equal(granted, true)
  }
  service.dispose()
  assert.equal(renderer.check(contents('file:///desktop/index.html'), 'media', '', {}), false)
  for (const handlers of captures.values()) {
    let granted
    handlers.request(
      contents('file:///desktop/index.html'),
      'media',
      (value) => {
        granted = value
      },
      {}
    )
    assert.equal(granted, false)
  }
} else if (process.argv[2] === 'resources') {
  const { createAppResourcePluginIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/AppResourcePluginIpc.ts')
  )
  const listeners = new Set()
  const calls = []
  const catalog = { plugins: [] }
  const adapter = createAppResourcePluginIpc(
    {
      listCatalog: () => catalog,
      setEnabled: (id, enabled) => {
        calls.push([id, enabled])
        return catalog
      },
    },
    {
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      install: async (id) => {
        calls.push(id)
      },
    }
  )
  const release = adapter.register()
  assert.equal(adapter.register(), release)
  assert.equal(listeners.size, 1)
  assert.deepEqual(
    (await handlers.get(IpcChannel.System_ListAppResourcePlugins)(trusted)).data,
    catalog
  )
  assert.deepEqual(
    (await handlers.get(IpcChannel.System_InstallAppResourcePlugin)(trusted, { id: 'whisper' }))
      .data,
    catalog
  )
  assert.deepEqual(
    (
      await handlers.get(IpcChannel.System_SetAppResourcePluginEnabled)(trusted, {
        id: 'whisper',
        enabled: false,
      })
    ).data,
    catalog
  )
  assert.equal(
    (await handlers.get(IpcChannel.System_InstallAppResourcePlugin)(trusted, { id: 'unknown' })).ok,
    false
  )
  assert.deepEqual(calls, ['whisper', ['whisper', false]])
  release()
  assert.equal(listeners.size, 0)
  assert.equal(handlers.size, 0)
  const next = adapter.register()
  release()
  assert.equal(listeners.size, 1)
  next()
  assert.equal(listeners.size, 0)
} else if (process.argv[2] === 'storage') {
  const { createStorageIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/StorageIpc.ts'))
  const names = []
  const adapter = createStorageIpc({
    create: async (name) => {
      names.push(name)
      return `/projects/${name}`
    },
  })
  const release = adapter.register()
  const invoke = handlers.get(IpcChannel.Project_CreateDirectory)
  for (const request of [undefined, {}, { name: 17 }, { name: null }]) {
    assert.equal((await invoke(trusted, request)).ok, false)
  }
  assert.deepEqual(names, [])
  assert.deepEqual(await invoke(trusted, { name: 'demo' }), { ok: true, data: '/projects/demo' })
  assert.deepEqual(names, ['demo'])
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'native-window') {
  const native = await import(resolve(root, 'src/main/platform/adapters/windows/native.ts'))
  const sender = {}
  let captures = 0
  let closed = false
  windows = [
    {
      id: 42,
      webContents: sender,
      isDestroyed: () => closed,
      capturePage: async () => {
        captures++
        return {
          getSize: () => ({ width: 300, height: 200 }),
          toDataURL: () => 'data:image/png;base64,test',
        }
      },
    },
  ]
  const event = { sender }
  assert.deepEqual(
    native.withResolvedDesktopSession(event, { sessionId: '  explicit  ', field: 1 }),
    { sessionId: 'explicit', field: 1 }
  )
  assert.deepEqual(native.withResolvedDesktopSession(event), { sessionId: 'window:42' })
  assert.deepEqual(
    native.normalizeDesktopBrowserScreenshotRequest(event, { width: NaN, height: 60 }),
    { sessionId: 'window:42', width: undefined, height: 60 }
  )
  const image = await native.captureSenderWindow(event)
  assert.equal(image.width, 300)
  assert.equal(image.height, 200)
  assert.equal(image.dataUrl, 'data:image/png;base64,test')
  assert.equal(typeof image.capturedAt, 'number')
  closed = true
  await assert.rejects(native.captureSenderWindow(event), (error) => error.code === 'NOT_FOUND')
  await assert.rejects(
    native.captureSenderWindow({ sender: {} }),
    (error) => error.code === 'NOT_FOUND'
  )
  assert.equal(captures, 1)
  assert.equal(await native.pickDirectory(), null)
  openDialog = async (options) => {
    assert.deepEqual(options.properties, ['openDirectory', 'createDirectory'])
    return { canceled: false, filePaths: ['/workspace'] }
  }
  assert.equal(await native.pickDirectory(), '/workspace')
} else if (process.argv[2] === 'permissions') {
  const { createDesktopPermissionIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/DesktopPermissionIpc.ts')
  )
  const calls = []
  const channels = [
    ['System_OpenMicrophoneSettings', 'openMicrophoneSettings', undefined],
    ['System_GetMicrophonePermissionStatus', 'getMicrophonePermissionStatus', 'denied'],
    ['System_RequestMicrophonePermission', 'requestMicrophonePermission', 'granted'],
    ['System_RequestNotificationPermission', 'requestNotificationPermission', 'unknown'],
    ['System_GetScreenRecordingPermissionStatus', 'getScreenRecordingPermissionStatus', 'denied'],
    ['System_RequestScreenRecordingPermission', 'requestScreenRecordingPermission', 'granted'],
    ['System_GetAccessibilityPermissionStatus', 'getAccessibilityPermissionStatus', false],
    ['System_RequestAccessibilityPermission', 'requestAccessibilityPermission', true],
  ]
  const service = Object.fromEntries(
    channels.map(([, method, result]) => [
      method,
      () => {
        calls.push(method)
        return result
      },
    ])
  )
  const adapter = createDesktopPermissionIpc(service)
  const release = adapter.register()
  assert.equal(adapter.register(), release)
  for (const [channel, , result] of channels) {
    assert.deepEqual(await handlers.get(IpcChannel[channel])(trusted), { ok: true, data: result })
  }
  assert.deepEqual(
    calls,
    channels.map(([, method]) => method)
  )
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'speech') {
  const { createSpeechIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/SpeechIpc.ts'))
  const calls = []
  const adapter = createSpeechIpc({
    transcribe: async (request) => {
      calls.push(request)
      return { text: '转录结果' }
    },
  })
  const release = adapter.register()
  const invoke = handlers.get(IpcChannel.System_TranscribeLocalSpeech)
  assert.equal((await invoke(trusted, { audioBase64: 'short', locale: 'zh-CN' })).ok, false)
  assert.equal(calls.length, 0)
  const request = { audioBase64: 'a'.repeat(80), locale: 'zh-CN' }
  assert.deepEqual((await invoke(trusted, request)).data, { text: '转录结果' })
  assert.deepEqual(calls, [request])
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'validation') {
  let writes = 0
  class Endpoint extends IpcEndpoint {
    registerHandlers() {
      this.handleResult(IpcChannel.Config_Set, () => {
        writes++
      })
      this.handleRaw(IpcChannel.App_GetVersion, () => '1')
      this.handleSync(IpcChannel.Config_Set, () => {
        writes++
        return { ok: true, value: undefined }
      })
    }
  }
  const release = new Endpoint().register()
  const result = await handlers.get(IpcChannel.Config_Set)(trusted, 'invalid', {})
  assert.equal(result.ok, false)
  assert.equal(writes, 0)
  assert.throws(() => handlers.get(IpcChannel.App_GetVersion)(event('https://untrusted.example')))
  const syncEvent = { ...trusted, returnValue: 'pending' }
  native.emit(IpcChannel.Config_Set, syncEvent, 'invalid', {})
  assert.equal(syncEvent.returnValue, undefined)
  assert.equal(writes, 0)
  release()
} else if (process.argv[2] === 'broadcast') {
  const sent = []
  const alive = { isDestroyed: () => false, detached: false }
  const window = (send) => ({
    isDestroyed: () => false,
    webContents: { id: 1, isDestroyed: () => false, mainFrame: alive, send },
  })
  windows = [
    { isDestroyed: () => true },
    window(() => {
      throw new Error('frame disappeared')
    }),
    window((channel, payload) => sent.push([channel, payload])),
  ]
  typedIpc.renderer.broadcast(IpcChannel.Chat_WorkingNotesChanged, { sessionId: 'session' })
  assert.deepEqual(sent, [[IpcChannel.Chat_WorkingNotesChanged, { sessionId: 'session' }]])
}
if (process.argv[2] === 'project-files') {
  const { createProjectFilesIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/ProjectFilesIpc.ts')
  )
  const calls = []
  const sent = []
  windows = [
    {
      isDestroyed: () => false,
      webContents: {
        id: 1,
        isDestroyed: () => false,
        mainFrame: { isDestroyed: () => false, detached: false },
        send: (channel, payload) => sent.push([channel, payload]),
      },
    },
  ]
  let rootsListener
  let settledListener
  const files = new Proxy(
    {},
    {
      get: (_target, name) => async (request) => {
        calls.push([name, request])
        return { accepted: true }
      },
    }
  )
  const git = {
    read: async (request) => {
      calls.push(['git.read', request])
      return { repository: true, entries: [], truncated: false }
    },
  }
  const roots = {
    addProjectRootsListener: (listener) => {
      rootsListener = listener
      return () => (rootsListener = undefined)
    },
    getOverview: (sessionId) => ({ sessionId }),
    getKnownActiveProjectRootPath: (sessionId) =>
      sessionId === 'project-member' ? '/project' : null,
  }
  const conversations = {
    subscribeRunSettled: (listener) => {
      settledListener = listener
      return () => (settledListener = undefined)
    },
  }
  const release = createIpcRegistry({
    adapters: [createProjectFilesIpc({ files, git, roots, conversations })],
  }).register()
  assert.deepEqual(
    [...handlers.keys()].sort(),
    [
      'Project_GetGitStatus',
      'Project_ListDirectory',
      'Project_ReadFile',
      'Project_SearchContent',
      'Project_SearchEntries',
    ]
      .map((name) => IpcChannel[name])
      .sort()
  )
  const request = { sessionId: 'project-member', projectRoot: '/project', path: 'src' }
  assert.equal((await handlers.get(IpcChannel.Project_ListDirectory)(trusted, request)).ok, true)
  assert.deepEqual(calls.at(-1), ['listDirectory', request])
  const missingPath = await handlers.get(IpcChannel.Project_ReadFile)(trusted, {
    sessionId: 'project-member',
    projectRoot: '/project',
  })
  assert.equal(missingPath.ok, false)
  assert.equal(calls.length, 1)
  const statusRequest = { sessionId: 'project-member', projectRoot: '/project' }
  assert.equal(
    (await handlers.get(IpcChannel.Project_GetGitStatus)(trusted, statusRequest)).ok,
    true
  )
  assert.deepEqual(calls.at(-1), ['git.read', statusRequest])
  // 根变更与每轮结束都广播；没有活动项目根的会话不发文件变更。
  rootsListener({ sessionIds: ['project-member'] })
  settledListener('project-member')
  settledListener('system-member')
  assert.deepEqual(
    sent.map(([channel, payload]) => [
      channel,
      payload.sessionId ?? payload.sessionIds,
      payload.rootPath,
    ]),
    [
      [IpcChannel.Project_RootsChanged, 'project-member', undefined],
      [IpcChannel.Project_FilesChanged, ['project-member'], '/project'],
    ]
  )
  release()
  assert.equal(handlers.size, 0)
  assert.equal(rootsListener, undefined)
  assert.equal(settledListener, undefined)
}
if (process.argv[2] === 'background-tasks') {
  const { createBackgroundTasksIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/BackgroundTasksIpc.ts')
  )
  const calls = []
  const sent = []
  windows = [
    {
      id: 7,
      isDestroyed: () => false,
      webContents: {
        id: 1,
        isDestroyed: () => false,
        mainFrame: { isDestroyed: () => false, detached: false },
        send: (channel, payload) => sent.push([channel, payload]),
      },
    },
  ]
  let listener
  const shells = {
    listBackgroundTasks: async (query) => {
      calls.push(['list', query])
      return [{ id: 'task', sessionId: 'session', status: 'running', recentOutput: 'x'.repeat(10) }]
    },
    terminateBackgroundTask: async (request) => {
      calls.push(['terminate', request])
      return { taskId: request.taskId, terminated: true }
    },
    terminateSessionBackgroundTasks: async (sessionId, force) => {
      calls.push(['terminate-session', sessionId, force])
      return { sessionId, requestedCount: 0, terminatedCount: 0, results: [] }
    },
    startConsoleCommand: async (request) => {
      calls.push(['start-console', request])
      return { task: { id: 'console', recentOutput: 'x'.repeat(10) }, shell: { name: 'zsh' } }
    },
    readConsoleOutput: async (request) => {
      calls.push(['read-console', request])
      return { taskId: request.taskId, text: 'out', cursor: 3 }
    },
    writeConsoleInput: async (request) => {
      calls.push(['write-console', request])
      return { taskId: request.taskId, accepted: true }
    },
    interruptConsole: async (request) => {
      calls.push(['interrupt-console', request])
      return { taskId: request.taskId, accepted: true }
    },
    addBackgroundTasksListener: (next) => {
      listener = next
      return () => (listener = undefined)
    },
  }
  const roots = { getExecutionRootPath: (sessionId) => `/roots/${sessionId}` }
  const release = createIpcRegistry({
    adapters: [createBackgroundTasksIpc({ shells, roots })],
  }).register()
  assert.deepEqual(
    [...handlers.keys()].sort(),
    [
      'System_InterruptConsole',
      'System_ListBackgroundTasks',
      'System_ReadConsoleOutput',
      'System_StartConsoleCommand',
      'System_TerminateBackgroundTask',
      'System_TerminateSessionBackgroundTasks',
      'System_WriteConsoleInput',
    ]
      .map((name) => IpcChannel[name])
      .sort()
  )
  const caller = { ...trusted, sender: windows[0].webContents }
  // 一批会话原样查；列表不带任务输出。
  const listed = await handlers.get(IpcChannel.System_ListBackgroundTasks)(caller, {
    sessionIds: ['a', 'b'],
    onlyRunning: true,
  })
  assert.deepEqual(listed, {
    ok: true,
    data: [{ id: 'task', sessionId: 'session', status: 'running' }],
  })
  assert.deepEqual(calls.at(-1), ['list', { sessionIds: ['a', 'b'], onlyRunning: true }])
  // 没给会话时按发送窗口的会话算。
  await handlers.get(IpcChannel.System_ListBackgroundTasks)(caller, { limit: 5 })
  assert.deepEqual(calls.at(-1), ['list', { limit: 5, sessionId: 'window:7' }])
  const missingTask = await handlers.get(IpcChannel.System_TerminateBackgroundTask)(caller, {
    sessionId: 's',
  })
  assert.equal(missingTask.ok, false)
  await handlers.get(IpcChannel.System_TerminateBackgroundTask)(caller, {
    sessionId: 's',
    taskId: 'task',
  })
  assert.deepEqual(calls.at(-1), ['terminate', { taskId: 'task', sessionId: 's', force: false }])
  await handlers.get(IpcChannel.System_TerminateSessionBackgroundTasks)(caller, {
    sessionId: 's',
    force: true,
  })
  assert.deepEqual(calls.at(-1), ['terminate-session', 's', true])
  // 命令台的命令在会话的执行根里起，回执同样不带输出。
  const started = await handlers.get(IpcChannel.System_StartConsoleCommand)(caller, {
    sessionId: 's',
    command: 'bun test',
  })
  assert.deepEqual(started, { ok: true, data: { task: { id: 'console' }, shell: { name: 'zsh' } } })
  assert.deepEqual(calls.at(-1), [
    'start-console',
    { sessionId: 's', command: 'bun test', cwd: '/roots/s' },
  ])
  const blankCommand = await handlers.get(IpcChannel.System_StartConsoleCommand)(caller, {
    sessionId: 's',
    command: '',
  })
  assert.equal(blankCommand.ok, false)
  await handlers.get(IpcChannel.System_ReadConsoleOutput)(caller, { taskId: 'console', cursor: 3 })
  assert.deepEqual(calls.at(-1), [
    'read-console',
    { taskId: 'console', cursor: 3, sessionId: 'window:7' },
  ])
  await handlers.get(IpcChannel.System_WriteConsoleInput)(caller, {
    sessionId: 's',
    taskId: 'console',
    text: '',
  })
  assert.deepEqual(calls.at(-1), ['write-console', { sessionId: 's', taskId: 'console', text: '' }])
  await handlers.get(IpcChannel.System_InterruptConsole)(caller, {
    sessionId: 's',
    taskId: 'console',
  })
  assert.deepEqual(calls.at(-1), ['interrupt-console', { sessionId: 's', taskId: 'console' }])
  const change = {
    kind: 'velaros.systemBackgroundTasksChanged',
    changeKind: 'exited',
    sessionId: 's',
    taskIds: ['task'],
    changedAt: 1,
  }
  listener(change)
  assert.deepEqual(sent, [[IpcChannel.System_BackgroundTasksChanged, change]])
  release()
  assert.equal(handlers.size, 0)
  assert.equal(listener, undefined)
}
if (process.argv[2] === 'memory') {
  const { createMemoryIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/MemoryIpc.ts')
  )
  const calls = []
  const memory = {
    listScopes: async () => {
      calls.push(['scopes'])
      return [{ scope: 'system', count: 1, updatedAt: '2026-09-24T00:00:00.000Z' }]
    },
    listEntries: async (scope) => {
      calls.push(['entries', scope])
      return []
    },
    removeEntry: async (scope, id) => {
      calls.push(['remove', scope, id])
      return { removed: true }
    },
  }
  const release = createIpcRegistry({ adapters: [createMemoryIpc(memory)] }).register()
  assert.deepEqual(
    [...handlers.keys()].sort(),
    ['Memory_ListEntries', 'Memory_ListScopes', 'Memory_RemoveEntry']
      .map((name) => IpcChannel[name])
      .sort()
  )
  assert.equal((await handlers.get(IpcChannel.Memory_ListScopes)(trusted)).ok, true)
  await handlers.get(IpcChannel.Memory_ListEntries)(trusted, { scope: 'system' })
  const removed = await handlers.get(IpcChannel.Memory_RemoveEntry)(trusted, {
    scope: 'system',
    id: 'reply-style',
  })
  assert.deepEqual(removed, { ok: true, data: { removed: true } })
  // 缺了作用域或 id 的请求在参数校验就被拦下，碰不到记忆库。
  const missingId = await handlers.get(IpcChannel.Memory_RemoveEntry)(trusted, { scope: 'system' })
  assert.equal(missingId.ok, false)
  const untrusted = await handlers.get(IpcChannel.Memory_ListScopes)(event('https://evil.example'))
  assert.equal(untrusted.ok, false)
  assert.deepEqual(calls, [['scopes'], ['entries', 'system'], ['remove', 'system', 'reply-style']])
  release()
  assert.equal(handlers.size, 0)
}
process.stdout.write('IPC lifecycle verified\n')
