import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { app, BrowserWindow, screen } from 'electron'

import { BrowserSessionWindows } from '../../../../../../src/main/adapters/windows/BrowserSessionWindows'
import { resolveBrowserWindowPlacement } from '../../../../../../src/main/domain/rules/BrowserWindowPlacement'
import { SharedBrowserPartition } from '../../../../../../src/shared/browser/browserPartition'

app.setPath('userData', join(process.argv[2], 'electron'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.on('window-all-closed', () => {})

async function until(check, message) {
  const deadline = Date.now() + 1500
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error(message)
    await delay(10)
  }
}

async function run() {
  const windows = []
  let attached = 0
  const pages = new BrowserSessionWindows({
    isShuttingDown: () => false,
    placement: () => resolveBrowserWindowPlacement(screen.getPrimaryDisplay().workArea, null, []),
    createWindow: async ({ onCreated, onClosed, rendererRoute, showWhenReady, ...options }) => {
      const panel = new URL(rendererRoute, 'http://velaros.local').searchParams.get('panel')
      assert.equal(showWhenReady, !!panel)
      const window = new BrowserWindow({
        ...options, show: false, skipTaskbar: true,
        webPreferences: { ...options.webPreferences, sandbox: true },
      })
      windows.push(window)
      // 真实 guest、布局和输入照常运行，探针不显示或聚焦用户窗口。
      window.show = () => {}
      window.focus = () => {}
      window.once('closed', () => onClosed(window))
      onCreated(window)
      window.webContents.on('did-attach-webview', () => attached++)
      const html = panel ? `<title>${panel}</title><main>Panel</main>` : `
        <style>body{margin:0}#frame{position:absolute;left:24px;top:72px;width:720px;height:450px}
        webview{display:flex;width:1440px;height:900px;transform:scale(.5);transform-origin:top left}
        #overlay{position:fixed;left:34px;top:82px;width:80px;height:40px;z-index:10}</style>
        <div id="frame"><webview id="page" partition="${SharedBrowserPartition}" src="about:blank"></webview></div>
        <button id="overlay" onclick="window.overlayClicks=(window.overlayClicks||0)+1">Overlay</button>`
      await window.loadURL(`data:text/html,${encodeURIComponent(html)}`)
      return window
    },
  })
  try {
    // 先由模型请求页面；宿主等待 renderer 中唯一的真实 guest，不创建另一张后台页。
    const [contents, same] = await Promise.all([pages.ensure('native-session'), pages.ensure('native-session')])
    assert.equal(contents, same)
    assert.equal(contents.getType(), 'webview')
    assert.equal(windows.length, 1)
    assert.equal(attached, 1)
    const identity = contents.id
    const pageUrl = `data:text/html,${encodeURIComponent(`<title>Stateful page</title><input id="draft">
      <button style="position:fixed;left:800px;top:600px;width:100px;height:60px" onclick="window.marker++">Page action</button>
      <script>window.marker=42</script>`)}`
    await contents.loadURL(pageUrl)
    await contents.executeJavaScript("document.querySelector('#draft').value='unsaved form'")
    assert.deepEqual(await contents.executeJavaScript('({width:innerWidth,height:innerHeight})'), { width:1440, height:900 })
    const bounds = await windows[0].webContents.executeJavaScript("document.querySelector('webview').getBoundingClientRect().toJSON()")
    assert.equal(bounds.width, 720)
    assert.equal(bounds.height, 450)
    const click = (x,y) => {
      windows[0].webContents.sendInputEvent({ type:'mouseDown',x,y,button:'left',clickCount:1 })
      windows[0].webContents.sendInputEvent({ type:'mouseUp',x,y,button:'left',clickCount:1 })
    }
    click(50,100)
    await until(async () => (await windows[0].webContents.executeJavaScript('window.overlayClicks')) === 1, 'DOM overlay did not receive input')
    // 隐藏宿主没有跨 guest 的窗口焦点，输入直接使用真实 guest 的 CSS 坐标；布局与浮层由宿主核验。
    contents.sendInputEvent({ type:'mouseDown',x:820,y:620,button:'left',clickCount:1 })
    contents.sendInputEvent({ type:'mouseUp',x:820,y:620,button:'left',clickCount:1 })
    await until(async () => (await contents.executeJavaScript('window.marker')) === 43, 'Guest did not receive input while the DOM overlay is present')
    assert.equal(attached, 1)
    assert.equal(contents.getURL(), pageUrl)
    contents.setZoomFactor(1.25)
    assert.equal(contents.getZoomFactor(), 1.25)
    assert.equal((await windows[0].webContents.executeJavaScript("document.querySelector('webview').getBoundingClientRect().width")),720)
    windows[0].close()
    assert.equal(windows[0].isDestroyed(), false)
    assert.equal(contents.isDestroyed(), false)
    await pages.show('native-session')
    assert.equal((await pages.ensure('native-session')).id, identity)
    assert.equal(await contents.executeJavaScript('window.marker'), 43)
    assert.equal(await contents.executeJavaScript("document.querySelector('#draft').value"), 'unsaved form')
    await Promise.all([pages.showPanel('native-session','scripts'),pages.showPanel('native-session','scripts')])
    await pages.showPanel('native-session','artifacts')
    assert.equal(windows.length,3)
    assert.equal(attached,1)
    const destroyed = once(contents, 'destroyed')
    await pages.close('native-session')
    await destroyed
    assert.equal(pages.get('native-session'),null)
    assert.equal(windows.every(window=>window.isDestroyed()),true)
    process.stdout.write('BROWSER_SESSION_NATIVE_PASS\n')
  } finally {
    await pages.closeAll()
    app.quit()
  }
}

void app.whenReady().then(run).catch(error => {
  process.stderr.write(`${error.stack ?? error}\n`)
  app.exit(1)
})
