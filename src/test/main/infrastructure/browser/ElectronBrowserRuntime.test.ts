/**
 * @test-meta
 * title: 桌面壳浏览器运行时
 * summary: 主进程 · 基础设施浏览器基础设施：桌面壳浏览器运行时的会话、页面与自动化行为。
 * area: main
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { test } from 'bun:test'
import type { WebContents } from 'electron'

import { ElectronBrowserRuntime } from '@velaros/browser-runtime'
import type { BrowserSiteContext } from '@velaros/core/types'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    warn: () => undefined,
  }),
})

class FakeWebContents extends EventEmitter {
  currentUrl = 'https://www.bilibili.com/'
  loading = false
  loadUrlCalls = 0
  session = {
    on: () => undefined,
    setPermissionRequestHandler: () => undefined,
  }
  historyEntries = [{ url: this.currentUrl, title: '', pageState: undefined as string | undefined }]
  activeHistoryIndex = 0
  navigationHistory = {
    canGoBack: (): boolean => this.activeHistoryIndex > 0,
    canGoForward: (): boolean => this.activeHistoryIndex < this.historyEntries.length - 1,
    getActiveIndex: (): number => this.activeHistoryIndex,
    getAllEntries: (): typeof this.historyEntries => this.historyEntries,
    getEntryAtIndex: (index: number): (typeof this.historyEntries)[number] =>
      this.historyEntries[index],
    goBack: (): void => {
      if (this.activeHistoryIndex > 0) {
        this.goToHistoryIndex(this.activeHistoryIndex - 1)
      }
    },
    goForward: (): void => {
      if (this.activeHistoryIndex < this.historyEntries.length - 1) {
        this.goToHistoryIndex(this.activeHistoryIndex + 1)
      }
    },
    goToIndex: (index: number): void => this.goToHistoryIndex(index),
  }

  public setHistory(entries: Array<{ url: string; title?: string }>, index: number): void {
    this.historyEntries = entries.map((entry) => ({
      url: entry.url,
      title: entry.title ?? '',
      pageState: undefined,
    }))
    this.activeHistoryIndex = index
    this.currentUrl = this.historyEntries[index]?.url ?? this.currentUrl
  }

  private goToHistoryIndex(index: number): void {
    const entry = this.historyEntries[index]
    if (!entry) return

    this.activeHistoryIndex = index
    this.loading = true
    this.currentUrl = entry.url
    queueMicrotask(() => {
      this.loading = false
      this.emit('did-stop-loading')
    })
  }

  public isDestroyed(): boolean {
    return false
  }

  public getURL(): string {
    return this.currentUrl
  }

  public getTitle(): string {
    return ''
  }

  public isLoading(): boolean {
    return this.loading
  }

  public setWindowOpenHandler(): void {}

  public executeJavaScript(): Promise<boolean> {
    return Promise.resolve(true)
  }

  public loadURL(url: string): Promise<void> {
    this.loadUrlCalls += 1
    this.loading = true
    this.currentUrl = url
    this.historyEntries = this.historyEntries.slice(0, this.activeHistoryIndex + 1)
    this.historyEntries.push({ url, title: '', pageState: undefined })
    this.activeHistoryIndex = this.historyEntries.length - 1
    queueMicrotask(() => {
      this.loading = false
      this.emit('did-finish-load')
    })
    return Promise.resolve()
  }

  public stop(): void {}
}

interface RuntimeInternals {
  ensureContextPageUnlocked: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<unknown>
  pageWaiter: {
    loadUrl: (webContents: WebContents, url: string, abortSignal?: AbortSignal) => Promise<void>
  }
  probeUrlLoad: (url: string, abortSignal?: AbortSignal) => Promise<void>
  sessionManager: {
    attachWebContents: (sessionId: string, webContents: WebContents) => { url: Nullable<string> }
  }
}

function getRuntimeInternals(runtime: ElectronBrowserRuntime): RuntimeInternals {
  return runtime as any
}

test('ElectronBrowserRuntime does not reload a page-driven navigation on re-presentation', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const targetUrl = 'https://search.bilibili.com/all?keyword=velaros'
  const session = internals.sessionManager.attachWebContents(
    'session-1',
    webContents as any
  )
  session.url = targetUrl
  webContents.loading = true
  queueMicrotask(() => {
    webContents.currentUrl = targetUrl
    webContents.loading = false
    webContents.emit('did-stop-loading')
  })

  await internals.ensureContextPageUnlocked('session-1', {
    url: targetUrl,
    workspaceRoot: '/tmp/browser-workspace',
  })

  assert.equal(webContents.loadUrlCalls, 0)
})

test('ElectronBrowserRuntime still loads explicit context switches', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const targetUrl = 'https://search.bilibili.com/all?keyword=velaros'

  internals.sessionManager.attachWebContents(
    'session-1',
    webContents as any
  )

  await internals.ensureContextPageUnlocked('session-1', {
    url: targetUrl,
    workspaceRoot: '/tmp/browser-workspace',
  })

  assert.equal(webContents.loadUrlCalls, 1)
  assert.equal(webContents.currentUrl, targetUrl)
})

test('ElectronBrowserRuntime falls back from blocked google search to bing during presentation', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const googleSearchUrl = 'https://www.google.com/search?q=bili'
  const bingSearchUrl = 'https://www.bing.com/search?q=bili'

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  internals.pageWaiter.loadUrl = async (targetWebContents, url) => {
    if (url === googleSearchUrl) throw new Error('ERR_CONNECTION_TIMED_OUT')

    await (targetWebContents as any).loadURL(url)
  }

  await internals.ensureContextPageUnlocked('session-1', {
    url: googleSearchUrl,
    workspaceRoot: '/tmp/browser-workspace',
  })

  assert.equal(webContents.currentUrl, bingSearchUrl)
})

test('ElectronBrowserRuntime falls back from blocked google search to bing during goto', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const googleSearchUrl = 'https://www.google.com/search?q=bili'
  const bingSearchUrl = 'https://www.bing.com/search?q=bili'
  const probedUrls: string[] = []

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  internals.probeUrlLoad = async (url) => {
    probedUrls.push(url)
    if (url === googleSearchUrl) throw new Error('ERR_CONNECTION_TIMED_OUT')
  }

  const result = await runtime.navigatePage(
    'session-1',
    {
      url: 'https://www.bilibili.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { action: 'goto', url: googleSearchUrl }
  )

  assert.deepEqual(probedUrls, [googleSearchUrl, bingSearchUrl])
  assert.equal(webContents.currentUrl, bingSearchUrl)
  assert.equal(result.url, bingSearchUrl)
})

test('ElectronBrowserRuntime skips placeholder history entries when navigating back', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  webContents.setHistory(
    [
      { url: 'about:blank' },
      { url: 'https://www.bilibili.com/video/BV1' },
      { url: 'https://www.bilibili.com/video/BV2' },
    ],
    2
  )

  const session = internals.sessionManager.attachWebContents(
    'session-1',
    webContents as any
  )
  session.url = 'https://www.bilibili.com/video/BV2'

  const result = await runtime.navigatePage(
    'session-1',
    {
      url: 'https://www.bilibili.com/video/BV2',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { action: 'back' }
  )

  assert.equal(webContents.currentUrl, 'https://www.bilibili.com/video/BV1')
  assert.equal(result.url, 'https://www.bilibili.com/video/BV1')
  assert.equal(result.canGoBack, false)
})
