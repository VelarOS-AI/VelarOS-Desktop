import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

const repository = resolve(import.meta.dirname, '../../../../..')
const windows = []
mock.module('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: { getAllWindows: () => windows },
  nativeImage: {},
  dialog: {},
  screen: {},
  shell: {},
}))
mock.module('@electron-toolkit/utils', () => ({ is: { dev: false } }))
mock.module(resolve(repository, 'src/main/adapters/ipc/IpcTransport.ts'), () => ({ typedIpc: {} }))
for (const name of ['velaros-icon.png', 'velaros-icon-dev.png'])
  mock.module(resolve(repository, `src/renderer/public/${name}?asset`), () => ({ default: name }))

const { WindowManager } = await import(
  resolve(repository, 'src/main/adapters/windows/WindowManager.ts')
)
let closing = true
let created = 0
let shown = 0
let focused = 0
const window = {
  isDestroyed: () => false,
  isVisible: () => false,
  isMinimized: () => false,
  show: () => {
    shown++
  },
  focus: () => {
    focused++
  },
}
const manager = new WindowManager({ canOpenWindows: () => true, isShuttingDown: () => closing })
const showPreview = manager.showBrowserPreviewWindow
await assert.rejects(
  showPreview({ target: { sessionId: '', title: 'Preview', locale: 'en-US' } }),
  /Invalid browser picture-in-picture target/u
)
manager.createMainWindow = async () => {
  created++
  return window
}
manager.handleAppActivate()
await manager.focusMainWindow()
assert.equal(created, 0)
assert.equal(focused, 0)
await assert.rejects(
  new WindowManager({
    canOpenWindows: () => true,
    isShuttingDown: () => true,
  }).createMainWindow(),
  /shutting down/u
)

await assert.rejects(
  new WindowManager({
    canOpenWindows: () => false,
    isShuttingDown: () => false,
  }).createMainWindow(),
  /starting/u
)

closing = false
manager.handleAppActivate()
await Promise.resolve()
assert.equal(created, 1)
await manager.focusMainWindow()
assert.equal(created, 2)
assert.equal(shown, 1)
assert.equal(focused, 1)

let finish
manager.createMainWindow = () =>
  new Promise((resolveWindow) => {
    created++
    finish = resolveWindow
  })
const pending = manager.focusMainWindow()
closing = true
finish(window)
await pending
assert.equal(shown, 1)
assert.equal(focused, 1)
// close() 返回时 renderer 还可能在同步落盘；必须等所有窗口的 closed。
const closed = []
const requestedClose = []
const makeWindow = (name) =>
  Object.assign(new EventEmitter(), {
    isDestroyed: () => closed.includes(name),
    close: () => {
      assert.equal(closed.includes(name), false)
      requestedClose.push(name)
    },
    finish: () => {
      closed.push(name)
      winByName[name].emit('closed')
    },
  })
const winByName = {
  main: makeWindow('main'),
  popout: makeWindow('popout'),
  gone: makeWindow('gone'),
}
closed.push('gone')
windows.push(...Object.values(winByName))
let allClosed = false
const closeAll = manager.closeAllWindows
const completion = closeAll().then(() => {
  allClosed = true
})
await Promise.resolve()
assert.equal(allClosed, false)
assert.deepEqual(requestedClose, ['main', 'popout'])
winByName.main.finish()
await Promise.resolve()
assert.equal(allClosed, false)
winByName.popout.finish()
await completion
assert.equal(allClosed, true)
await closeAll()
process.stdout.write('window shutdown regressions passed\n')
