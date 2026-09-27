import { WebSearchPartition } from '@shared/browser/browserWebviewPartition'
import { userFacingError } from '@shared/errors/UserFacingError'
import { numberOrNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { WebPage, WebSpacePort } from '@velaros-ai/velaros/web'
import {
  BrowserWindow,
  net,
  session as electronSession,
  type Session,
  type WebContents,
} from 'electron'

import { tagVelarWindow } from './WindowIdentity'

/** 无头页面的窗口尺寸：按常见桌面宽度排版，搜索结果页给的是桌面版。 */
const WebSearchPageSize = { width: 1280, height: 900 } as const
/** 同时最多开几个无头页面；多出来的排队。 */
const MaxOpenPages = 4
/** 一次加载的兜底上限：平时由 `velaros:web` 按它自己的时限触发 signal 停下，这里只防页面永远不停。 */
const LoadBackstopMs = 45_000
/** 导航被页面自己的跳转打断（ERR_ABORTED）之后，最多再等多久让它停下来。 */
const RedirectSettleMs = 8_000
/** Chromium 的「导航被取消」：客户端跳转常见，页面其实在往下走。 */
const ErrAborted = -3
/** 主框架拒跑脚本时 Electron 交回的拒绝原因（就是这个字符串）：页面禁了脚本——响应头的 CSP 带 sandbox，又没给 allow-scripts。 */
const ScriptNotRun = 'Script not run'
/** 接调试器用的 DevTools 协议版本。 */
const DevToolsProtocolVersion = '1.3'

/**
 * `velaros:web` 的无头页面：不显示的窗口，独立分区——不带用户在内置浏览器里的登录，也不往里留浏览痕迹；
 * 权限请求一律拒绝，弹窗一律不开，静音。同时最多开 MaxOpenPages 个，多的排队；关页面就是释放。
 * 不算应用窗口（打 `browser-background` 标，见 `listAppWindows`）。搜索引擎的跳转链接在同一个分区里问一跳拿真实地址。
 * 页面禁了脚本时，读页面的那段脚本改经 DevTools 协议跑（见 `evaluateInPage`）。
 */
export class WebSearchPages implements Pick<WebSpacePort, 'openPage' | 'resolveRedirect'> {
  private open = 0
  private readonly waiting: Array<() => void> = []
  private preparedSession: Nullable<Session> = null

  /** 开一个无头页面；前面的页面没关完就排队，取消了就不开。 */
  public async openPage(signal: AbortSignal): Promise<WebPage> {
    await this.acquire(signal)
    try {
      return this.createPage()
    } catch (error) {
      this.release()
      throw error
    }
  }

  /** 跟一跳服务端跳转、不加载目标：同一个分区里发请求，读跳转的 Location；不是跳转交回 null。 */
  public resolveRedirect(url: string, signal: AbortSignal): Promise<Nullable<string>> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const request = net.request({
        url,
        redirect: 'manual',
        session: this.prepareSession(),
        useSessionCookies: true,
      })
      const finish = (): void => signal.removeEventListener('abort', abort)
      const abort = (): void => {
        finish()
        request.abort()
        reject(AppError.from(signal.reason))
      }
      signal.addEventListener('abort', abort, { once: true })
      request.on('redirect', (_status, _method, location) => {
        finish()
        resolve(location)
        request.abort()
      })
      request.on('response', (response) => {
        finish()
        resolve(null)
        response.on('data', () => undefined)
      })
      request.on('error', (error) => {
        finish()
        reject(AppError.from(error))
      })
      request.end()
    })
  }

  private createPage(): WebPage {
    const window = new BrowserWindow({
      ...WebSearchPageSize,
      show: false,
      skipTaskbar: true,
      webPreferences: {
        session: this.prepareSession(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true,
        backgroundThrottling: false,
      },
    })
    tagVelarWindow(window, 'browser-background')
    const contents = window.webContents
    contents.setAudioMuted(true)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    let closed = false
    const close = (): void => {
      if (closed) return
      closed = true
      if (!window.isDestroyed()) window.destroy()
      this.release()
    }
    window.on('closed', close)
    return {
      load: (url, signal) => loadPage(contents, url, signal),
      evaluate: <T>(expression: string) => evaluateInPage<T>(contents, expression),
      url: () => (contents.isDestroyed() ? '' : contents.getURL()),
      // 页面加载完又自己跳走也算还在加载：读到的得是最后落下的那一页
      loading: () => !contents.isDestroyed() && contents.isLoadingMainFrame(),
      close,
    }
  }

  /** 分区第一次用时装上：权限一律拒绝，用户代理去掉 Electron 与应用名，搜索引擎给的是普通桌面版页面。 */
  private prepareSession(): Session {
    if (this.preparedSession) return this.preparedSession
    const session = electronSession.fromPartition(WebSearchPartition)
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    session.setUserAgent(
      session
        .getUserAgent()
        .replace(/\s+Electron\/\S+/u, '')
        .replace(/\s+velaros[\w-]*\/\S+/iu, '')
    )
    this.preparedSession = session
    return session
  }

  private acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.open < MaxOpenPages) {
      this.open += 1
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => {
      const grant = (): void => {
        signal.removeEventListener('abort', abort)
        this.open += 1
        resolve()
      }
      const abort = (): void => {
        const index = this.waiting.indexOf(grant)
        if (index >= 0) this.waiting.splice(index, 1)
        reject(AppError.from(signal.reason))
      }
      signal.addEventListener('abort', abort, { once: true })
      this.waiting.push(grant)
    })
  }

  private release(): void {
    this.open -= 1
    this.waiting.shift()?.()
  }
}

