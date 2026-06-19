/**
 * @test-meta
 * title: 浏览器会话管理器
 * summary: 主进程 · 基础设施浏览器基础设施：浏览器会话管理器的会话、页面与自动化行为。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { test } from 'bun:test'

import { BrowserSessionManager } from '@velaros/browser-runtime'
import { BrowserPageWaiter } from '@velaros/browser-runtime'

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

  public isDestroyed(): boolean {
    return false
  }

  public getURL(): string {
    return this.currentUrl
  }

  public setWindowOpenHandler(): void {}

  public executeJavaScript(): Promise<boolean> {
    return Promise.resolve(true)
  }
}

type PermissionRequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
  details?: Record<string, unknown>
) => void

class FakeElectronSession {
  permissionHandler: Nullable<PermissionRequestHandler> = null

  public on(): void {}

  public setPermissionRequestHandler(handler: PermissionRequestHandler): void {
    this.permissionHandler = handler
  }
}

class FakePermissionWebContents extends FakeWebContents {
  readonly session = new FakeElectronSession()
  currentUrl = 'https://example.com/'
}

function createSessionManager(callbacks: {
  siteChanges?: string[]
  pageReadyUrls?: string[]
  historyIndexes?: number[]
  userActivities?: Array<{ kind: string; url: Nullable<string>; detail: Nullable<string> }>
  resolvePermissionRequest?: (input: {
    sessionId: string
    permission: string
    url: Nullable<string>
    requestingUrl: Nullable<string>
    embeddingOrigin: Nullable<string>
  }) => boolean
  resolveUnmanagedPermissionRequest?: (input: {
    permission: string
    url: Nullable<string>
    requestingUrl: Nullable<string>
    embeddingOrigin: Nullable<string>
  }) => boolean
}): BrowserSessionManager {
  return new BrowserSessionManager({
    diagnostics: {
      record: () => undefined,
      normalizeConsoleLevel: () => 'info',
    } as any,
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
      onUserActivity: (activity) =>
        callbacks.userActivities?.push({
          kind: activity.kind,
          url: activity.url ?? null,
          detail: activity.detail ?? null,
        }),
      resolvePermissionRequest: callbacks.resolvePermissionRequest,
      resolveUnmanagedPermissionRequest: callbacks.resolveUnmanagedPermissionRequest,
      registerPermissionRequestHandler: (electronSession, handler) => {
        electronSession.setPermissionRequestHandler(handler)
        return undefined
      },
    },
  })
}

test('BrowserSessionManager does not sync failed main-frame navigation as a site change', () => {
  const siteChanges: string[] = []
  const pageReadyUrls: string[] = []
  const manager = createSessionManager({ siteChanges, pageReadyUrls })
  const webContents = new FakeWebContents()

  manager.attachWebContents('session-1', webContents as any)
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

  manager.attachWebContents('session-1', webContents as any)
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

  manager.attachWebContents('session-1', webContents as any)
  webContents.currentUrl = 'https://search.bilibili.com/all?keyword=velaros'
  webContents.emit('did-finish-load')

  assert.deepEqual(siteChanges, ['https://search.bilibili.com/all?keyword=velaros'])
  assert.deepEqual(historyIndexes, [1])
})

test('BrowserSessionManager queues browser permissions for agent handling', () => {
  const manager = createSessionManager({})
  const webContents = new FakePermissionWebContents()
  manager.attachWebContents('session-1', webContents as any)

  let granted: Nullable<boolean> = null
  webContents.session.permissionHandler?.(
    webContents,
    'geolocation',
    (value) => {
      granted = value
    },
    { requestingUrl: 'https://example.com/maps', embeddingOrigin: 'https://example.com' }
  )

  assert.equal(granted, null)
  manager.getPendingEventsBroker().resolvePermission({
    sessionId: 'session-1',
    grant: false,
  })
  assert.equal(granted, false)
})

test('BrowserSessionManager resolves queued browser permissions via broker', () => {
  const manager = createSessionManager({
    resolvePermissionRequest: (input) => input.permission === 'clipboard-read',
  })
  const webContents = new FakePermissionWebContents()
  manager.attachWebContents('session-1', webContents as any)

  let granted: Nullable<boolean> = null
  webContents.session.permissionHandler?.(
    webContents,
    'clipboard-read',
    (value) => {
      granted = value
    },
    { requestingUrl: 'https://example.com/editor', embeddingOrigin: 'https://example.com' }
  )

  assert.equal(granted, null)
  manager.getPendingEventsBroker().resolvePermission({
    sessionId: 'session-1',
    grant: true,
  })
  assert.equal(granted, true)
})

test('BrowserSessionManager delegates unmanaged webContents permission requests to fallback policy', () => {
  const seenPermissions: string[] = []
  const manager = createSessionManager({
    resolveUnmanagedPermissionRequest: (input) => {
      seenPermissions.push(`${input.permission}:${input.requestingUrl}`)
      return input.permission === 'media'
    },
  })
  const webContents = new FakePermissionWebContents()
  manager.attachWebContents('session-1', webContents as any)

  const unmanagedWebContents = new FakePermissionWebContents()
  unmanagedWebContents.currentUrl = 'http://localhost:5173/#/chat'
  let granted: Nullable<boolean> = null
  webContents.session.permissionHandler?.(
    unmanagedWebContents,
    'media',
    (value) => {
      granted = value
    },
    { requestingUrl: 'http://localhost:5173/#/chat', embeddingOrigin: 'http://localhost:5173' }
  )

  assert.equal(granted, true)
  assert.deepEqual(seenPermissions, ['media:http://localhost:5173/#/chat'])
})

test('BrowserSessionManager records user activity from keyboard and page bridge events', () => {
  const userActivities: Array<{ kind: string; url: Nullable<string>; detail: Nullable<string> }> =
    []
  const manager = createSessionManager({ userActivities })
  const webContents = new FakePermissionWebContents()

  manager.attachWebContents('session-1', webContents as any)
  webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'a' })
  webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' })
  webContents.emit('console-message', {
    message: '__VELAROS_BROWSER_USER_ACTIVITY__:{"kind":"click","url":"https://example.com/cart"}',
    sourceId: 'https://example.com/cart',
    level: 'info',
    lineNumber: 1,
  })

  assert.deepEqual(userActivities, [
    { kind: 'keyboard', url: 'https://example.com/', detail: null },
    { kind: 'keyboard', url: 'https://example.com/', detail: 'key=Enter' },
    { kind: 'click', url: 'https://example.com/cart', detail: null },
  ])
})
