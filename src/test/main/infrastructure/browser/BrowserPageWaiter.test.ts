/**
 * @test-meta
 * title: 浏览器页面等待器
 * summary: 主进程 · 基础设施浏览器基础设施：浏览器页面等待器的会话、页面与自动化行为。
 * area: main
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { test } from 'bun:test'

import { BrowserPageWaiter } from '@velaros/browser-runtime'
import { AppError } from '@velaros/core/error'

class FakeWebContents extends EventEmitter {
  destroyed = false
  stopCalls = 0
  loadUrlCalls = 0

  public isDestroyed(): boolean {
    return this.destroyed
  }

  public loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    this.destroyed = true
    this.emit('destroyed')
    return Promise.reject(new TypeError('Object has been destroyed'))
  }

  public stop(): void {
    if (this.destroyed) {
      throw new TypeError('Object has been destroyed')
    }

    this.stopCalls += 1
  }

  public override off(eventName: string | symbol, listener: (...args: unknown[]) => void): this {
    if (this.destroyed) {
      throw new TypeError('Object has been destroyed')
    }

    return super.off(eventName, listener)
  }
}

class DeferredLoadWebContents extends EventEmitter {
  destroyed = false
  loadUrlCalls = 0

  public isDestroyed(): boolean {
    return this.destroyed
  }

  public loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    return Promise.resolve()
  }

  public stop(): void {}
}

class AbortedLoadWebContents extends DeferredLoadWebContents {
  public override loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    return Promise.reject(new Error("ERR_ABORTED (-3) loading 'https://example.com'"))
  }
}

class NetworkIdleWebContents {
  destroyed = false
  beforeRequest: Nullable<(details: unknown) => void> = null
  completed: Nullable<(details: unknown) => void> = null
  errorOccurred: Nullable<(details: unknown) => void> = null
  session = {
    webRequest: {
      onBeforeRequest: (listener: Nullable<(details: unknown) => void>) => {
        this.beforeRequest = listener
      },
      onCompleted: (listener: Nullable<(details: unknown) => void>) => {
        this.completed = listener
      },
      onErrorOccurred: (listener: Nullable<(details: unknown) => void>) => {
        this.errorOccurred = listener
      },
    },
  }

  public isDestroyed(): boolean {
    return this.destroyed
  }
}

function delay(ms: number): Promise<'timeout'> {
  return new Promise((resolve) => setTimeout(() => resolve('timeout'), ms))
}

test('BrowserPageWaiter ignores destroyed webContents during load cleanup', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new FakeWebContents()

  await assert.rejects(
    waiter.loadUrl(webContents as any, 'https://example.com'),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'EXECUTION_ABORTED')
      assert.match(appError.message, /浏览器窗口已关闭/)
      return true
    }
  )
  assert.equal(webContents.loadUrlCalls, 1)
})

test('BrowserPageWaiter ignores subframe load failures while waiting for a page load', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new DeferredLoadWebContents()
  const loadPromise = waiter.loadUrl(webContents as any, 'https://example.com')

  webContents.emit(
    'did-fail-load',
    {},
    -113,
    'ERR_SSL_VERSION_OR_CIPHER_MISMATCH',
    'https://cdn.example.com/frame',
    false
  )
  webContents.emit('did-finish-load')

  await loadPromise
  assert.equal(webContents.loadUrlCalls, 1)
})

test('BrowserPageWaiter treats main-frame ERR_ABORTED as a navigation handoff during load', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new DeferredLoadWebContents()
  const loadPromise = waiter.loadUrl(webContents as any, 'https://example.com')

  webContents.emit(
    'did-fail-load',
    {},
    -3,
    'ERR_ABORTED',
    'https://example.com',
    true
  )
  webContents.emit('did-stop-loading')

  await loadPromise
  assert.equal(webContents.loadUrlCalls, 1)
})

test('BrowserPageWaiter resolves loadURL promise aborts without rolling navigation back', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new AbortedLoadWebContents()
  const loadPromise = waiter.loadUrl(webContents as any, 'https://example.com')

  queueMicrotask(() => webContents.emit('did-stop-loading'))

  await loadPromise
  assert.equal(webContents.loadUrlCalls, 1)
})

test('BrowserPageWaiter ignores ERR_ABORTED while waiting for navigation to settle', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new DeferredLoadWebContents()
  const waitPromise = waiter.waitForNavigationToSettle(
    webContents as any
  )

  webContents.emit(
    'did-fail-load',
    {},
    -3,
    'ERR_ABORTED',
    'https://example.com',
    true
  )
  webContents.emit('did-stop-loading')

  await waitPromise
})

test('BrowserPageWaiter de-duplicates network idle request ids', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new NetworkIdleWebContents()
  const waitResult = waiter
    .waitForNetworkIdle(webContents as any, 30, 500)
    .then(() => 'resolved' as const)

  webContents.beforeRequest?.({ id: 42 })
  webContents.beforeRequest?.({ id: 42 })
  webContents.completed?.({ id: 42 })

  assert.equal(await Promise.race([waitResult, delay(150)]), 'resolved')
})
