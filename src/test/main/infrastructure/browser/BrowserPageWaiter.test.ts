import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { test } from 'bun:test'
import type { WebContents } from 'electron'

import { BrowserPageWaiter } from '@velaros/browser-runtime'

import { AppError } from '../../../../shared/error'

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

test('BrowserPageWaiter ignores destroyed webContents during load cleanup', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new FakeWebContents()

  await assert.rejects(
    waiter.loadUrl(webContents as unknown as WebContents, 'https://example.com'),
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
  const loadPromise = waiter.loadUrl(webContents as unknown as WebContents, 'https://example.com')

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
  const loadPromise = waiter.loadUrl(webContents as unknown as WebContents, 'https://example.com')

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
  const loadPromise = waiter.loadUrl(webContents as unknown as WebContents, 'https://example.com')

  queueMicrotask(() => webContents.emit('did-stop-loading'))

  await loadPromise
  assert.equal(webContents.loadUrlCalls, 1)
})

test('BrowserPageWaiter ignores ERR_ABORTED while waiting for navigation to settle', async () => {
  const waiter = new BrowserPageWaiter()
  const webContents = new DeferredLoadWebContents()
  const waitPromise = waiter.waitForNavigationToSettle(
    webContents as unknown as WebContents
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
