import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock, spyOn } from 'bun:test'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

const repository = resolve(import.meta.dirname, '../../../../../..')

/** 当前这一页的主框架怎么回：按用例换；参数是表达式与是否算用户手势。 */
let runOnMainFrame = async () => undefined
/** 当前这一页的 DevTools 协议怎么回 Runtime.evaluate；参数是命令的参数。 */
let answerDevTools = async () => ({ result: {} })
/** 当前这一页的调试器：接上过几次、用哪个协议版本接的、发过哪些命令。 */
let devtools
/** 当前这一页的 loadURL 怎么回：按用例换；参数是网址与这一页的 webContents。 */
let answerLoad = async () => undefined
const windows = []

/** 无头页面的分区：记着 will-download 的监听，按注册顺序叫（和 Electron 一样）。 */
const webSession = {
  downloadListeners: new Set(),
  on(event, listener) {
    if (event === 'will-download') this.downloadListeners.add(listener)
    return this
  },
  removeListener(event, listener) {
    if (event === 'will-download') this.downloadListeners.delete(listener)
    return this
  },
  setPermissionRequestHandler: () => undefined,
  setPermissionCheckHandler: () => undefined,
  getUserAgent: () => 'Mozilla/5.0 Chrome/140.0.0.0 Electron/44.0.0 Safari/537.36',
  setUserAgent: () => undefined,
}

/** 会话报来一个下载：交回事件，看它被取消了没有。 */
function emitDownload(contents, mimeType, filename) {
  const event = {
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true
    },
  }
  const item = { getMimeType: () => mimeType, getFilename: () => filename }
  for (const listener of [...webSession.downloadListeners]) listener(event, item, contents)
  return event
}

/** loadURL 的失败：和 Electron 一样带 Chromium 的错误码与错误名。 */
function loadFailure(errno, code, url) {
  return Object.assign(new Error(`${code} (${errno}) loading '${url}'`), { errno, code, url })
}

class FakeBrowserWindow extends EventEmitter {
  constructor(options) {
    super()
    this.destroyed = false
    windows.push(this)
    assert.equal(options.webPreferences.devTools, false)
    devtools = { attached: false, versions: [], commands: [] }
    const tools = devtools
    this.webContents = Object.assign(new EventEmitter(), {
      session: webSession,
      loading: false,
      isLoading: () => this.webContents.loading,
      stop: () => {},
      loadURL: (url) => answerLoad(url, this.webContents),
      setAudioMuted: () => undefined,
      setWindowOpenHandler: () => undefined,
      isDestroyed: () => false,
      mainFrame: {
        executeJavaScript: (expression, userGesture) => runOnMainFrame(expression, userGesture),
      },
      debugger: {
        isAttached: () => tools.attached,
        attach: (version) => {
          tools.attached = true
          tools.versions.push(version)
        },
        sendCommand: async (method, params) => {
          tools.commands.push(method)
          return answerDevTools(params)
        },
      },
    })
  }
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }
}

mock.module('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: FakeBrowserWindow,
  net: {},
  session: {
    fromPartition: () => webSession,
  },
}))

const { WebSearchPages } = await import(
  resolve(repository, 'src/main/adapters/windows/WebSearchPages.ts')
)
const pages = new WebSearchPages()
const openPage = () => pages.openPage(new AbortController().signal)

// 普通页面：主框架上当场跑、算用户手势，调试器一次都不接
{
  const gestures = []
  runOnMainFrame = async (expression, userGesture) => {
    gestures.push(userGesture)
    return { ran: expression }
  }
  const page = await openPage()
  assert.deepEqual(await page.evaluate('document.title'), { ran: 'document.title' })
  assert.deepEqual(gestures, [true])
  assert.deepEqual(devtools.commands, [])
  page.close()
}

// 页面自己的脚本出错：原样抛出，不改走 DevTools 协议
{
  runOnMainFrame = async () => {
    throw 'Error: boom from page'
  }
  const page = await openPage()
  await assert.rejects(page.evaluate('boom()'), (error) => error === 'Error: boom from page')
  assert.equal(devtools.attached, false)
  page.close()
}

