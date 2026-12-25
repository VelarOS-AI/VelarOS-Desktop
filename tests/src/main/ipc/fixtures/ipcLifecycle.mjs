import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

import { TestFeatureActivation } from '../../../../fixtures/builtinFeatures.ts'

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
const root = resolve(import.meta.dirname, '../../../../..')
const { IpcEndpoint } = await import(resolve(root, 'src/main/adapters/ipc/IpcEndpoint.ts'))
const { createIpcRegistry } = await import(resolve(root, 'src/main/adapters/ipc/IpcRegistry.ts'))
const { typedIpc } = await import(resolve(root, 'src/main/adapters/ipc/IpcTransport.ts'))
const { IpcChannel } = await import(resolve(root, 'packages/ipc/src/channels.ts'))
const event = (url) => {
  const frame = { url }
  frame.top = frame
  return { senderFrame: frame }
}
const trusted = event('file:///desktop/index.html')

if (process.argv[2] === 'browser-window') {
  const { createBrowserIpc } = await import(resolve(root, 'src/main/adapters/ipc/BrowserIpc.ts'))
  const shown = []
  const state = { site: null, url: '', title: '', loading: false, visible: true, canGoBack: false, canGoForward: false, error: null, viewport: null, zoomFactor: 1 }
  const controls = []
  const browser = {
    enterSite: async (...args) => { shown.push(args) },
    toggleSessionWindow: async (sessionId) => { controls.push(['toggle', sessionId]); return { ...state, visible: false } },
    showPanelWindow: async (...args) => { controls.push(['panel', ...args]) },
    getSessionState: () => state,
    openHome: async (sessionId) => { controls.push(['home', sessionId]); return state },
    setViewport: async (...args) => { controls.push(['viewport', ...args]); return {} },
    setPageZoom: async (...args) => { controls.push(['zoom', ...args]); return {} },
    captureScreenshot: async (...args) => { controls.push(['screenshot', ...args]); return {} },
    manageUserScripts: async (...args) => { controls.push(['scripts', ...args]); return {} },
    listArtifacts: async (...args) => { controls.push(['artifacts', ...args]); return {} },
    readWorkspaceFile: async (...args) => { controls.push(['read', ...args]); return {} },
    onSiteChanged: () => () => {},
    onPageCaptureFreeze: () => () => {},
  }
  let activate
  const release = createBrowserIpc({
    subscribe(listener) {
      activate = listener
      listener(null)
      return () => { activate = undefined }
    },
  }).register()
  assert.equal(handlers.size, 0)
  activate(browser)
  const enter = handlers.get(IpcChannel.Browser_EnterSite)
  const link = { sessionId: 's1', url: 'https://example.com', present: true }
  assert.equal((await enter(trusted, { ...link, sessionId: '' })).ok, false)
  assert.equal((await enter(trusted, { ...link, present: 'true' })).ok, false)
  assert.equal((await enter(event('https://evil.example'), link)).ok, false)
  assert.deepEqual(shown, [])
  assert.deepEqual(await enter(trusted, link), { ok: true, data: state })
  assert.deepEqual(shown, [['s1', link.url, true]])
  const toggle = handlers.get(IpcChannel.Browser_ToggleSessionWindow)
  assert.equal((await toggle(trusted, { sessionId: '' })).ok, false)
  assert.equal((await toggle(event('https://evil.example'), { sessionId: 's1' })).ok, false)
  assert.deepEqual(await toggle(trusted, { sessionId: 's1' }), { ok: true, data: { ...state, visible: false } })
  assert.deepEqual(controls.shift(), ['toggle', 's1'])
  assert.deepEqual(await handlers.get(IpcChannel.Browser_GetSessionState)(trusted, { sessionId: 's1' }), { ok: true, data: state })
  for (const [channel, request] of [
    [IpcChannel.Browser_OpenHome, { sessionId: 's1' }],
    [IpcChannel.Browser_SetViewport, { sessionId: 's1', width: 1440, height: 900, mobile: false }],
    [IpcChannel.Browser_SetPageZoom, { sessionId: 's1', action: 'set', zoomFactor: 1.25 }],
    [IpcChannel.Browser_CapturePageScreenshot, { sessionId: 's1', fullPage: false }],
    [IpcChannel.Browser_ManageUserScripts, { sessionId: 's1', request: { action: 'list' } }],
    [IpcChannel.Browser_GetWorkspaceArtifacts, { sessionId: 's1', limit: 10 }],
    [IpcChannel.Browser_ReadWorkspaceFile, { sessionId: 's1', path: 'notes.txt' }],
  ]) {
    assert.equal((await handlers.get(channel)(event('https://evil.example'), request)).ok, false)
    assert.equal((await handlers.get(channel)(trusted, request)).ok, true)
  }
  assert.deepEqual(controls.map(([kind]) => kind), ['home', 'viewport', 'zoom', 'screenshot', 'scripts', 'artifacts', 'read'])
  assert.deepEqual(controls[1], ['viewport', 's1', { width: 1440, height: 900, mobile: false }])
  assert.equal((await handlers.get(IpcChannel.Browser_SetViewport)(trusted, { sessionId: 's1', width: -1, height: 900 })).ok, false)
  assert.equal((await handlers.get(IpcChannel.Browser_ManageUserScripts)(trusted, { sessionId: 's1', request: { action: 'list', actor: 'agent' } })).ok, false)
  const panel = handlers.get(IpcChannel.Browser_ShowPanelWindow)
  assert.equal((await panel(trusted, { sessionId: 's1', panel: 'unknown' })).ok, false)
  assert.equal((await panel(event('https://evil.example'), { sessionId: 's1', panel: 'artifacts' })).ok, false)
  for (const name of ['artifacts', 'scripts']) assert.equal((await panel(trusted, { sessionId: 's1', panel: name })).ok, true)
  assert.deepEqual(controls.slice(-2), [['panel', 's1', 'artifacts'], ['panel', 's1', 'scripts']])
  const channels = [...handlers.keys()]
  activate(null)
  assert.equal(handlers.size, 0)
  activate(browser)
  assert.deepEqual([...handlers.keys()], channels)
  assert.deepEqual(await handlers.get(IpcChannel.Browser_EnterSite)(trusted, { sessionId: 's2', url: link.url }), { ok: true, data: state })
  release()
  assert.equal(activate, undefined)
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'hooks') {
  const { createVelarHooksIpc } = await import(resolve(root, 'src/main/adapters/ipc/VelarHooksIpc.ts'))
  const { VelarHookCommandGateway } = await import(resolve(root, 'src/main/adapters/hooks/VelarHookCommandGateway.ts'))
  const { VelarHookRuntime } = await import(resolve(root, 'src/main/adapters/hooks/VelarHookRuntime.ts'))
  const { VelarHookGuideRelay } = await import(resolve(root, 'src/main/adapters/hooks/VelarHookGuideRelay.ts'))
  const { AppError } = await import('@velaros-ai/velaros/core/error')
  const runtime = new VelarHookRuntime()
  let authenticated = false; let executed = 0
  const assertAuthenticated = () => { if (!authenticated) throw new AppError('AUTH', 'logged out') }
  const gateway = new VelarHookCommandGateway({ runtime,
    sessionAccess: { createLease: () => ({ assertCurrent: assertAuthenticated }) },
    adapters: {
      resolveSessionId: async (sessionId) => ({ sessionId, found: true }),
      listPeers: async () => { executed++; return {} },
      getStatus: async () => { executed++; return {} },
    },
  })
  // 命令网关不经渲染层 IPC（hook 服务直接调它）：未登录时只放行不读会话内容的命令。
  await gateway.execute({ kind: 'list_peers', sessionId: 'member' })
  await assert.rejects(() => gateway.execute({ kind: 'get_status', sessionId: 'member' }))
  await assert.rejects(() => gateway.execute(null))
  assert.equal(executed, 1)
  const relay = new VelarHookGuideRelay()
  const adapter = createVelarHooksIpc(relay, { assertAuthenticated })
  const release = adapter.register()
  try {
    assert.equal(adapter.register(), release)
    assert.equal(handlers.size, 1)
    const invoke = (value) => handlers.get(IpcChannel.Onboarding_GuideResult)(trusted, value)
    const answer = { bubbleId: 'bubble', kind: 'next' }
    relay.register(answer.bubbleId)
    const waiting = relay.waitForResult(answer.bubbleId, 30_000)
    assert.equal((await invoke(answer)).ok, false)
    authenticated = true
    assert.deepEqual(await invoke(answer), { ok: true, data: true })
    assert.deepEqual(await waiting, answer)
    assert.deepEqual(await invoke(answer), { ok: true, data: false })

    relay.register('replacement')
    assert.deepEqual(await invoke(answer), { ok: true, data: false })
    assert.equal(relay.currentBubbleId, 'replacement')
    const replacement = { bubbleId: 'replacement', kind: 'dismiss' }
    assert.deepEqual(await invoke(replacement), { ok: true, data: true })
    assert.deepEqual(await relay.waitForResult('replacement', 30_000), replacement)
  } finally {
    release()
    relay.dispose()
  }
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'assistance') {
  const { createAssistanceIpc } = await import(resolve(root, 'src/main/adapters/ipc/AssistanceIpc.ts'))
  let calls = 0
  const adapter = createAssistanceIpc({
    generateSuggestions: async () => { calls++; return { suggestions: [], memoryCount: 0 } },
  })
  const release = adapter.register()
  assert.equal(adapter.register(), release)
  assert.equal(handlers.size, 1)
  const suggestions = handlers.get(IpcChannel.Chat_GenerateSuggestions)
  const request = { sessionId: 'session', personId: null, locale: 'en-US', phase: 'new-session' }
  assert.deepEqual(await suggestions(trusted, request), { ok: true, data: { suggestions: [], memoryCount: 0 } })
  assert.equal((await suggestions(trusted, { ...request, personId: 3 })).ok, false)
  assert.equal((await suggestions(event('https://untrusted.example'), request)).ok, false)
  assert.equal(calls, 1)
  release()
  assert.equal(handlers.size, 0)
  adapter.register()()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'history') {
  const { createHistoryIpc } = await import(resolve(root, 'src/main/adapters/ipc/HistoryIpc.ts'))
  const calls = []
  let syncSaveFailure
  const forked = {sessionId:'fork', data:'{}', payloads:{}}
  const invoke = (channel, request) => handlers.get(channel)(trusted, request)
  const record = (name, value) => (...args) => { calls.push([name, ...args]); return Promise.resolve(value) }
  const adapter = createHistoryIpc({
    service: {
      saveSession: record('save'), deleteSession: record('delete'), saveFolders: record('save-folders'),
      forkSession: record('fork', forked),
      loadSessions: record('load-all', []), loadStartupSession: record('startup', {activeEntry:null, sessionCount:0}),
      saveSessionSync: (...args) => { calls.push(['save-sync', ...args]); if (syncSaveFailure) throw syncSaveFailure },
      saveFoldersSync: (...args) => { calls.push(['folders-sync', ...args]) },
    },
    state: {
      loadOlderMessages: record('older', {messages: [], loadedFromIndex: 0, hasMore: false, payloads: {}}),
      loadWorkerThreadDetail: record('worker', {workerThread:null,payloads:{}}),
    },
    folders: {load: record('folders', null)},
    search: {searchSessions: record('search', {query: 'needle', groups: []})},
    patches: {read: record('patch', ['line'])},
    paths: {getSessionArchivePath: (id) => `/sessions/${id}`},
  })
  const release = adapter.register()
  assert.equal(handlers.size, 12)
  assert.equal(adapter.register(), release)
  assert.deepEqual(await invoke(IpcChannel.Chat_SearchSessions, {query:'needle', limit: 5}), {ok: true, data: {query:'needle',groups:[]}})
  await handlers.get(IpcChannel.Chat_LoadFolderRegistry)(trusted)
  await invoke(IpcChannel.Chat_LoadOlderMessages, {sessionId:'s',beforeIndex:100,count:60,branchId:'main'})
  assert.deepEqual(await invoke(IpcChannel.Chat_LoadWorkerThreadDetail, {sessionId:'s',threadId:'worker'}), {ok: true, data: {workerThread:null,payloads:{}}})
  assert.deepEqual(calls, [
    ['search',{query:'needle',limit:5}], ['folders'], ['older','s',100,60,'main'], ['worker','s','worker'],
  ])
  assert.equal((await invoke(IpcChannel.Chat_SearchSessions, {query:42})).ok, false)
  assert.equal((await handlers.get(IpcChannel.Chat_SearchSessions)(event('https://untrusted.example'), {query:'needle'})).ok, false)
  assert.equal(calls.length, 4)
  const save = {sessionId:'s',snapshot:{version:2,session:{},timeline:{key:'branch:main',messages:[],messagePaging:null},workerThreads:[],payloads:{}}}
  const { serializeFolderRegistry } = await import(resolve(root, 'src/renderer/src/hooks/chat/state/session/chatSessionDiskIO.ts'))
  const { createSession } = await import(resolve(root, 'src/renderer/src/hooks/chat/state/session/chatSessionFactories.ts'))
  const folders = serializeFolderRegistry({sessions:[createSession({id:'s'})],activeSessionId:'s',folders:[]})
  const previousFolders = {...folders, version:2}
  assert.equal((await invoke(IpcChannel.Chat_SaveFolderRegistry, {snapshot:previousFolders})).ok, false)
  const rejectedFolders = {...trusted, returnValue:'pending'}
  native.emit(IpcChannel.Chat_SaveFolderRegistrySync, rejectedFolders, {snapshot:previousFolders})
  assert.equal(rejectedFolders.returnValue.ok, false)
  assert.equal(calls.length, 4)
  for (const [channel, input] of [
    [IpcChannel.Chat_SaveSessionState, save],
    [IpcChannel.Chat_DeleteSessionState, {sessionId:'s'}],
    [IpcChannel.Chat_SaveFolderRegistry, {snapshot:folders}],
  ]) assert.equal((await invoke(channel, input)).ok, true)
  await handlers.get(IpcChannel.Chat_LoadAllSessionStates)(trusted)
  await handlers.get(IpcChannel.Chat_LoadStartupSessionState)(trusted)
  for (const [channel, input] of [
    [IpcChannel.Chat_SaveSessionStateSync, save],
    [IpcChannel.Chat_SaveFolderRegistrySync, {snapshot:folders}],
  ]) {
    const sync = {...trusted, returnValue:'pending'}
    native.emit(channel, sync, input)
    assert.notEqual(sync.returnValue, 'pending')
    assert.equal(sync.returnValue.ok, true)
    assert.equal(native.listenerCount(channel), 1)
  }
  assert.deepEqual(calls.slice(4), [['save',save],['delete','s'],['save-folders',folders],['load-all'],['startup'],['save-sync',save],['folders-sync',folders]])
  syncSaveFailure = new Error('fixture sync save failed')
  const rejectedSave = { ...trusted, returnValue: 'pending' }
  native.emit(IpcChannel.Chat_SaveSessionStateSync, rejectedSave, save)
  assert.equal(rejectedSave.returnValue.ok, false)
  assert.match(rejectedSave.returnValue.error.message, /fixture sync save failed/u)
  syncSaveFailure = undefined
  const retriedSave = { ...trusted, returnValue: 'pending' }
  native.emit(IpcChannel.Chat_SaveSessionStateSync, retriedSave, save)
  assert.equal(retriedSave.returnValue.ok, true)
  assert.deepEqual(await invoke(IpcChannel.Chat_GetSessionStoragePath, {sessionId:'s'}), {ok:true,data:{path:'/sessions/s'}})
  assert.deepEqual(await invoke(IpcChannel.Chat_ForkSession, {sessionId:'s',messageId:'m'}), {ok:true,data:forked})
  assert.deepEqual(await invoke(IpcChannel.Chat_LoadRunChangesPatch, {ref:'r',root:'/project',path:'main.c'}), {ok:true,data:{patches:['line']}})
  release(); release()
  assert.equal(native.eventNames().length, 0)
  assert.equal(handlers.size, 0)
}

