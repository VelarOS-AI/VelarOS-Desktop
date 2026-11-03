import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

const repository = resolve(import.meta.dirname, '../../../../..')
mock.module('electron', () => ({
  app: { isPackaged: false, getAppMetrics: () => [{ pid: 42, type: 'Tab', memory: { workingSetSize: 123 }, cpu: { percentCPUUsage: 1 } }] },
  BrowserWindow: { getAllWindows: () => [] },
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
const manager = new WindowManager({ canOpenWindows: () => true, isShuttingDown: () => false })

// 没有主窗口：没有界面可言。
assert.equal(await manager.confirmMainWindowRendered(200), false)

let destroyed = false
let answers = [false, false, true]
const probes = []
const webContents = {
  executeJavaScript: async (code) => {
    probes.push(code)
    return answers.shift() ?? false
  },
}
manager.mainWindow = { isDestroyed: () => destroyed, webContents }

// 页面加载完时根节点还是空的，界面挂上去之后才算渲染出来。
assert.equal(await manager.confirmMainWindowRendered(2_000), true)
assert.equal(probes.length, 3)
assert.match(probes[0], /#root/u)

// 渲染抛错：根节点一直是空的，等到超时也不报成功。
answers = []
assert.equal(await manager.confirmMainWindowRendered(250), false)

// 渲染进程没了、窗口关了，都不算渲染出来。
webContents.executeJavaScript = async () => {
  throw new Error('render process gone')
}
assert.equal(await manager.confirmMainWindowRendered(2_000), false)
webContents.executeJavaScript = async () => true
destroyed = true
assert.equal(await manager.confirmMainWindowRendered(2_000), false)

// 卡死与退出只记录数字诊断，不查询已卡住的页面，也不重载任务。
const diagnosticWindow = new EventEmitter()
diagnosticWindow.webContents = new EventEmitter()
const records = []
manager.windowLog = {
  info: (message, data) => records.push({ message, data }),
  error: (message, data) => records.push({ message, data }),
}
manager.installMainWindowDiagnostics(diagnosticWindow)
try {
  diagnosticWindow.emit('unresponsive')
  diagnosticWindow.emit('responsive')
  diagnosticWindow.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: -1 })
  assert.deepEqual(records.filter((r) => r.data.event).map((r) => r.data.event), [
    'unresponsive', 'responsive', 'render-process-gone',
  ])
  assert.equal(records[0].data.processes[0].memoryKB.workingSetSize, 123)
  assert.equal(records[2].data.reason, 'oom')
  assert.equal(records[2].data.exitCode, -1)
} finally {
  diagnosticWindow.emit('closed')
}

process.stdout.write('main window render probe passed\n')
