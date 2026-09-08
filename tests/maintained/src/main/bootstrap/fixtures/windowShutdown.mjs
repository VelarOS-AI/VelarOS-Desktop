import assert from 'node:assert/strict'
import { mock } from 'bun:test'
import { resolve } from 'node:path'

const repository = resolve(import.meta.dirname, '../../../../../..')
mock.module('electron', () => ({
  app: { isPackaged: false }, BrowserWindow: { getAllWindows: () => [] },
  nativeImage: {}, screen: {}, shell: {},
}))
mock.module('@electron-toolkit/utils', () => ({ is: { dev: false } }))
mock.module(resolve(repository, 'src/main/ipc/TypedIpc.ts'), () => ({ typedIpc: {} }))
for (const name of ['velaros-icon.png', 'velaros-icon-dev.png'])
  mock.module(resolve(repository, `src/renderer/public/${name}?asset`), () => ({ default: name }))

const { MainWindowManager } = await import(resolve(repository, 'src/main/bootstrap/WindowManager.ts'))
let closing = true
let created = 0
let shown = 0
let focused = 0
const window = { isDestroyed: () => false, isVisible: () => false, isMinimized: () => false,
  show: () => { shown++ }, focus: () => { focused++ } }
const manager = new MainWindowManager({ isShuttingDown: () => closing })
manager.createMainWindow = async () => { created++; return window }
manager.handleAppActivate()
await manager.focusMainWindow()
assert.equal(created, 0)
assert.equal(focused, 0)
await assert.rejects(new MainWindowManager({ isShuttingDown: () => true }).createMainWindow(), /shutting down/u)

closing = false
manager.handleAppActivate()
await Promise.resolve()
assert.equal(created, 1)
await manager.focusMainWindow()
assert.equal(created, 2)
assert.equal(shown, 1)
assert.equal(focused, 1)

let finish
manager.createMainWindow = () => new Promise((resolveWindow) => { created++; finish = resolveWindow })
const pending = manager.focusMainWindow()
closing = true
finish(window)
await pending
assert.equal(shown, 1)
assert.equal(focused, 1)
process.stdout.write('window shutdown regressions passed\n')
