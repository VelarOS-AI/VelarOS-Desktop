import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

const repository = resolve(import.meta.dirname, '../../../../..')
mock.module('electron', () => ({
  app: { isPackaged: false },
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
const manager = new WindowManager({
  requestRelaunch: () => undefined,
  canOpenWindows: () => true,
  isShuttingDown: () => false,
})
const listeners = new Map()
manager.configureEmbeddedWebviews({
  webContents: { on: (name, listener) => listeners.set(name, listener) },
})
const attach = (src) => {
  const event = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    },
  }
  const webPreferences = {
    preload: '/tmp/preload.js',
    nodeIntegration: true,
    contextIsolation: false,
    sandbox: false,
  }
  const params = { src, partition: 'persist:velaros-browser' }
  listeners.get('will-attach-webview')(event, webPreferences, params)
  return { event, webPreferences, params }
}

// 占位地址放行但不加载：没加载过页面的 guest 才能由浏览器运行时恢复导航历史。
const placeholder = attach('about:blank')
assert.equal(placeholder.event.prevented, false)
assert.deepEqual(placeholder.params, { partition: 'persist:velaros-browser' })
assert.deepEqual(placeholder.webPreferences, {
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  javascript: true,
})

// 别的初始地址一律拦下，不让外部页面绕过运行时直接进 webview。
assert.equal(attach('https://example.com/').event.prevented, true)
process.stdout.write('embedded webview regressions passed\n')
