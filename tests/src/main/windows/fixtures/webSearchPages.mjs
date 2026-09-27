import assert from 'node:assert/strict'
import { mock } from 'bun:test'
import { resolve } from 'node:path'

const repository = resolve(import.meta.dirname, '../../../../..')

/** 当前这一页的主框架怎么回：按用例换；参数是表达式与是否算用户手势。 */
let runOnMainFrame = async () => undefined
/** 当前这一页的 DevTools 协议怎么回 Runtime.evaluate；参数是命令的参数。 */
let answerDevTools = async () => ({ result: {} })
/** 当前这一页的调试器：接上过几次、用哪个协议版本接的、发过哪些命令。 */
let devtools

class FakeBrowserWindow {
  constructor() {
    devtools = { attached: false, versions: [], commands: [] }
    const tools = devtools
    this.webContents = {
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
    }
  }
  on() {}
  isDestroyed() {
    return false
  }
  destroy() {}
}

mock.module('electron', () => ({
  BrowserWindow: FakeBrowserWindow,
  net: {},
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: () => undefined,
      setPermissionCheckHandler: () => undefined,
      getUserAgent: () => 'Mozilla/5.0 Chrome/140.0.0.0 Electron/44.0.0 Safari/537.36',
      setUserAgent: () => undefined,
    }),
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

process.stdout.write('web search page regressions passed\n')
