import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { AppError } from '../../../../shared/error'
import { BrowserPageWaiter } from '../../../../main/infrastructure/browser/BrowserPageWaiter'

class FakeWebContents extends EventEmitter {
  destroyed = false
  stopCalls = 0
  loadUrlCalls = 0

  isDestroyed(): boolean {
    return this.destroyed
  }

  loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    this.destroyed = true
    this.emit('destroyed')
    return Promise.reject(new TypeError('Object has been destroyed'))
  }

  stop(): void {
    if (this.destroyed) {
      throw new TypeError('Object has been destroyed')
    }

    this.stopCalls += 1
  }

  override off(eventName: string | symbol, listener: (...args: unknown[]) => void): this {
    if (this.destroyed) {
      throw new TypeError('Object has been destroyed')
    }

    return super.off(eventName, listener)
  }
}

class DeferredLoadWebContents extends EventEmitter {
  destroyed = false
  loadUrlCalls = 0

  isDestroyed(): boolean {
    return this.destroyed
  }

  loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    return Promise.resolve()
  }

  stop(): void {}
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
