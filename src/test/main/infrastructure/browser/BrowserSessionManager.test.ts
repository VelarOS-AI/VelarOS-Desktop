import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'bun:test'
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
  historyEntries = [
    { url: 'https://www.bilibili.com/', title: 'Bilibili' },
    {
      url: 'https://search.bilibili.com/all?keyword=velaros',
      title: 'Search',
      pageState: 'page-state',
    },
  ]
  activeHistoryIndex = 1
  navigationHistory = {
    getAllEntries: () => this.historyEntries,
    getActiveIndex: () => this.activeHistoryIndex,
  }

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
  historyIndexes?: number[]
}): BrowserSessionManager {
  return new BrowserSessionManager({
    diagnostics: {
      record: () => undefined,
      normalizeConsoleLevel: () => 'info',
    } as never,
    pageWaiter: new BrowserPageWaiter(),
    normalizeUrl: (rawUrl) => new URL(rawUrl).toString(),
    callbacks: {
      onSessionSiteChange: (_sessionId, url, navigationHistory) => {
        callbacks.siteChanges?.push(url)
        if (navigationHistory) {
          callbacks.historyIndexes?.push(navigationHistory.index ?? -1)
        }
      },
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

test('BrowserSessionManager includes Electron navigation history in site change events', () => {
  const siteChanges: string[] = []
  const historyIndexes: number[] = []
  const manager = createSessionManager({ siteChanges, historyIndexes })
  const webContents = new FakeWebContents()

  manager.attachWebContents('session-1', webContents as unknown as WebContents)
  webContents.currentUrl = 'https://search.bilibili.com/all?keyword=velaros'
  webContents.emit('did-finish-load')

  assert.deepEqual(siteChanges, ['https://search.bilibili.com/all?keyword=velaros'])
  assert.deepEqual(historyIndexes, [1])
})
