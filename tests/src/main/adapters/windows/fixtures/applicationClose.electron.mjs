import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import BetterSqlite3 from 'better-sqlite3'
import { app } from 'electron'

import { ChatStreamBridge } from '../../../../../../src/main/adapters/ipc/ChatStreamBridge'
import { createHistoryIpc } from '../../../../../../src/main/adapters/ipc/HistoryIpc'
import { WindowManager } from '../../../../../../src/main/adapters/windows/WindowManager'
import { HistoryService } from '../../../../../../src/main/application/services/HistoryService'
import { ChatFolderRegistryStore } from '../../../../../../src/main/application/state/ChatFolderRegistryStore'
import { ChatStateStore } from '../../../../../../src/main/application/state/ChatStateStore'
import { StreamRecoveryStore } from '../../../../../../src/main/application/state/StreamRecoveryStore'
import { createApplication } from '../../../../../../src/main/bootstrap/runtime/ApplicationRuntime'
import { StreamRecoveryFileName } from '../../../../../../src/main/domain/rules/StreamingRules'
import { createDataRootLock } from '../../../../../../src/main/infrastructure/storage/DataRootLock'
import { getChunkPath, getMessagePayloadPath } from '../../../../../../src/main/utils/history'

const directory = process.argv[2]
const mode = process.env.VELAROS_CLOSE_PROBE_MODE
assert.ok(['normal', 'save-failure'].includes(mode))
process.on('uncaughtException', error => {
  process.stderr.write(`${error.stack}\n`)
  app.exit(1)
})
assert.equal(process.type, 'browser', 'The probe must run in the real Electron main process')
assert.ok(process.versions.electron)
process.env.ELECTRON_RENDERER_URL = process.argv[3]
app.setPath('userData', join(directory, 'electron'))
app.setPath('logs', join(directory, 'electron', 'logs'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
const rendererFailures = []
const rendererMessages = []
function reportRendererFailure(error) {
  rendererFailures.push(error)
  console.error('Native close probe renderer failed:', error)
}
// 不显示或聚焦测试窗口；实例、renderer、关闭与 unload 事件仍全部由真实 Electron 持有。
app.on('browser-window-created', (_event, window) => {
  window.show = () => undefined
  window.showInactive = () => undefined
  window.webContents.on('console-message', (details) => {
    rendererMessages.push(details.message)
    process.stderr.write(`renderer ${details.level}: ${details.message} (${details.sourceId}:${details.lineNumber})\n`)
  })
  window.webContents.on('preload-error', (_event, path, error) => {
    reportRendererFailure(new Error(`Preload failed: ${path}`, { cause: error }))
  })
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) reportRendererFailure(new Error(`Renderer load failed: ${code} ${description} ${url}`))
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    reportRendererFailure(new Error(`Renderer process exited: ${JSON.stringify(details)}`))
  })
})
let disposalCount = 0
let releasedLocks = 0
let acknowledged = 0
let tailVerified = false
let bridge
let mainWindow
let releaseIpc
const recoveryErrors = []
const sessions = join(directory, 'sessions')
const archive = (id) => join(sessions, id, 'archive')
const recoveryOptions = {
  sessionsRoot: () => sessions,
  pathOf: (id) => join(archive(id), StreamRecoveryFileName),
  reportError: (error) => recoveryErrors.push(error),
  batchDelayMs: 0,
}
const recovery = new StreamRecoveryStore(recoveryOptions)
const state = new ChatStateStore({
  paths: {
    getSessionArchivePath: archive,
    getSessionPath: (id) => join(sessions, id),
    getChatSessionsPath: () => sessions,
  },
  isTurnInput: (message) => message.role === 'user',
})
const folders = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
const history = new HistoryService({
  state, folders,
  recovery: {
    flush: () => recovery.flush(),
    closeSession: (id) => recovery.closeSession(id),
    acknowledge: (...args) => { acknowledged++; return recovery.acknowledge(...args) },
  },
  stopSession: async () => undefined,
  observers: [],
})
const openConnection = (path) => new BetterSqlite3(path, { timeout: 0 })
const lockOptions = { dataRoot: () => directory, version: () => 'probe', openConnection }
const lock = createDataRootLock(lockOptions)
const competingLock = createDataRootLock(lockOptions)
const windows = new WindowManager({
  isShuttingDown: () => application.isShuttingDown,
  canOpenWindows: () => application.canOpenWindows,
})
const tail = [
  { type: 'notice', kind: 'conversation-text', payload: { text: 'text after the window closed' } },
  { type: 'state', payload: { kind: 'done', message: 'done after the window closed' } },
  { type: 'end' },
]
const application = createApplication({
  prepareBeforeReady: () => undefined,
  prepareAfterReady: () => undefined,
  acquireStorage: () => {
    assert.equal(lock.acquire().acquired, true)
    app.once('will-quit', () => { lock.release(); releasedLocks++ })
    return true
  },
  commitStorage: () => undefined,
  prepareWindows: () => windows.registerAppHandlers(),
  focusMainWindow: windows.focusMainWindow,
  closeMainWindow: windows.requestMainWindowClose,
  createServices: () => ({
    warmup: async () => undefined,
    registerHandlers: () => {
      releaseIpc = createHistoryIpc({
        service: history, state, folders,
        search: { searchSessions: async () => ({ query: '', groups: [] }) },
      }).register()
    },
    disposeAsync: async () => {
      disposalCount++
      if (mainWindow) assert.equal(mainWindow.isDestroyed(), true)
      assert.equal(releasedLocks, 0)
      if (bridge) {
        bridge.handleEvent(tail[0])
        bridge.handleExecutionState(tail[1].payload)
        await bridge.flush()
      }
      await history.close()
      await recovery.close()
      if (bridge) {
        const fresh = new StreamRecoveryStore(recoveryOptions)
        try {
          const [snapshot] = await fresh.getSnapshots()
          assert.equal(snapshot.isStreaming, false)
          assert.deepEqual(snapshot.items.map((item) => item.event), tail)
          tailVerified = true
        } finally {
          await fresh.close()
        }
      }
      await windows.closeAllWindows()
      releaseIpc?.()
    },
  }),
  openMainWindow: async () => {
    mainWindow = await windows.createMainWindow()
    bridge = new ChatStreamBridge({ publish: envelope => mainWindow.webContents.send('chat:stream-event', envelope), sourceSessionId: 'probe', recovery })
    await bridge.flush()
    const deadline = Date.now() + 10_000
    for (;;) {
      const status = await mainWindow.webContents.executeJavaScript('({ready: Boolean(window.probeReady), errors: window.probeErrors || []})', true)
      if (rendererFailures.length || status.errors.length)
        throw new AggregateError([...rendererFailures, ...status.errors.map((error) => new Error(error))], 'Renderer persistence fixture failed')
      if (status.ready) break
      if (Date.now() >= deadline) throw new Error('Renderer persistence hook did not mount')
      await delay(20)
    }
    assert.equal(mainWindow.isVisible(), false)
    await mainWindow.webContents.executeJavaScript("document.getElementById('ready').click()", true)
  },
})