// 页面禁了脚本（CSP sandbox）：主框架拒跑，经 DevTools 协议按值求值；调试器只接一次
{
  runOnMainFrame = async () => {
    throw 'Script not run'
  }
  const asked = []
  answerDevTools = async (params) => {
    asked.push(params)
    return { result: { type: 'object', value: { text: '# Node.js Release Working Group' } } }
  }
  const page = await openPage()
  assert.deepEqual(await page.evaluate('readText()'), { text: '# Node.js Release Working Group' })
  assert.deepEqual(await page.evaluate('readText()'), { text: '# Node.js Release Working Group' })
  assert.deepEqual(devtools.versions, ['1.3'])
  assert.deepEqual(devtools.commands, ['Runtime.evaluate', 'Runtime.evaluate'])
  assert.deepEqual(asked[0], {
    expression: 'readText()',
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  page.close()
}

// 禁了脚本的页面上脚本抛了异常：抛 EXECUTION_FAILED，带异常的原话
{
  runOnMainFrame = async () => {
    throw 'Script not run'
  }
  answerDevTools = async () => ({
    result: { type: 'object', subtype: 'error' },
    exceptionDetails: {
      text: 'Uncaught',
      exception: { description: 'TypeError: document.body is null' },
    },
  })
  const page = await openPage()
  await assert.rejects(
    page.evaluate('document.body.innerText'),
    (error) =>
      error.code === 'EXECUTION_FAILED' && error.message === 'TypeError: document.body is null'
  )
  page.close()
}

const load = (page, url) => page.load(url, new AbortController().signal)

// 分区里的下载一律取消：不管哪一页、在不在加载，都不开始下载，也就不会弹保存对话框
{
  const page = await openPage()
  const event = emitDownload(null, 'application/zip', 'archive.zip')
  assert.equal(event.defaultPrevented, true)
  page.close()
}

// 立即触发加载兜底，校验宿主包给出的翻译参数和监听释放。
{
  const page = await openPage()
  const url = 'https://example.com/slow'
  answerLoad = async () => new Promise(() => {})
  const after = TimerScope.prototype.after
  const timer = spyOn(TimerScope.prototype, 'after').mockImplementation(function (ms, task, options) {
    return after.call(this, options?.label === 'web-page-load-backstop' ? 1 : ms, task, options)
  })
  try {
    await assert.rejects(load(page, url), (error) => {
      assert.equal(error.code, 'TIMEOUT')
      assert.deepEqual(error.context.userMessage, {
        key: 'errors.webSearch.loadTimeout',
        params: { seconds: 45, url },
      })
      return true
    })
    assert.equal(webSession.downloadListeners.size, 1)
  } finally {
    timer.mockRestore()
    page.close()
  }
}

// 地址是个要下载的文件：loadURL 以 ERR_FAILED 失败，会话随后才报来这一页的下载——等到它，说清楚是什么文件、怎么读
{
  const page = await openPage()
  const url = 'https://example.com/export?month=9'
  let cancelled = null
  answerLoad = async (target, contents) => {
    setTimeout(() => {
      cancelled = emitDownload(contents, 'text/csv', 'sales.csv').defaultPrevented
    }, 1)
    throw loadFailure(-2, 'ERR_FAILED', target)
  }
  await assert.rejects(load(page, url), (error) => {
    assert.equal(error.code, 'VALIDATION')
    assert.equal(
      error.message,
      "这个地址是要下载的文件 sales.csv（text/csv），不是网页，read 读不了；要读就先下载下来（比如用命令 curl -L -o 'sales.csv' 'https://example.com/export?month=9'），再读下载下来的文件"
    )
    assert.deepEqual(error.context.userMessage, {
      key: 'errors.webSearch.fileDownload',
      params: { filename: 'sales.csv', mimeType: 'text/csv', url },
    })
    return true
  })
  assert.equal(cancelled, true)
  // 加载有了结局就不再盯：分区上只剩取消下载的那一个监听
  assert.equal(webSession.downloadListeners.size, 1)
  page.close()
}

// 下载赶在 loadURL 失败之前报上来也认得
{
  const page = await openPage()
  answerLoad = async (target, contents) => {
    emitDownload(contents, 'application/x-yaml', 'config.yaml')
    throw loadFailure(-2, 'ERR_FAILED', target)
  }
  await assert.rejects(
    load(page, 'https://example.com/config.yaml'),
    (error) =>
      error.code === 'VALIDATION' && error.message.includes('config.yaml（application/x-yaml）')
  )
  page.close()
}

// 别的页面的下载不算：ERR_FAILED 等不来这一页的下载，照原样失败；网络错误不等下载，照原样失败
{
  const page = await openPage()
  const otherContents = {}
  answerLoad = async (target) => {
    setTimeout(() => emitDownload(otherContents, 'text/csv', 'other.csv'), 1)
    throw loadFailure(-2, 'ERR_FAILED', target)
  }
  await assert.rejects(
    load(page, 'https://example.com/broken'),
    (error) => error.errno === -2 && error.code === 'ERR_FAILED'
  )
  answerLoad = async (target) => {
    throw loadFailure(-105, 'ERR_NAME_NOT_RESOLVED', target)
  }
  await assert.rejects(
    load(page, 'https://no-such-host.example/'),
    (error) => error.errno === -105 && error.code === 'ERR_NAME_NOT_RESOLVED'
  )
  assert.equal(webSession.downloadListeners.size, 1)
  page.close()
}

// 跳转等待被取消后立即解绑，即使 Chromium 尚未发出 did-stop-loading。
{
  const page = await openPage()
  const controller = new AbortController()
  let contents
  answerLoad = async (url, current) => {
    contents = current
    current.loading = true
    throw loadFailure(-3, 'ERR_ABORTED', url)
  }
  const loading = page.load('https://example.com/redirect', controller.signal)
  await new Promise(setImmediate)
  assert.equal(contents.listenerCount('did-stop-loading'), 1)
  controller.abort(new Error('load was cancelled'))
  await assert.rejects(loading, /load was cancelled/u)
  assert.equal(contents.listenerCount('did-stop-loading'), 0)
  assert.equal(webSession.downloadListeners.size, 1)
  page.close()
}

// 等待额度的调用刚获准时被取消，不得创建页面，也不能占住释放出来的额度。
{
  const held = await Promise.all(Array.from({ length: 4 }, openPage))
  const controller = new AbortController()
  const cancelled = pages.openPage(controller.signal)
  const count = windows.length
  held[0].close()
  controller.abort(new Error('search was cancelled'))
  await assert.rejects(cancelled, /search was cancelled/u)
  assert.equal(windows.length, count)
  const replacement = await openPage()
  replacement.close()
  for (const page of held) page.close()
}

process.stdout.write('web search page regressions passed\n')
