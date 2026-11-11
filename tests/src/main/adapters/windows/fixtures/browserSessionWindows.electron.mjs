import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'

import { app, BrowserWindow, WebContentsView } from 'electron'

import { BrowserSessionWindows } from '../../../../../../src/main/adapters/windows/BrowserSessionWindows'

const phase = (name) => process.stdout.write(`BROWSER_NATIVE_PHASE ${name}\n`)
phase(`entry ready=${app.isReady()}`)
app.setPath('userData', join(process.argv[2], 'electron'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.on('window-all-closed', () => {})
app.on('ready', () => phase('ready-event'))
// 入口先完成求值，再等待 Electron ready，避免顶层 await 阻塞该事件。
async function run() {
phase('ready')
const windows = []
const pages = new BrowserSessionWindows({
  isShuttingDown: () => false,
  createWindow: async ({ onCreated, onClosed, rendererRoute, showWhenReady, ...options }) => {
    phase('create-window')
    assert.match(rendererRoute, /^\/browser\?sessionId=/u)
    assert.equal(showWhenReady, false)
    const window = new BrowserWindow({ ...options, show: false, skipTaskbar: true, webPreferences: { sandbox: true } })
    windows.push(window)
    // 真实原生页面与隐藏/关闭事件照常运行，探针不打开或聚焦用户窗口。
    window.show = () => {}
    window.focus = () => {}
    window.once('closed', () => onClosed(window))
    onCreated(window)
    await window.loadURL('data:text/html,<title>Browser probe</title>')
    phase('chrome-loaded')
    return window
  },
})
try {
  phase('ensure-page')
  const contents = await pages.ensure('native-session')
  phase('page-owned')
  const view = windows[0].contentView.children.find((child) => child instanceof WebContentsView)
  assert.ok(view)
  await contents.loadURL('data:text/html,<title>Stateful page</title><input id="draft"><script>window.marker={value:42}</script>')
  phase('page-loaded')
  await contents.executeJavaScript("document.querySelector('#draft').value='unsaved form'")
  const identity = contents.id
  windows[0].close()
  phase('window-close-hidden')
  assert.equal(windows[0].isDestroyed(), false)
  assert.equal(contents.isDestroyed(), false)
  await pages.show('native-session')
  phase('page-reused')
  assert.equal((await pages.ensure('native-session')).id, identity)
  assert.equal(await contents.executeJavaScript('window.marker.value'), 42)
  assert.equal(await contents.executeJavaScript("document.querySelector('#draft').value"), 'unsaved form')
  assert.equal(view.getVisible(), true)
  pages.setCaptureFrozen('native-session', true)
  assert.equal(view.getVisible(), false)
  pages.setCaptureFrozen('native-session', false)
  phase('view-restored')
  assert.equal(view.getVisible(), true)
  assert.equal(await contents.executeJavaScript('window.marker.value'), 42)
  const destroyed = once(contents, 'destroyed')
  await pages.close('native-session')
  phase('window-destroyed')
  await destroyed
  phase('page-destroyed')
  assert.equal(pages.get('native-session'), null)
  assert.equal(windows[0].isDestroyed(), true)
  process.stdout.write('BROWSER_SESSION_NATIVE_PASS\n')
} finally {
  await pages.closeAll()
  app.quit()
}
}

void app.whenReady().then(run).catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`)
  app.exit(1)
})
