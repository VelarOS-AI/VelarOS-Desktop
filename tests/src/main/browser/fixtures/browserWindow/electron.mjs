import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { app, BrowserWindow } from 'electron'

import { createElectronBrowserRuntime } from '@velaros-ai/capabilities/browser/electron'

import { createBrowserIpc } from '../../../../../../src/main/adapters/ipc/BrowserIpc'
import { BrowserSessionWindows } from '../../../../../../src/main/adapters/windows/BrowserSessionWindows'
import { BrowserService } from '../../../../../../src/main/application/services/BrowserService'

const [, , directory, preload, origin] = process.argv
app.setPath('userData', join(directory, 'electron'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.on('window-all-closed', () => {})

async function until(check, message) {
  const deadline = Date.now() + 10_000
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error(message)
    await delay(20)
  }
}

async function run() {
  const windows = []
  const rendererErrors = []
  const reportedUrls = []
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/verified' })
      response.end()
      return
    }
    response.writeHead(request.url === '/error' ? 429 : 200, { 'Content-Type': 'text/html; charset=utf-8' })
    if (request.url === '/error') {
      response.end('<title>验证页面</title><button id="verify" onclick="this.textContent=\'验证完成\'">继续验证</button>')
      return
    }
    response.end(`<title>${request.url}</title><input id="draft"><a id="next" href="/next">Next</a><script>window.identity=Math.random()</script>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const site = `http://127.0.0.1:${server.address().port}`
  const pages = new BrowserSessionWindows({
    isShuttingDown: () => false,
    placement: () => ({ width: 880, height: 640, minWidth: 560, minHeight: 360 }),
    createWindow: async ({ onCreated, onClosed, rendererRoute, showWhenReady, ...options }) => {
      assert.equal(showWhenReady, new URL(rendererRoute, 'http://velaros.local').searchParams.has('panel'))
      const window = new BrowserWindow({ ...options, show: false, skipTaskbar: true, paintWhenInitiallyHidden: true,
        webPreferences: { ...options.webPreferences, preload, sandbox: true, contextIsolation: true, nodeIntegration: false } })
      windows.push(window)
      window.show = () => {}
      window.focus = () => {}
      window.once('closed', () => onClosed(window))
      onCreated(window)
      window.webContents.on('console-message', ({ level, message }) => {
        if (level === 'error') rendererErrors.push(message)
      })
      await window.loadURL(`${origin}/@fs/${join(app.getAppPath(), '../../tests/src/main/browser/fixtures/browserWindow/index.html').replaceAll('\\', '/')}#${rendererRoute}`)
      return window
    },
  })
  const browser = new BrowserService({
    pages, createRuntime: callbacks => createElectronBrowserRuntime(callbacks),
    siteWorkspacePath: url => join(directory, 'sites', new URL(url).host.replace(':', '_')),
    userScriptsPath: join(directory, 'scripts'), searchEngine: () => 'bing',
  })
  const releaseIpc = createBrowserIpc({ browser }).register()
  const releaseChanges = browser.onSiteChanged(id => reportedUrls.push(browser.getSessionState(id).url))
  try {
    process.stdout.write('OPEN_WINDOW\n')
    await browser.showSessionWindow('integration')
    process.stdout.write('WINDOW_LOADED\n')
    const window = windows[0]
    const evaluate = source => window.webContents.executeJavaScript(source)
    const click = async label => {
      const selector = JSON.stringify(`button[aria-label=${JSON.stringify(label)}]`)
      await until(() => evaluate(`(() => { const button=document.querySelector(${selector}); return !!button && !button.disabled })()`), `Button is not ready: ${label}`)
      await evaluate(`document.querySelector(${selector}).click()`)
    }
    await until(() => evaluate('!!document.querySelector("webview")'), 'Browser UI did not mount')
    let contents = await pages.ensure('integration')
    await until(() => evaluate('document.body.textContent.includes("VelarOS")'), 'Home did not render')
    assert.equal(browser.getSessionState('integration').error, null)
    assert.equal(await evaluate('document.title'), '浏览器')
    const enter = async path => {
      await evaluate(`(() => { const input=document.querySelector('input[aria-label="浏览器地址"]'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(`${site}${path}`)}); input.dispatchEvent(new Event('input',{bubbles:true})); })()`)
      await evaluate(`document.querySelector('form[aria-label="浏览器地址"]').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`)
      await until(() => contents.getURL() === `${site}${path}` && !contents.isLoading(), `Did not navigate to ${path}`)
    }
    await enter('/first')
    await until(() => evaluate(`document.title === ${JSON.stringify(`${site}/first`)}`), 'Window title did not display the current URL')
    const fullscreen = () => evaluate('document.querySelector("[data-emulated-viewport]").getAttribute("data-emulated-viewport") === "false"')
    await until(fullscreen, 'First navigation abandoned the adaptive viewport')
    await click('切换到电脑版网页')
    await until(() => browser.getSessionState('integration').viewport?.width === 1440, 'Desktop viewport failed')
    await click('切换到 H5 网页')
    await until(() => browser.getSessionState('integration').viewport?.width === 390, 'Mobile viewport failed')
    await click('切换到全屏网页')
    await until(fullscreen, 'Adaptive viewport did not restore')
    window.setSize(1100, 760)
    await until(async () => {
      const width = await evaluate('Math.round(document.querySelector("[data-emulated-viewport]").getBoundingClientRect().width)')
      return browser.getSessionState('integration').viewport?.width === width
    }, 'Viewport did not follow the resized window')
    const identity = contents.id
    await contents.executeJavaScript('document.querySelector("#draft").value="unsaved"')
    const marker = await contents.executeJavaScript('window.identity')
    await browser.showSessionWindow('integration')
    assert.equal(contents.id, identity)
    assert.equal(await contents.executeJavaScript('window.identity'), marker)
    await click('后退')
    await until(() => browser.getSite('integration') === null, 'Back to home did not clear site')
    await click('前进')
    await until(() => browser.getSite('integration')?.url === `${site}/first`, 'Forward from home did not restore site')
    await contents.executeJavaScript('document.querySelector("#next").click()')
    await until(() => browser.getSite('integration')?.url === `${site}/next`, 'Link navigation did not update site')
    await click('后退')
    await until(() => contents.getURL() === `${site}/first`, 'Back did not navigate')
    await click('前进')
    await until(() => contents.getURL() === `${site}/next`, 'Forward did not navigate')
    await enter('/error')
    assert.equal(browser.getSessionState('integration').error, null)
    assert.equal(await evaluate('document.body.textContent.includes("无法访问此站点")'), false)
    await contents.executeJavaScript('document.querySelector("#verify").click()')
    assert.equal(await contents.executeJavaScript('document.querySelector("#verify").textContent'), '验证完成')
    // 页面展示后的重定向不能被后续的显示操作重新导航回原请求。
    await browser.enterSite('integration', `${site}/redirect`)
    assert.equal(browser.getSite('integration')?.url, `${site}/verified`)
    assert.equal(requests.filter(path => path === '/redirect').length, 1)
    const unavailable = createServer()
    unavailable.listen(0, '127.0.0.1')
    await once(unavailable, 'listening')
    const unavailableUrl = `http://127.0.0.1:${unavailable.address().port}`
    await new Promise(resolve => unavailable.close(resolve))
    await assert.rejects(contents.loadURL(unavailableUrl))
    await until(() => evaluate('document.body.textContent.includes("无法访问此站点")'), 'Network failure did not render')
    await click('首页')
    await until(() => browser.getSite('integration') === null, 'Home did not clear site')
    await until(() => evaluate('!!document.querySelector("form[aria-label=\\"搜索或输入网址\\"]")'), 'Home is still displaying an error')
    assert.equal(await evaluate('document.title'), '浏览器')
    await enter('/recovered')
    await until(() => evaluate('!document.body.textContent.includes("无法访问此站点")'), 'New page retained the previous error')
    assert.equal(contents.id, identity)
    window.webContents.reload()
    await until(() => pages.get('integration')?.webContents.id !== identity && pages.get('integration') !== null, 'Reloaded window did not attach its new page')
    contents = await pages.ensure('integration')
    await until(() => evaluate('!!document.querySelector("form[aria-label=\\"搜索或输入网址\\"]")'), 'Reloaded window did not render home')
    await enter('/after-reload')
    assert.equal(reportedUrls.includes('about:blank'), false)
    assert.deepEqual(rendererErrors, [])
    process.stdout.write('BROWSER_WINDOW_INTEGRATION_PASS\n')
  } finally {
    releaseIpc()
    releaseChanges()
    await browser.close()
    await new Promise(resolve => server.close(resolve))
    app.quit()
  }
}

void app.whenReady().then(run).catch(error => {
  process.stderr.write(`${error.stack ?? error}\n`)
  app.exit(1)
})
