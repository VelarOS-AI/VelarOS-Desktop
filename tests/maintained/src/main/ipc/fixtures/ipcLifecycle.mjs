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
  shell: {},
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
  const { SystemIpc } = await import(resolve(root, 'src/mods/system/main/Ipc.ts'))
  const { BrowserIpc } = await import(resolve(root, 'src/mods/browser/main/Ipc.ts'))
  const { ProjectWorkspaceIpc } = await import(
    resolve(root, 'src/mods/project/main/WorkspaceIpc.ts')
  )
  const { ModIpc } = await import(resolve(root, 'src/main/kernel/Ipc.ts'))
  const { createWorkspaceIpc } = await import(resolve(root, 'src/main/platform/adapters/ipc/WorkspaceIpc.ts'))
  const { createAttachmentIpc } = await import(
    resolve(root, 'src/main/platform/adapters/ipc/AttachmentIpc.ts')
  )
  const calls = []
  let currentSession
  let subscribers = 0
  const service = (prefix) =>
    new Proxy(
      {},
      {
        get:
          (_target, name) =>
          (...args) => {
            calls.push({ name: `${prefix}.${String(name)}`, args, currentSession })
            return { accepted: true }
          },
      }
    )
  const system = service('system')
  // 属性 getter 同时支持具名订阅端口和其余领域调用的记录。
  const systemPort = {
    ...system,
    subscribeBackgroundTaskChanges: () => {
      subscribers++
      return () => {
        subscribers--
      }
    },
  }
  const roots = {
    getOverview: (sessionId) => ({ sessionId }),
    isBrowserModeActive: () => true,
    setSystemWorkspaceActive: (sessionId) => {
      calls.push({ name: 'roots.system', args: [sessionId] })
    },
    runWithSessionContext: (sessionId, callback) => {
      currentSession = sessionId
      try {
        return callback()
      } finally {
        currentSession = undefined
      }
    },
  }
  const systemFacade = new Proxy(systemPort, {
    get: (target, name) => (name in target ? target[name] : system[name]),
  })
  const adapters = [
    new SystemIpc(systemFacade, roots),
    new BrowserIpc(service('browser')),
    new ProjectWorkspaceIpc(service('project'), roots, service('discovery'), service('git')),
    new ModIpc(service('mods'), service('market'), {}),
    createWorkspaceIpc(roots, async (sessionId) => {
      calls.push({ name: 'browser.leave', args: [sessionId] })
    }),
    createAttachmentIpc(service('attachments')),
  ]
  const release = createIpcRegistry({ adapters }).register()
  assert.equal(subscribers, 1)
  const expected = [
    'Browser_AttachPage',
    'Browser_CapturePageScreenshot',
    'Browser_DetachPage',
    'Browser_DryRunRecipe',
    'Browser_EnterSite',
    'Browser_GetRecipeSkeletonPreview',
    'Browser_GetWorkspaceArtifacts',
    'Browser_LaunchExternalPage',
    'Browser_LeaveSite',
    'Browser_ManageUserScripts',
    'Browser_NavigatePage',
    'Browser_ReadWorkspaceFile',
    'Browser_SaveRecipeStepFromSelection',
    'Browser_SetViewport',
    'Desktop_GetSpaceOverview',
    'Project_AddRoot',
    'Project_CaptureCheckpoint',
    'Project_CaptureRunChanges',
    'Project_CommitGitChanges',
    'Project_CreateGitBranch',
    'Project_DeleteCheckpoint',
    'Project_DiffCheckpoint',
    'Project_GenerateGitCommitMessage',
    'Project_GetFileChangePreview',
    'Project_GetGitDiff',
    'Project_GetGitFileAtCommit',
    'Project_GetGitLineStats',
    'Project_GetGitLog',
    'Project_GetGitSummaries',
    'Project_GetGitSummary',
    'Project_GetGitSummaryAtPath',
    'Project_InitializeGitRepository',
    'Project_PerformGitFileAction',
    'Project_PerformGitRemoteAction',
    'Project_RemoveRoot',
    'Project_RescanDiscovery',
    'Project_RestoreCheckpoint',
    'Project_RestoreCheckpointPaths',
    'Project_RestoreFileChange',
    'Project_RollbackFileChange',
    'Project_SetActiveRoot',
    'Project_SwitchGitBranch',
    'System_DeleteSession',
    'System_DownloadOfficialMod',
    'System_InstallScannedModArchive',
    'System_InstallTool',
    'System_InvokeModCapability',
    'System_ListAllBackgroundTasks',
    'System_ListBackgroundTasks',
    'System_ListMods',
    'System_ListOfficialModMarket',
    'System_OpenPath',
    'System_ReadLocalAttachmentFile',
    'System_RefreshShellEnvironment',
    'System_RevealPath',
    'System_RevokeModPermission',
    'System_RollbackMod',
    'System_ScanModArchive',
    'System_SetModEnabled',
    'System_SetSystemWorkspaceActive',
    'System_TerminateBackgroundTask',
    'System_TerminateSessionBackgroundTasks',
    'System_UninstallMod',
    'System_WriteLocalAttachmentFile',
  ]
  assert.deepEqual([...handlers.keys()].sort(), expected.map((name) => IpcChannel[name]).sort())
  const invoke = async (channel, request) => {
    const result = await handlers.get(channel)(trusted, request)
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.data
  }
  await invoke(IpcChannel.Project_CaptureCheckpoint, {
    sessionId: 'project-member',
    checkpointId: 'checkpoint',
  })
  assert.equal(calls.at(-1).name, 'project.captureProjectCheckpoint')
  assert.equal(calls.at(-1).currentSession, 'project-member')
  assert.equal(calls.at(-1).args[0].checkpointId, 'checkpoint')
  await invoke(IpcChannel.Project_GetGitSummaryAtPath, {
    sessionId: 'git-member',
    rootPath: '/project',
  })
  assert.deepEqual(calls.at(-1).args, ['git-member', '/project'])
  await invoke(IpcChannel.Browser_ManageUserScripts, {
    sessionId: 'browser-member',
    request: { action: 'list' },
  })
  assert.equal(calls.at(-1).name, 'browser.manageUserScripts')
  assert.equal(calls.at(-1).args[0], 'browser-member')
  await invoke(IpcChannel.System_OpenPath, { sessionId: 'system-member', path: '/project/file' })
  assert.equal(calls.at(-1).currentSession, 'system-member')
  assert.deepEqual(calls.at(-1).args, ['/project/file'])
  await invoke(IpcChannel.System_ListBackgroundTasks, { sessionIds: ['one', 'two'] })
  assert.deepEqual(calls.at(-1).args, [{ sessionIds: ['one', 'two'] }])
  await invoke(IpcChannel.System_SetSystemWorkspaceActive, { sessionId: 'workspace-member' })
  assert.deepEqual(
    calls.slice(-2).map((call) => call.name),
    ['browser.leave', 'roots.system']
  )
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
  assert.equal(subscribers, 0)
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
  openDialog = async (options) => {
    assert.deepEqual(options.filters, [{ name: 'VelarOS Mod', extensions: ['velarmod'] }])
    return { canceled: false, filePaths: ['/sample.velarmod'] }
  }
  assert.equal(await native.pickVelarModArchive(), '/sample.velarmod')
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
  typedIpc.renderer.broadcast(IpcChannel.Memory_SessionCaptureChanged, { sessionId: 'session' })
  assert.deepEqual(sent, [[IpcChannel.Memory_SessionCaptureChanged, { sessionId: 'session' }]])
}
process.stdout.write('IPC lifecycle verified\n')
