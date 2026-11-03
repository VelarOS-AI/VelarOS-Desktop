import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { BrowserWebviewElement } from './browserPageStage.shared'

const BrowserWebviewReadyTimeoutMs = 15_000
const log = Log.tag('browser-webview-script-injection')

interface BrowserWebviewInjectionState {
  tail: Promise<void>
  readonly pendingByKey: Map<string, Promise<unknown>>
}

const injectionStateByWebview = new WeakMap<BrowserWebviewElement, BrowserWebviewInjectionState>()

function resolveInjectionState(webview: BrowserWebviewElement): BrowserWebviewInjectionState {
  const existing = injectionStateByWebview.get(webview)
  if (existing) return existing

  const created: BrowserWebviewInjectionState = {
    tail: Promise.resolve(),
    pendingByKey: new Map(),
  }
  injectionStateByWebview.set(webview, created)
  return created
}

function isWebviewLoading(webview: BrowserWebviewElement): boolean {
  try {
    return !!webview.isLoading?.()
  } catch (error) {
    log.debug('读取浏览器 webview loading 状态失败，按仍在加载处理', {
      error: AppError.getMessage(error),
    })
    return true
  }
}

async function waitForWebviewReady(webview: BrowserWebviewElement): Promise<void> {
  if (!isWebviewLoading(webview)) return

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const timers = new TimerScope({ name: 'browserWebviewScriptInjection.waitForReady' })
    timers.after(BrowserWebviewReadyTimeoutMs, () => {
      finish(new AppError('TIMEOUT', '浏览器页面在脚本注入前持续处于加载状态'))
    })

    const cleanup = (): void => {
      timers.dispose()
      webview.removeEventListener('did-stop-loading', handleLoadingStateChange)
      webview.removeEventListener('did-fail-load', handleLoadingStateChange)
    }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    const handleLoadingStateChange = (): void => {
      if (!isWebviewLoading(webview)) finish()
    }

    webview.addEventListener('did-stop-loading', handleLoadingStateChange)
    webview.addEventListener('did-fail-load', handleLoadingStateChange)
    handleLoadingStateChange()
  })
}

/**
 * 页面生命周期事件会在一次导航中密集到达。这里按 webview 串行化注入，并把同一语义键在等待期内
 * 合并成一次执行，避免 Electron 为每次 executeJavaScript 都追加加载完成监听。
 *
 * 元素拾取器不走这里：它返回的是一个跨用户交互生命周期的 Promise，停止命令必须能与它并发执行。
 */
export function injectBrowserWebviewScript(
  webview: BrowserWebviewElement,
  key: string,
  code: string,
  userGesture = false
): Promise<unknown> {
  const executeJavaScript = webview.executeJavaScript
  if (!executeJavaScript)
    return Promise.reject(new AppError('NOT_SUPPORTED', '浏览器页面不支持脚本注入'))

  const state = resolveInjectionState(webview)
  const existing = state.pendingByKey.get(key)
  if (existing) return existing

  const pending = state.tail.then(async () => {
    await waitForWebviewReady(webview)
    return Promise.resolve(executeJavaScript.call(webview, code, userGesture))
  })
  state.tail = pending.then(
    () => undefined,
    () => undefined
  )
  state.pendingByKey.set(key, pending)

  const cleanup = (): void => {
    if (state.pendingByKey.get(key) === pending) state.pendingByKey.delete(key)
  }
  void pending.then(cleanup, cleanup)
  return pending
}
