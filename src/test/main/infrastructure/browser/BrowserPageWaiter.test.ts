import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { AppError } from '../../../../shared/error'
import { BrowserPageWaiter } from '../../../../main/infrastructure/browser/BrowserPageWaiter'

class FakeWebContents extends EventEmitter {
  destroyed = false
  stopCalls = 0

  isDestroyed(): boolean {
    return this.destroyed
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

class FakeBrowserWindow extends EventEmitter {
  readonly webContents = new FakeWebContents()
  destroyed = false
  loadUrlCalls = 0

  isDestroyed(): boolean {
    return this.destroyed
  }

  loadURL(): Promise<void> {
    this.loadUrlCalls += 1
    this.destroyed = true
    this.webContents.destroyed = true
    this.emit('closed')
    return Promise.reject(new TypeError('Object has been destroyed'))
  }
}

test('BrowserPageWaiter ignores destroyed webContents during load cleanup', async () => {
  const waiter = new BrowserPageWaiter()
  const window = new FakeBrowserWindow()

  await assert.rejects(
    waiter.loadUrl(window as unknown as BrowserWindow, 'https://example.com'),
    (error) => {
      const appError = AppError.from(error)
      assert.equal(appError.code, 'EXECUTION_ABORTED')
      assert.match(appError.message, /浏览器窗口已关闭/)
      return true
    }
  )
  assert.equal(window.loadUrlCalls, 1)
})