/**
 * 打开地址，等到页面加载完。页面自己的客户端跳转会把这次导航打断（ERR_ABORTED），那不算失败：
 * 再等它停下来。signal 触发（`velaros:web` 的时限到了、调用取消了）就停止加载并失败；兜底上限到了也失败。
 */
async function loadPage(contents: WebContents, url: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const timers = new TimerScope({ name: 'WebSearchPages.load' })
  let stop = (): void => undefined
  const stopped = new Promise<never>((_resolve, reject) => {
    const abort = (): void => {
      if (!contents.isDestroyed()) contents.stop()
      reject(AppError.from(signal.reason))
    }
    timers.after(
      LoadBackstopMs,
      () =>
        reject(
          userFacingError('TIMEOUT', `网页 ${LoadBackstopMs / 1000} 秒还没加载完：${url}`, {
            key: 'errors.webSearch.loadTimeout',
            params: { seconds: LoadBackstopMs / 1000, url },
          })
        ),
      { label: 'web-page-load-backstop' }
    )
    signal.addEventListener('abort', abort, { once: true })
    stop = () => signal.removeEventListener('abort', abort)
  })
  try {
    await Promise.race([
      contents.loadURL(url).catch(async (error: unknown) => {
        if (readLoadErrorCode(error) !== ErrAborted) throw error
        await waitForStop(contents, timers)
      }),
      stopped,
    ])
  } finally {
    stop()
    timers.dispose()
  }
}

/**
 * 在页面里当场跑一段表达式。先在主框架上跑：webContents.executeJavaScript 要等整页加载完才执行，结果一出现就读就做不到了。
 * 页面禁了脚本（响应头 CSP 带 sandbox，比如 raw.githubusercontent.com 上的文件）时主框架拒跑，改经 DevTools 协议在同一页里求值：
 * 页面自己的脚本照样不跑，跑的只是 `velaros:web` 读页面的这一段。
 */
async function evaluateInPage<T>(contents: WebContents, expression: string): Promise<T> {
  try {
    return (await contents.mainFrame.executeJavaScript(expression, true)) as T
  } catch (error) {
    if (error !== ScriptNotRun) throw error
    return evaluateThroughDevTools<T>(contents, expression)
  }
}

/** DevTools 协议 `Runtime.evaluate` 的回包里用得上的部分：按值交回的结果，或者脚本抛了没接住的异常。 */
interface DevToolsEvaluation {
  result?: { value?: unknown }
  exceptionDetails?: { text: string; exception?: { description?: string } }
}

/**
 * 经 DevTools 协议在主框架的页面环境里求值：和主框架上跑的一样按值交回、等 promise 落定、算用户手势；
 * 脚本抛了没接住的异常就抛 EXECUTION_FAILED，带上异常的原话。调试器头一回用时接上，关页面时随窗口一起断开。
 */
async function evaluateThroughDevTools<T>(contents: WebContents, expression: string): Promise<T> {
  if (!contents.debugger.isAttached()) contents.debugger.attach(DevToolsProtocolVersion)
  const evaluation = (await contents.debugger.sendCommand('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })) as DevToolsEvaluation
  const failure = evaluation.exceptionDetails
  if (failure)
    throw new AppError('EXECUTION_FAILED', failure.exception?.description ?? failure.text)
  return evaluation.result?.value as T
}

/** loadURL 的失败带 Chromium 的错误码（负数）；读不出来是 null。 */
function readLoadErrorCode(error: unknown): Nullable<number> {
  return numberOrNull((error as Nullable<{ errno?: unknown }>)?.errno)
}

/** 等页面停止加载；已经停了立刻回，最多等 RedirectSettleMs。 */
function waitForStop(contents: WebContents, timers: TimerScope): Promise<void> {
  if (contents.isDestroyed() || !contents.isLoading()) return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      settle.cancel()
      if (!contents.isDestroyed()) contents.removeListener('did-stop-loading', done)
      resolve()
    }
    const settle = timers.after(RedirectSettleMs, done, { label: 'web-page-redirect-settle' })
    contents.once('did-stop-loading', done)
  })
}
