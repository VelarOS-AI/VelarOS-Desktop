import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import BetterSqlite3 from 'better-sqlite3'
import { app } from 'electron'

import { ChatStreamBridge } from '../../../../../../src/main/adapters/ipc/ChatStreamBridge'
import { createHistoryIpc } from '../../../../../../src/main/adapters/ipc/HistoryIpc'
import { WindowManager } from '../../../../../../src/main/adapters/windows/WindowManager'
import { HistoryService } from '../../../../../../src/main/application/services/HistoryService'
import { ChatFolderRegistryStore } from '../../../../../../src/main/application/state/ChatFolderRegistryStore'
import { ChatPayloadStore } from '../../../../../../src/main/application/state/ChatPayloadStore'
import { ChatStateStore } from '../../../../../../src/main/application/state/ChatStateStore'
import { StreamRecoveryStore } from '../../../../../../src/main/application/state/StreamRecoveryStore'
import { createApplication } from '../../../../../../src/main/bootstrap/runtime/ApplicationRuntime'
import { StreamRecoveryFileName } from '../../../../../../src/main/domain/rules/StreamingRules'
import { createDataRootLock } from '../../../../../../src/main/infrastructure/storage/DataRootLock'

const directory = process.argv[2]
assert.equal(process.type, 'browser', 'The probe must run in the real Electron main process')
assert.ok(process.versions.electron)
process.env.ELECTRON_RENDERER_URL = process.argv[3]
app.setPath('userData', join(directory, 'electron'))
app.setPath('logs', join(directory, 'electron', 'logs'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
const rendererFailures = []
function reportRendererFailure(error) {
  rendererFailures.push(error)
  console.error('Native close probe renderer failed:', error)
}
// 不显示或聚焦测试窗口；实例、renderer、关闭与 unload 事件仍全部由真实 Electron 持有。
app.on('browser-window-created', (_event, window) => {
  window.show = () => undefined
  window.showInactive = () => undefined
  window.webContents.on('console-message', (details) => {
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
let writeFailure = true
let payloadFailure = false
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
    getSessionArchivePath: (id) => writeFailure ? join(directory, 'blocked') : archive(id),
    getMemberSessionPath: (id) => join(sessions, id),
    getChatSessionsPath: () => sessions,
  },
  isTurnInput: (message) => message.role === 'user',
})
const folders = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
const payloads = new ChatPayloadStore({
  resolveArchivePath: (id) => payloadFailure ? join(directory, 'blocked') : archive(id),
})
const history = new HistoryService({
  state, folders, payloads,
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
        service: history, state, folders, payloads,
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
    bridge = new ChatStreamBridge({ window: mainWindow, sourceSessionId: 'probe', recovery })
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
  writeFileSync(join(directory, 'blocked'), 'not a directory')
  assert.equal(await application.start(), 'ready')
  assert.ok(mainWindow.webContents.getProcessId() > 0)
  const prevented = new Promise((resolve) => mainWindow.webContents.once('will-prevent-unload', resolve))
  // 真实普通 X-close 进入唯一 ApplicationRuntime；同一轮重入不再发起第二次关闭。
  if (process.platform === 'darwin') app.quit()
  else mainWindow.close()
  const cancelled = application.shutdown()
  app.quit()
  process.emit('SIGTERM')
  assert.equal(application.shutdown(), cancelled)
  await Promise.all([cancelled, prevented])
  assert.equal(application.isShuttingDown, false)
  assert.equal(application.canOpenWindows, true)
  assert.equal(mainWindow.isDestroyed(), false)
  assert.equal(disposalCount, 0)
  assert.equal(releasedLocks, 0)
  assert.equal(acknowledged, 0)
  assert.equal(competingLock.acquire().acquired, false)
  let reports = await mainWindow.webContents.executeJavaScript('window.probeReports', true)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].title, 'workspace.sessionSaveFailed')
  assert.equal(existsSync(join(archive('probe'), 'manifest.json')), false)
  const savedFolders = JSON.parse(await readFile(join(directory, 'folders.json'), 'utf8'))
  assert.deepEqual(savedFolders.folders[0].memberSessionIds, ['probe'])
  await history.saveFolders(savedFolders)
  writeFailure = false
  payloadFailure = true
  const payloadPrevented = new Promise((resolve) => mainWindow.webContents.once('will-prevent-unload', resolve))
  app.quit()
  const payloadCancelled = application.shutdown()
  await Promise.all([payloadCancelled, payloadPrevented])
  assert.equal(application.isShuttingDown, false)
  assert.equal(application.canOpenWindows, true)
  assert.equal(mainWindow.isDestroyed(), false)
  assert.equal(disposalCount, 0)
  assert.equal(releasedLocks, 0)
  assert.equal(acknowledged, 1)
  assert.equal(competingLock.acquire().acquired, false)
  reports = await mainWindow.webContents.executeJavaScript('window.probeReports', true)
  assert.equal(reports.length, 2)
  assert.equal(reports[1].title, 'workspace.sessionSaveFailed')
  // 当前格式的主快照确实已经提交；载荷失败不能伪装成整体关闭成功，也不回滚真实提交。
  const entry = await state.loadSession('probe')
  const imageData = await mainWindow.webContents.executeJavaScript('window.probeImageData', true)
  assert.equal(JSON.parse(entry.data).messages[0].serialized.imageAttachments[0].data, imageData)
  payloadFailure = false
  app.once('will-quit', () => {
    assert.equal(disposalCount, 1)
    assert.equal(tailVerified, true)
    assert.equal(releasedLocks, 1)
    assert.equal(acknowledged, 2)
    assert.equal(competingLock.acquire().acquired, true)
    competingLock.release()
    const saved = JSON.parse(readFileSync(join(archive('probe'), 'manifest.json'), 'utf8'))
    assert.equal(saved.sessionId, 'probe')
    assert.equal(readFileSync(join(directory, 'blocked'), 'utf8'), 'not a directory')
    assert.deepEqual(recoveryErrors, [])
    writeFileSync(join(directory, 'result.json'), JSON.stringify({
      cancelled: true, closed: mainWindow.isDestroyed(), tailVerified,
      disposalCount, releasedLocks, acknowledged, reports: reports.length,
    }))
    process.stdout.write('APPLICATION_CLOSE_NATIVE_PASS\n')
  })
  const closing = application.shutdown()
  app.quit()
  process.emit('SIGTERM')
  assert.equal(application.shutdown(), closing)
  await closing
}

void verify().catch((error) => { console.error(error); app.exit(1) })
