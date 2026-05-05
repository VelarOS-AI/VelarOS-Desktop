import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { BrowserSessionManager } from '../../../../main/infrastructure/browser/BrowserSessionManager'
import { BrowserPageWaiter } from '../../../../main/infrastructure/browser/BrowserPageWaiter'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    warn: () => undefined,
  }),
})

class FakeWebContents extends EventEmitter {
  currentUrl = 'about:blank'

  isDestroyed(): boolean {
    return false
  }

  getURL(): string {
    return this.currentUrl
  }

  setWindowOpenHandler(): void {}

  executeJavaScript(): Promise<boolean> {
    return Promise.resolve(true)
  }
}

function createSessionManager(callbacks: {
  siteChanges?: string[]
  pageReadyUrls?: string[]
}): BrowserSessionManager {
  return new BrowserSessionManager({
    diagnostics: {
      record: () => undefined,
      normalizeConsoleLevel: () => 'info',
    } as never,
    pageWaiter: new BrowserPageWaiter(),
    normalizeUrl: (rawUrl) => new URL(rawUrl).toString(),
    callbacks: {
      onSessionSiteChange: (_sessionId, url) => callbacks.siteChanges?.push(url),
      onSessionPageReady: (_sessionId, url) => callbacks.pageReadyUrls?.push(url),
    },
  })
}

test('BrowserSessionManager does not sync failed main-frame navigation as a site change', () => {
  const siteChanges: string[] = []
  const pageReadyUrls: string[] = []
  const manager = createSessionManager({ siteChanges, pageReadyUrls })
  const webContents = new FakeWebContents()

  manager.attachWebContents('session-1', webContents as unknown as WebContents)
  webContents.currentUrl = 'chrome-error://chromewebdata/'
  webContents.emit(
    'did-fail-load',
    {},
    -113,
    'ERR_SSL_VERSION_OR_CIPHER_MISMATCH',
    'https://sajdsada/',
    true
  )
  webContents.emit('did-finish-load')

  assert.deepEqual(siteChanges, [])
  assert.deepEqual(pageReadyUrls, [])
})

test('BrowserSessionManager syncs the next successful main-frame load after a failure', () => {
  const siteChanges: string[] = []
  const pageReadyUrls: string[] = []
  const manager = createSessionManager({ siteChanges, pageReadyUrls })
  const webContents = new FakeWebContents()

  manager.attachWebContents('session-1', webContents as unknown as WebContents)
  webContents.currentUrl = 'https://sajdsada/'
  webContents.emit(
    'did-fail-load',
    {},
    -113,
    'ERR_SSL_VERSION_OR_CIPHER_MISMATCH',
    'https://sajdsada/',
    true
  )
  webContents.emit('did-finish-load')

  webContents.currentUrl = 'https://example.com/'
  webContents.emit('did-start-navigation', {}, 'https://example.com/', false, true)
  webContents.emit('did-finish-load')

  assert.deepEqual(siteChanges, ['https://example.com/'])
  assert.deepEqual(pageReadyUrls, ['https://example.com/'])
})