async function verify() {
  await mkdir(join(directory, 'electron'), { recursive: true })
  state.saveSessionSync('probe', {
    version: 2, session: { id: 'probe', activeBranchId: 'main', title: 'prior committed state' },
    timeline: { key: 'branch:main', messages: [{ id: 'prior-message', role: 'assistant', timestamp: 0, blocks: [{ type: 'text', text: 'prior committed text' }] }], messagePaging: null },
    workerThreads: [], payloads: {},
  })
  const manifestPath = join(archive('probe'), 'manifest.json')
  const priorRoot = readFileSync(manifestPath, 'utf8')
  const payloadDirectory = join(archive('probe'), 'payloads')
  if (mode === 'save-failure') writeFileSync(payloadDirectory, 'object publication blocked')
  assert.equal(await application.start(), 'ready')
  assert.ok(mainWindow.webContents.getProcessId() > 0)
  const imageData = await mainWindow.webContents.executeJavaScript('window.probeImageData', true)

  app.once('will-quit', () => {
    assert.equal(mainWindow.isDestroyed(), true)
    assert.equal(disposalCount, 1)
    assert.equal(tailVerified, true)
    assert.equal(releasedLocks, 1)
    assert.equal(acknowledged, mode === 'save-failure' ? 0 : 1)
    assert.equal(competingLock.acquire().acquired, true)
    competingLock.release()
    const savedRoot = readFileSync(manifestPath, 'utf8')
    const errorLogged = rendererMessages.some(message => message.includes('窗口关闭前保存失败'))
    assert.equal(errorLogged, mode === 'save-failure')
    assert.equal(rendererMessages.some(message => message.includes('UNEXPECTED_PROBE_TOAST')), false)
    if (mode === 'save-failure') {
      assert.equal(savedRoot, priorRoot)
      assert.equal(readFileSync(payloadDirectory, 'utf8'), 'object publication blocked')
    } else {
      const saved = JSON.parse(savedRoot)
      assert.equal(saved.sessionId, 'probe')
      assert.equal(saved.version, 2)
      const chunk = JSON.parse(readFileSync(getChunkPath(archive('probe'), saved.timeline.key, saved.timeline.chunks[0].hash), 'utf8'))
      assert.equal(Object.hasOwn(chunk.messages[0], 'serialized'), false)
      const blob = JSON.parse(readFileSync(getMessagePayloadPath(archive('probe'), chunk.messages[0].payloadRef), 'utf8'))
      assert.equal(JSON.parse(blob.payload).imageAttachments[0].data, imageData)
    }
    const savedFolders = JSON.parse(readFileSync(join(directory, 'folders.json'), 'utf8'))
    assert.deepEqual(savedFolders.folders[0].memberSessionIds, ['probe'])
    assert.deepEqual(recoveryErrors, [])
    writeFileSync(join(directory, 'result.json'), JSON.stringify({
      mode, closed: true, tailVerified, disposalCount, releasedLocks, acknowledged, errorLogged,
    }))
    process.stdout.write('APPLICATION_CLOSE_NATIVE_PASS\n')
  })

  if (process.platform === 'darwin') app.quit()
  else mainWindow.close()
  const closing = application.shutdown()
  app.quit()
  process.emit('SIGTERM')
  assert.equal(application.shutdown(), closing)
  await closing
}

void verify().catch((error) => { console.error(error); app.exit(1) })