if (process.argv[2] === 'desktop-domains') {
  const { createWorkspaceIpc } = await import(resolve(root, 'src/main/adapters/ipc/WorkspaceIpc.ts'))
  const { createAttachmentIpc } = await import(
    resolve(root, 'src/main/adapters/ipc/AttachmentIpc.ts')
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
    'Project_ListRecent',
    'Project_AddRoot',
    'Project_SetActiveRoot',
    'System_DeleteSession',
    'System_OpenPath',
    'System_ReadLocalAttachmentFile',
    'System_RevealPath',
    'Project_RemoveRoot',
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
  await invoke(IpcChannel.Project_RemoveRoot, { sessionId: 'workspace-member', path: '/project' })
  assert.deepEqual(
    calls.slice(-2).map((call) => [call.name, call.args]),
    [
      ['roots.removeRoot', ['workspace-member', '/project']],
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
  native.handle(IpcChannel.App_FocusCommandConsoleWindow, conflict)
  const listener = () => {}
  let subscriptionReleased = 0
  native.on(IpcChannel.App_ReloadWindowIgnoringCache, listener)
  class Endpoint extends IpcEndpoint {
    registerHandlers() {
      this.onRelease(() => {
        subscriptionReleased++
      })
      this.handleRaw(IpcChannel.App_GetUpdateState, () => '1')
      this.handleSync(IpcChannel.App_ReloadWindowIgnoringCache, () => undefined)
      this.handleRaw(IpcChannel.App_FocusCommandConsoleWindow, () => undefined)
    }
  }
  const endpoint = new Endpoint()
  assert.throws(() => endpoint.register(), /duplicate/)
  assert.equal(subscriptionReleased, 1)
  assert.equal(handlers.get(IpcChannel.App_FocusCommandConsoleWindow), conflict)
  assert.equal(handlers.has(IpcChannel.App_GetUpdateState), false)
  assert.deepEqual(native.listeners(IpcChannel.App_ReloadWindowIgnoringCache), [listener])
  native.removeHandler(IpcChannel.App_FocusCommandConsoleWindow)
  const release = endpoint.register()
  assert.equal(endpoint.register(), release)
  release()
  release()
  const next = endpoint.register()
  release()
  assert.equal(handlers.get(IpcChannel.App_GetUpdateState)(trusted), '1')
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
    resolve(root, `src/main/adapters/ipc/${account ? 'CloudAccountIpc' : 'DesktopUpdateIpc'}.ts`)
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
    resolve(root, 'src/main/bootstrap/assembly/RendererIntegration.ts')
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
  mock.module(resolve(root, 'src/main/bootstrap/assembly/SharedResources.ts'), () => ({
    storagePathService: {},
  }))
  const { ApplicationEnvironment } = await import(
    resolve(root, 'src/main/bootstrap/runtime/ApplicationEnvironment.ts')
  )
  const environment = new ApplicationEnvironment({
    appDisplayName: 'test',
    providerScriptRegistry: {},
    sessionPermissions: {},
  })
  const release = environment.register()
  const invoke = handlers.get(IpcChannel.App_ReloadWindowIgnoringCache)
  let reloads = 0
  let destroyed = false
  const sender = { isDestroyed: () => destroyed, reloadIgnoringCache: () => reloads++ }
  const settle = () => new Promise((done) => setImmediate(done))
  invoke({ ...trusted, sender })
  assert.equal(reloads, 0, 'the reload waits until the IPC reply has left')
  await settle()
  assert.equal(reloads, 1)
  assert.throws(() => invoke({ ...event('https://untrusted.example.com'), sender }), /IPC channel/u)
  destroyed = true
  invoke({ ...trusted, sender })
  await settle()
  assert.equal(reloads, 1, 'a window destroyed before the deferred reload is left alone')
  release()
  assert.equal(handlers.size, 0)
} else if (process.argv[2] === 'session-permissions') {
  process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173'
  const { assembleSessionPermissions, installSessionPermissions } = await import(
    resolve(root, 'src/main/bootstrap/assembly/RendererIntegration.ts')
  )
  const { BrowserPartitions } = await import(
    resolve(root, 'src/shared/browser/browserPartition.ts')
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
  assert.deepEqual(installSessionPermissions(service), BrowserPartitions)
  assert.deepEqual([...captures.keys()], ['default', ...BrowserPartitions])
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
    assert.equal(renderer.check(contents(origin), 'notifications', origin, {}), true)
    // 应用自己的界面不再录音，麦克风与摄像头一律不放行。
    assert.equal(renderer.check(contents(origin), 'media', origin, {}), false)
    let granted
    renderer.request(
      contents(origin),
      'notifications',
      (value) => {
        granted = value
      },
      { requestingUrl: origin }
    )
    assert.equal(granted, true)
  }
  service.dispose()
  assert.equal(
    renderer.check(contents('file:///desktop/index.html'), 'notifications', '', {}),
    false
  )
  for (const handlers of captures.values()) {
    let granted
    handlers.request(
      contents('file:///desktop/index.html'),
      'notifications',
      (value) => {
        granted = value
      },
      {}
    )
    assert.equal(granted, false)
  }
} else if (process.argv[2] === 'native-window') {
  const native = await import(resolve(root, 'src/main/adapters/windows/native.ts'))
  const sender = {}
  windows = [{ id: 42, webContents: sender }]
  const event = { sender }
  assert.deepEqual(
    native.withResolvedDesktopSession(event, { sessionId: '  explicit  ', field: 1 }),
    { sessionId: 'explicit', field: 1 }
  )
  assert.deepEqual(native.withResolvedDesktopSession(event), { sessionId: 'window:42' })
  assert.equal(await native.pickDirectory(), null)
  openDialog = async (options) => {
    assert.deepEqual(options.properties, ['openDirectory', 'createDirectory'])
    return { canceled: false, filePaths: ['/workspace'] }
  }
  assert.equal(await native.pickDirectory(), '/workspace')
} else if (process.argv[2] === 'permissions') {
  const { createDesktopPermissionIpc } = await import(
    resolve(root, 'src/main/adapters/ipc/DesktopPermissionIpc.ts')
  )
  const calls = []
  const channels = [
    ['System_RequestNotificationPermission', 'requestNotificationPermission', 'unknown'],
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
} else if (process.argv[2] === 'validation') {
  let writes = 0
  class Endpoint extends IpcEndpoint {
    registerHandlers() {
      this.handleResult(IpcChannel.Config_Set, () => {
        writes++
      })
      this.handleRaw(IpcChannel.App_GetUpdateState, () => '1')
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
  assert.throws(() => handlers.get(IpcChannel.App_GetUpdateState)(event('https://untrusted.example')))
  // 请求所属 frame 不可信时，WebContents 的另一个 URL 不能挽救它；三种返回协议一致拒绝。
  for (const url of [undefined, 'https://untrusted.example']) {
    const caller = { ...event(url), sender: { getURL: () => 'file:///desktop/index.html' } }
    const rejected = await handlers.get(IpcChannel.Config_Set)(caller, 'chat', {})
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error.code, 'FORBIDDEN')
    assert.throws(() => handlers.get(IpcChannel.App_GetUpdateState)(caller))
    const sync = { ...caller, returnValue: 'pending' }
    native.emit(IpcChannel.Config_Set, sync, 'chat', {})
    assert.equal(sync.returnValue, undefined)
  }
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
    resolve(root, 'src/main/adapters/ipc/ProjectFilesIpc.ts')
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
      'Project_WriteFile',
      'Project_SetFileWatch',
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
    resolve(root, 'src/main/adapters/ipc/BackgroundTasksIpc.ts')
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
  let outputListener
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
    resizeConsole: async (request) => {
      calls.push(['resize-console', request])
      return { taskId: request.taskId, accepted: true }
    },
    addBackgroundTasksListener: (next) => {
      listener = next
      return () => (listener = undefined)
    },
    addConsoleOutputListener: (next) => {
      outputListener = next
      return () => (outputListener = undefined)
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
      'System_ResizeConsole',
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
  await handlers.get(IpcChannel.System_ResizeConsole)(caller, {
    sessionId: 's',
    taskId: 'console',
    cols: 100,
    rows: 30,
  })
  assert.deepEqual(calls.at(-1), [
    'resize-console',
    { sessionId: 's', taskId: 'console', cols: 100, rows: 30 },
  ])
  const badSize = await handlers.get(IpcChannel.System_ResizeConsole)(caller, {
    sessionId: 's',
    taskId: 'console',
    cols: 0,
    rows: 30,
  })
  assert.equal(badSize.ok, false)
  // 控制台新输出攒一小会儿按任务合并成一段再推，cursor 取最后一段的。
  outputListener({ sessionId: 's', taskId: 'console', text: 'a', cursor: 1 })
  outputListener({ sessionId: 's', taskId: 'console', text: 'b', cursor: 2 })
  assert.deepEqual(sent, [])
  await new Promise((done) => setTimeout(done, 40))
  assert.deepEqual(sent, [
    [IpcChannel.System_ConsoleOutput, { sessionId: 's', taskId: 'console', text: 'ab', cursor: 2 }],
  ])
  sent.length = 0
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
  assert.equal(outputListener, undefined)
}
if (process.argv[2] === 'memory') {
  const { createMemoryIpc } = await import(
    resolve(root, 'src/main/adapters/ipc/MemoryIpc.ts')
  )
  const calls = []
  const personId = '82e3d588-2841-4a0a-873f-c54db4463936'
  const memory = {
    listEntries: async (request) => {
      calls.push(['entries', request])
      return { provider: 'local', source: 'local:source', status: 'completed', records: [] }
    },
    removeEntry: async (request) => {
      calls.push(['remove', request])
      return { provider: 'local', source: request.source, status: 'completed', references: [], removed: true }
    },
  }
  const features = new TestFeatureActivation()
  const release = createIpcRegistry({ adapters: [createMemoryIpc(memory, features)] }).register()
  assert.equal(handlers.size, 0)
  await features.set('memory', true)
  assert.deepEqual(
    [...handlers.keys()].sort(),
    ['Memory_VerifyApiKey', 'Memory_ListEntries', 'Memory_RemoveEntry']
      .map((name) => IpcChannel[name])
      .sort()
  )
  await handlers.get(IpcChannel.Memory_ListEntries)(trusted, { personId, page: 1 })
  const removed = await handlers.get(IpcChannel.Memory_RemoveEntry)(trusted, {
    personId,
    source: 'local:source',
    id: 'reply-style',
    revision: 'a'.repeat(64),
  })
  assert.equal(removed.ok, true)
  assert.equal(removed.data.removed, true)
  // 缺少人员或原提供方引用的请求在访问记忆库前被拒绝。
  const missingVersion = await handlers.get(IpcChannel.Memory_RemoveEntry)(trusted, {
    personId,
    source: 'local:source',
    id: 'reply-style',
  })
  assert.equal(missingVersion.ok, false)
  const missingId = await handlers.get(IpcChannel.Memory_RemoveEntry)(trusted, { personId })
  assert.equal(missingId.ok, false)
  const untrusted = await handlers.get(IpcChannel.Memory_ListEntries)(event('https://evil.example'), { personId })
  assert.equal(untrusted.ok, false)
  assert.deepEqual(calls, [['entries', { personId, page: 1 }], ['remove', { personId, source: 'local:source', id: 'reply-style', revision: 'a'.repeat(64) }]])
  await features.set('memory', false)
  assert.equal(handlers.size, 0)
  await features.set('memory', true)
  assert.equal(handlers.has(IpcChannel.Memory_VerifyApiKey), true)
  release()
  assert.equal(handlers.size, 0)
}
if (process.argv[2] === 'people') {
  const { createPeopleIpc } = await import(resolve(root, 'src/main/adapters/ipc/PeopleIpc.ts'))
  const template = {
    id: 'c44e379e-d1bb-47d5-9db3-3c07bd3d458a', version: 1, origin: 'server',
    name: 'Test template', description: 'Configuration used by the test.', categoryPath: [], tags: [],
    configuration: {
      instructions: 'Complete the requested task.',
      preferences: { language: 'auto', responseStyle: 'concise' }, capabilities: [],
    },
  }
  const person = { id: '82e3d588-2841-4a0a-873f-c54db4463936', name: 'Analyst', templateId: template.id, templateVersion: template.version, createdAt: 1, configuration: template.configuration }
  const calls = []
  const changes = []
  const broadcast = typedIpc.renderer.broadcast
  typedIpc.renderer.broadcast = (...args) => changes.push(args)
  const imports = []
  const features = new TestFeatureActivation()
  const release = createIpcRegistry({ adapters: [createPeopleIpc({
    list: async () => [],
    listTemplates: async () => [template],
    listImportedTemplates: async () => [],
    importTemplate: async (request) => { imports.push(request); return { ...template, origin: request.source } },
    skills: async (id) => {assert.equal(id,person.id);return ['Review']},
    clone: async (request) => { calls.push(request); return {...person, name: request.name} },
    update: async (request) => { calls.push(request); return {...person, name: request.name, revision:1} },
    remove: async (request) => { calls.push(request); if(request.expectedRevision===0)throw Error('stale version') },
    create: async (request) => { calls.push(request); return person },
  }, features)] }).register()
  try {
    assert.equal(handlers.size, 0)
    await features.set('people', true)
    const extraConfiguration = await handlers.get(IpcChannel.People_Create)(trusted, { templateId: template.id, name: 'Analyst', instructions: 'override' })
    assert.equal(extraConfiguration.ok, false)
    assert.equal((await handlers.get(IpcChannel.People_Create)(trusted, { templateId: 'external', name: 'Analyst' })).ok, false)
    assert.deepEqual(calls, [])
    const created = await handlers.get(IpcChannel.People_Create)(trusted, { templateId: template.id, name: 'Analyst' })
    assert.deepEqual(created, { ok: true, data: person })
    assert.deepEqual(calls, [{ templateId: template.id, name: 'Analyst' }])
    assert.deepEqual(changes, [[IpcChannel.People_Changed, undefined]])
    const skills=handlers.get(IpcChannel.People_Skills)
    assert.equal((await skills(trusted,'bad-id')).ok,false)
    assert.equal((await skills(event('https://evil.example'),person.id)).ok,false)
    assert.deepEqual((await skills(trusted,person.id)).data,['Review'])
    const clone=handlers.get(IpcChannel.People_Clone)
    const copy={name:'New',sourcePersonId:person.id,capabilities:['office']}
    assert.equal((await clone(event('https://evil.example'),copy)).ok,false)
    assert.equal((await clone(trusted,{...copy,templateId:template.id})).ok,false)
    assert.equal((await clone(trusted,copy)).data.name,copy.name)
    assert.deepEqual(calls.at(-1),copy)
    assert.equal(changes.length,2)
    const update=handlers.get(IpcChannel.People_Update)
    const remove=handlers.get(IpcChannel.People_Delete)
    const target={personId:person.id,expectedRevision:0}
    const edit={...target,name:'Edited',instructions:'Check sources.',capabilities:[],responseStyle:'concise'}
    assert.equal((await update(event('https://evil.example'),edit)).ok,false)
    assert.equal((await remove(event('https://evil.example'),target)).ok,false)
    assert.equal((await update(trusted,{...edit,templateId:template.id})).ok,false)
    assert.equal((await remove(trusted,{personId:person.id})).ok,false)
    assert.equal(calls.length,2)
    assert.equal((await remove(trusted,target)).ok,false)
    assert.equal(changes.length,2)
    assert.equal((await update(trusted,edit)).data.name,edit.name)
    assert.deepEqual(calls.at(-1),edit)
    const latest={...target,expectedRevision:1}
    assert.equal((await remove(trusted,latest)).ok,true)
    assert.deepEqual(calls.at(-1),latest)
    assert.deepEqual(changes.slice(2),[[IpcChannel.People_Changed,undefined],[IpcChannel.People_Changed,{removedPersonId:person.id}]])
    assert.equal((await handlers.get(IpcChannel.People_List)(event('https://evil.example'))).ok, false)
    assert.equal((await handlers.get(IpcChannel.People_ListTemplates)(event('https://evil.example'))).ok, false)
    assert.deepEqual(await handlers.get(IpcChannel.People_List)(trusted), { ok: true, data: [] })
    assert.deepEqual(await handlers.get(IpcChannel.People_ListTemplates)(trusted), { ok: true, data: [template] })
    const importTemplate = handlers.get(IpcChannel.People_ImportTemplate)
    const input = { source: 'custom', name: 'Analyst', description: 'Analysis', instructions: 'Work.' }
    assert.equal((await importTemplate(event('https://evil.example'), input)).ok, false)
    assert.equal((await importTemplate(trusted, { ...input, instructions: '' })).ok, false)
    assert.equal((await importTemplate(trusted, { source: 'local', url: 'https://example.com' })).ok, false)
    assert.deepEqual(imports, [])
    assert.deepEqual(await importTemplate(trusted, input), { ok: true, data: { ...template, origin: 'custom' } })
    assert.deepEqual(imports, [input])
    assert.deepEqual(await handlers.get(IpcChannel.People_ListImportedTemplates)(trusted), { ok: true, data: [] })
    assert.deepEqual([...handlers.keys()].sort(), [
      IpcChannel.People_List,
      IpcChannel.People_ListTemplates,
      IpcChannel.People_ListImportedTemplates,
      IpcChannel.People_ImportTemplate,
      IpcChannel.People_Create,
      IpcChannel.People_Skills,
      IpcChannel.People_Clone,
      IpcChannel.People_Update,
      IpcChannel.People_Delete,
    ].sort())
    await features.set('people', false)
    assert.equal(handlers.size, 0)
    await features.set('people', true)
    assert.deepEqual(await handlers.get(IpcChannel.People_ListTemplates)(trusted), { ok: true, data: [template] })
  } finally {
    release()
    typedIpc.renderer.broadcast = broadcast
  }
  assert.equal(handlers.size, 0)
}
if (process.argv[2] === 'scheduled-tasks') {
  const { createScheduledTasksIpc } = await import(resolve(root, 'src/main/adapters/ipc/ScheduledTasksIpc.ts'))
  const features = new TestFeatureActivation()
  const commands = []
  const task = { action: 'pause', id: 'c44e379e-d1bb-47d5-9db3-3c07bd3d458a' }
  const release = createScheduledTasksIpc({
    list: async () => ({ tasks: [], runs: [] }),
    command: async (command) => { commands.push(command) },
  }, features).register()
  await features.set('people', true)
  assert.equal(handlers.size, 0)
  await features.set('scheduled-tasks', true)
  assert.deepEqual(await handlers.get(IpcChannel.ScheduledTasks_List)(trusted), { ok: true, data: { tasks: [], runs: [] } })
  assert.equal((await handlers.get(IpcChannel.ScheduledTasks_Command)(trusted, task)).ok, true)
  await features.set('scheduled-tasks', false)
  assert.equal(handlers.size, 0)
  await features.set('scheduled-tasks', true)
  assert.equal(handlers.size, 2)
  release()
  await features.set('scheduled-tasks', true)
  assert.equal(handlers.size, 0)
  assert.deepEqual(commands, [task])
}
if (process.argv[2] === 'features') {
  const { createFeatureIpc } = await import(resolve(root, 'src/main/adapters/ipc/FeatureIpc.ts'))
  const changes = []
  const broadcast = typedIpc.renderer.broadcast
  typedIpc.renderer.broadcast = (...args) => changes.push(args)
  let installs = 0; let signal
  const reads = []
  const skill = { manifest: { name: 'example' } }
  const installed = {kind:'installed',id:'example',generation:crypto.randomUUID()}
  const removed = {kind:'removed',id:'example'}
  let notifyChange
  let complete
  const controllers = new Map()
  const registry = {
    catalog: async () => [skill],
    distributions: { subscribeProgress: () => () => {}, installProgress: () => [] },
    readInstructions: async selection => { reads.push(selection); return '# Example instructions' },
    collect: async () => [],
    subscribe: listener => {notifyChange = listener; return () => {notifyChange = undefined}},
    install: async (_request) => {
      const controller = new AbortController()
      controllers.set(_request.requestId, controller)
      const abortSignal = controller.signal
      installs++; signal = abortSignal
      return new Promise((resolveInstall, rejectInstall) => {
        complete = () => {notifyChange(installed,false);resolveInstall(skill)}
        abortSignal.addEventListener('abort', () => rejectInstall(new Error('cancelled')), { once: true })
      })
    },
    remove: async () => {notifyChange(removed,true)},
    cancel: requestId => controllers.get(requestId)?.abort(),
  }
  const release = createFeatureIpc(registry).register()
  const read = handlers.get(IpcChannel.Features_ReadInstructions)
  const selection = { id: 'example', generation: crypto.randomUUID() }
  assert.equal((await read(event('https://evil.example'), selection)).ok, false)
  assert.equal((await read(trusted, { id: 'example' })).ok, false)
  assert.equal((await read(trusted, { ...selection, generation: '../outside' })).ok, false)
  assert.equal((await read(trusted, { ...selection, path: '/tmp/outside' })).ok, false)
  assert.deepEqual(reads, [])
  assert.deepEqual(await read(trusted, selection), { ok: true, data: '# Example instructions' })
  assert.deepEqual(reads, [selection])
  const install = handlers.get(IpcChannel.Features_Install)
  const request = { path: '/tmp/example', requestId: crypto.randomUUID() }
  assert.equal((await install(event('https://evil.example'), request)).ok, false)
  assert.equal((await install(trusted, { ...request, path: '../outside' })).ok, false)
  assert.equal(installs, 0)
  const cancelled = install(trusted, request)
  await handlers.get(IpcChannel.Features_CancelInstall)(trusted, { requestId: request.requestId })
  assert.equal(signal.aborted, true)
  assert.equal((await cancelled).ok, false)
  assert.equal(changes.length, 0)
  const success = install(trusted, request)
  complete()
  assert.equal((await success).ok, true)
  assert.equal(changes.length, 1)
  assert.equal((await handlers.get(IpcChannel.Features_Remove)(trusted, { id: 'example' })).ok, true)
  assert.deepEqual(changes,[[IpcChannel.Features_Changed,installed],[IpcChannel.Features_Changed,removed],[IpcChannel.People_Changed,undefined]])
  notifyChange(removed,false) // 只选在会话中的能力同样需要通知清理。
  assert.deepEqual(changes.slice(3),[[IpcChannel.Features_Changed,removed]])
  const shutdown = install(trusted, { ...request, requestId: crypto.randomUUID() })
  release()
  assert.equal((await shutdown).ok, false)
  assert.equal(handlers.size, 0)
  typedIpc.renderer.broadcast = broadcast
}

if (process.argv[2] === 'chat-notes') {
  const { ChatIpc } = await import(resolve(root, 'src/main/adapters/ipc/ChatIpc.ts'))
  const listeners = new Set()
  const broadcasts = []
  typedIpc.renderer.broadcast = (...args) => broadcasts.push(args)
  const chat = new ChatIpc({
    subscribeWorkingNotesChanged: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }, {}, {})
  const notify = () => {
    for (const listener of listeners) listener('session')
  }
  const release = chat.register()
  notify()
  assert.deepEqual(broadcasts, [[IpcChannel.Chat_WorkingNotesChanged, { sessionId: 'session' }]])
  release()
  assert.equal(listeners.size, 0)
  notify()
  assert.equal(broadcasts.length, 1)
  const next = chat.register()
  release()
  assert.equal(listeners.size, 1)
  notify()
  assert.equal(broadcasts.length, 2)
  next()
  // 后续通道注册冲突时，先取得的领域订阅也一起回滚。
  native.handle(IpcChannel.Chat_Send, () => {})
  assert.throws(() => chat.register(), /duplicate/u)
  assert.equal(listeners.size, 0)
  native.removeHandler(IpcChannel.Chat_Send)
  assert.equal(handlers.size, 0)
}

if (process.argv[2] === 'project-file-watch') {
  const { createProjectFilesIpc } = await import(resolve(root, 'src/main/adapters/ipc/ProjectFilesIpc.ts'))
  for (const ending of ['navigation', 'crash', 'destroyed', 'disabled', 'release']) {
    const entered = Promise.withResolvers()
    const ready = Promise.withResolvers()
    const broadcasts = []
    let changed
    let closed = 0
    let destroyed = false
    const sender = Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => destroyed })
    typedIpc.renderer.broadcast = (...args) => broadcasts.push(args)
    const release = createProjectFilesIpc({
      files: {
        watchFiles: async (_request, listener) => {
          changed = listener
          entered.resolve()
          await ready.promise
          return () => { closed++ }
        },
      },
      roots: { addProjectRootsListener: () => () => {} },
      conversations: { subscribeRunSettled: () => () => {} },
    }).register()
    const request = { sessionId: 'project', projectRoot: '/project', subscriptionId: crypto.randomUUID(), enabled: true }
    const update = handlers.get(IpcChannel.Project_SetFileWatch)
    const pending = update({ ...trusted, sender }, request)
    await entered.promise
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    changed(['before.ts'])
    assert.equal(broadcasts.length, 1)
    if (ending === 'navigation') sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    else if (ending === 'crash') sender.emit('render-process-gone')
    else if (ending === 'destroyed') { destroyed = true; sender.emit('destroyed') }
    else if (ending === 'disabled') await update({ ...trusted, sender }, { ...request, enabled: false })
    else release()
    assert.equal(sender.eventNames().length, 0)
    changed(['after.ts'])
    assert.equal(broadcasts.length, 1)
    ready.resolve()
    assert.equal((await pending).ok, true)
    assert.equal(closed, 1)
    release()
    assert.equal(handlers.size, 0)
  }
}

if (process.argv[2] === 'features-duplicate') {
  const { createFeatureIpc } = await import(resolve(root, 'src/main/adapters/ipc/FeatureIpc.ts'))
  const { FeatureService } = await import(resolve(root, 'src/main/application/services/FeatureService.ts'))
  const entered = Promise.withResolvers()
  let signal
  const service = new FeatureService(
    { list: async () => [] },
    {
      prepare: async (_path, abortSignal) => {
        signal = abortSignal
        entered.resolve()
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      },
    },
    { catalog: () => [] },
    {},
    { removeDefaultFeature: async () => assert.fail('unexpected uninstall') }
  )
  const release = createFeatureIpc(service).register()
  try {
    const install = handlers.get(IpcChannel.Features_Install)
    const request = { path: resolve('scratchpad/feature-request'), requestId: crypto.randomUUID() }
    const pending = install(trusted, request)
    await Promise.race([
      entered.promise,
      pending.then((receipt) => assert.fail(`installation ended before preparation: ${JSON.stringify(receipt)}`)),
    ])
    const duplicate = await install(trusted, request)
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.error.code, 'CONFLICT')
    assert.equal(signal.aborted, false)
    release()
    assert.equal(signal.aborted, true)
    assert.equal((await pending).ok, false)
    assert.equal(handlers.size, 0)
  } finally {
    release()
    await service.dispose()
  }
}
process.stdout.write('IPC lifecycle verified\n')
