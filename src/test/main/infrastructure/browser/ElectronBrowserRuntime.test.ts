/**
 * @test-meta
 * title: 桌面壳浏览器运行时
 * summary: 主进程 · 基础设施浏览器基础设施：桌面壳浏览器运行时的会话、页面与自动化行为。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'
import type { WebContents } from 'electron'

import { ElectronBrowserRuntime } from '@velaros/browser-runtime'
import type {
  BrowserListPageResourcesResult,
  BrowserScreenshotElementLabel,
  BrowserSiteContext,
} from '@velaros/core/types'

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

  public getZoomFactor(): number {
    return 1
  }

  public isLoading(): boolean {
    return this.loading
  }

  public setWindowOpenHandler(): void {}

  public executeJavaScript(_script?: string): Promise<unknown> {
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

  public capturePage(): Promise<{
    getSize: () => { width: number; height: number }
    toPNG: () => Buffer
  }> {
    return Promise.resolve({
      getSize: () => ({ width: 1, height: 1 }),
      toPNG: () => Buffer.from([137, 80, 78, 71]),
    })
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
    waitForNetworkIdle: (
      webContents: WebContents,
      idleMs?: number,
      maxWaitMs?: number
    ) => Promise<void>
  }
  probeUrlLoad: (url: string, abortSignal?: AbortSignal) => Promise<void>
  sessionManager: {
    attachWebContents: (sessionId: string, webContents: WebContents) => { url: Nullable<string> }
  }
  // normalizePageResourceOrigins 已随页面数据域迁入 BrowserPageDataEngine
  pageData: {
    normalizePageResourceOrigins: (
      value: unknown,
      fallbackUrl: string
    ) => BrowserListPageResourcesResult['resourceOrigins']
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

  const state = await runtime.showPage(
    'session-1',
    {
      url: 'https://www.bilibili.com/video/BV1',
      workspaceRoot: '/tmp/browser-workspace',
    }
  )

  assert.equal(state.driverKind, 'webview')
})

test('ElectronBrowserRuntime normalizes page resource origins defensively', () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)

  const result = internals.pageData.normalizePageResourceOrigins(
    {
      pageOrigin: 'not-a-url',
      sameOrigin: ['https://example.com', 'https://example.com', 'not-a-url'],
      crossOrigin: ['https://cdn.example.net/assets/app.js', 'not-a-url'],
      totalUniqueOrigins: 1,
    },
    'https://example.com/article'
  )

  assert.deepEqual(result, {
    pageOrigin: 'https://example.com',
    sameOrigin: ['https://example.com'],
    crossOrigin: ['https://cdn.example.net'],
    totalUniqueOrigins: 2,
  })
})

test('ElectronBrowserRuntime lists current webview page target', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  const result = await (runtime as any).listPageTargets(
    'session-1',
    {
      url: 'https://www.bilibili.com/',
      workspaceRoot: '/tmp/browser-workspace',
    }
  )

  assert.equal(result.driverKind, 'webview')
  assert.equal(result.activeTargetId, 'current')
  assert.deepEqual(result.targets, [
    {
      id: 'current',
      type: 'page',
      url: 'https://www.bilibili.com/',
      title: '',
      active: true,
    },
  ])
})

test('ElectronBrowserRuntime executes inspection through the page driver boundary', async () => {
  const executedScripts: string[] = []
  const runtime = new ElectronBrowserRuntime({
    createPageDriver: () => ({
      kind: 'webview',
      executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
        executedScripts.push(script)
        return {
          url: 'https://example.com/',
          title: 'Driver page',
          metaDescription: null,
          text: 'Driver page',
          textTruncated: false,
          headings: [],
          links: [],
          actions: [],
          formFields: [],
          snapshot: {
            mode: 'compact',
            source: 'dom-inspection',
            lines: [],
            refCount: 0,
            truncated: false,
          },
          capturedAt: 1,
        } as T
      },
      navigateTo: async () => ({
        url: 'https://example.com/',
        title: 'Driver page',
      }),
      refreshPageState: async () => ({
        url: 'https://example.com/',
        title: 'Driver page',
      }),
      bringToFront: async () => undefined,
      getURL: () => 'https://example.com/',
      getTitle: () => 'Driver page',
      isDestroyed: () => false,
    }),
  })
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  const inspection = await runtime.inspectPage('session-1', {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }, {
    ignoreSelectors: ['.cookie-banner'],
  })

  assert.equal(inspection.title, 'Driver page')
  assert.equal(executedScripts.length, 1)
  assert.match(executedScripts[0] ?? '', /"\.cookie-banner"/)
})

test('ElectronBrowserRuntime hydrates ref-only target actions from latest inspection', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const executedScripts: string[] = []
  const context = {
    url: 'https://example.com/login',
    workspaceRoot: '/tmp/browser-workspace',
  }

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  webContents.executeJavaScript = async (script?: string): Promise<unknown> => {
    const source = String(script ?? '')
    executedScripts.push(source)

    if (source.includes('buildTarget') || source.includes('const buildTarget =')) return {
        url: context.url,
        title: 'Example',
        metaDescription: null,
        text: 'Sign in',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [
          {
            text: 'Sign in',
            role: 'button',
            target: {
              ref: '@e3',
              css: 'button[data-testid="sign-in"]',
              role: 'button',
              text: 'Sign in',
              name: null,
              attributes: {
                'data-testid': 'sign-in',
              },
            },
          },
        ],
        formFields: [],
        capturedAt: 1,
      }

    if (source.includes('const payload =') && source.includes('failureReason')) {
      const hydrated = source.includes("button[data-testid=\\\"sign-in\\\"]")
      return {
        action: 'click',
        url: context.url,
        matched: hydrated,
        selector: hydrated ? 'button[data-testid="sign-in"]' : null,
        text: hydrated ? 'Sign in' : null,
        capturedAt: 2,
      }
    }

    return true
  }

  await runtime.inspectPage('session-1', context)
  const result = await runtime.performTargetAction('session-1', context, {
    action: 'click',
    target: {
      ref: '@e3',
      css: null,
      role: null,
      text: null,
      name: null,
      attributes: {},
    },
  })

  assert.equal(result.matched, true)
  assert.equal(
    executedScripts.some((script) => script.includes("button[data-testid=\\\"sign-in\\\"]")),
    true
  )
})

test('ElectronBrowserRuntime refreshes inspection once to self-heal stale target selectors', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const targetSelectors: string[] = []
  let inspectionCount = 0
  const context = {
    url: 'https://example.com/login',
    workspaceRoot: '/tmp/browser-workspace',
  }

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  webContents.executeJavaScript = async (script?: string): Promise<unknown> => {
    const source = String(script ?? '')

    if (source.includes('buildTarget') || source.includes('const buildTarget =')) {
      inspectionCount += 1
      return {
        url: context.url,
        title: 'Example',
        metaDescription: null,
        text: 'Sign in',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [
          {
            text: 'Sign in',
            role: 'button',
            target: {
              ref: `@e${inspectionCount}`,
              css: 'button[data-testid="sign-in-new"]',
              role: 'button',
              text: 'Sign in',
              name: null,
              attributes: {
                'data-testid': 'sign-in-new',
              },
            },
          },
        ],
        formFields: [],
        capturedAt: inspectionCount,
      }
    }

    if (source.includes('const payload =') && source.includes('failureReason')) {
      const selector = source.includes('sign-in-new')
        ? 'button[data-testid="sign-in-new"]'
        : 'button[data-testid="sign-in-old"]'
      targetSelectors.push(selector)
      const matched = selector.includes('new')
      return {
        action: 'click',
        url: context.url,
        matched,
        selector: matched ? selector : null,
        text: matched ? 'Sign in' : null,
        failureReason: matched ? null : 'not-found',
        blockedBy: null,
        capturedAt: targetSelectors.length,
      }
    }

    return true
  }

  const result = await runtime.performTargetAction('session-1', context, {
    action: 'click',
    target: {
      css: 'button[data-testid="sign-in-old"]',
      role: 'button',
      text: 'Sign in',
      name: null,
      attributes: {},
    },
  })

  assert.equal(result.matched, true)
  assert.equal(result.selector, 'button[data-testid="sign-in-new"]')
  assert.equal(inspectionCount, 1)
  assert.deepEqual(targetSelectors, [
    'button[data-testid="sign-in-old"]',
    'button[data-testid="sign-in-new"]',
  ])
})

test('ElectronBrowserRuntime builds a readable legend for annotated screenshot element labels', async () => {
  const runtime = new ElectronBrowserRuntime()
  const labels: BrowserScreenshotElementLabel[] = [
    {
      index: 1,
      tagName: 'button',
      role: 'button',
      text: 'Submit',
      selector: 'button[data-testid="submit"]',
      x: 10,
      y: 20,
      width: 80,
      height: 24,
    },
    {
      index: 2,
      tagName: 'a',
      role: 'link',
      text: 'Home',
      selector: 'a[href="/"]',
      x: 120,
      y: 20,
      width: 48,
      height: 24,
    },
  ]
  // readScreenshotMetadata 已随截图域迁入 BrowserScreenshotEngine
  const metadata = await (runtime as any).screenshot.readScreenshotMetadata(
    {
      webContents: {
        isDestroyed: () => true,
        getZoomFactor: () => 1,
      },
      diagnostics: [],
    },
    labels,
    null
  )

  assert.deepEqual(metadata.elementLegend, [
    {
      index: 1,
      label: '[1]',
      role: 'button',
      text: 'Submit',
      selector: 'button[data-testid="submit"]',
      description: '[1] button "Submit" (button[data-testid="submit"])',
      target: {
        ref: '@e1',
        css: 'button[data-testid="submit"]',
        role: 'button',
        text: 'Submit',
        name: null,
        attributes: {},
      },
    },
    {
      index: 2,
      label: '[2]',
      role: 'link',
      text: 'Home',
      selector: 'a[href="/"]',
      description: '[2] link "Home" (a[href="/"])',
      target: {
        ref: '@e2',
        css: 'a[href="/"]',
        role: 'link',
        text: 'Home',
        name: null,
        attributes: {},
      },
    },
  ])
})

test('ElectronBrowserRuntime hydrates target actions from annotated screenshot refs', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-screenshot-ref-'))
  const context = {
    url: 'https://example.com/login',
    workspaceRoot,
  }
  const executedScripts: string[] = []

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  webContents.executeJavaScript = async (script?: string): Promise<unknown> => {
    const source = String(script ?? '')
    executedScripts.push(source)

    if (source.includes("overlayId = '__velaros_screenshot_labels__'")) return [
        {
          index: 1,
          tagName: 'button',
          role: 'button',
          text: 'Submit',
          selector: 'button[data-testid="submit"]',
          x: 10,
          y: 20,
          width: 80,
          height: 24,
        },
      ]

    if (source.includes('viewportWidth') && source.includes('detectLogin')) return {
        viewportWidth: 1,
        viewportHeight: 1,
        scrollX: 0,
        scrollY: 0,
        documentWidth: 1,
        documentHeight: 1,
        deviceScaleFactor: 1,
        cursor: null,
        login: {
          requiresLogin: false,
          confidence: 0,
          reason: 'none',
          signals: [],
          passwordInputs: 0,
          usernameInputs: 0,
          loginButtons: 0,
          loginLinks: 0,
          forms: 0,
        },
      }

    if (source.includes('buildTarget') || source.includes('const buildTarget =')) return {
        url: context.url,
        title: 'Example',
        metaDescription: null,
        text: 'Submit',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [],
        formFields: [],
        capturedAt: 3,
      }

    if (source.includes('const payload =') && source.includes('failureReason')) {
      const hydrated = source.includes("button[data-testid=\\\"submit\\\"]")
      return {
        action: 'click',
        url: context.url,
        matched: hydrated,
        selector: hydrated ? 'button[data-testid="submit"]' : null,
        text: hydrated ? 'Submit' : null,
        failureReason: hydrated ? null : 'not-found',
        blockedBy: null,
        capturedAt: 2,
      }
    }

    return true
  }

  try {
    await runtime.captureScreenshot('session-1', context, {
      path: 'annotated.png',
      annotateElements: true,
    })
    const result = await runtime.performTargetAction('session-1', context, {
      action: 'click',
      target: {
        ref: '@e1',
        css: null,
        role: null,
        text: null,
        name: null,
        attributes: {},
      },
    })

    assert.equal(result.matched, true)
    assert.equal(result.selector, 'button[data-testid="submit"]')
  } finally {
    runtime.dispose()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('ElectronBrowserRuntime reports observable target action effect', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  let effectSnapshotIndex = 0
  const context = {
    url: 'https://example.com/login',
    workspaceRoot: '/tmp/browser-workspace',
  }

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  webContents.executeJavaScript = async (script?: string): Promise<unknown> => {
    const source = String(script ?? '')

    if (source.includes('__velarosActionEffectSnapshot')) {
      effectSnapshotIndex += 1
      return effectSnapshotIndex === 1
        ? {
            url: 'https://example.com/login',
            title: 'Login',
            textHash: 'before-hash',
            textLength: 24,
            textSampleLines: ['Email', 'Sign in'],
            textSampleTruncated: false,
            capturedAt: 1,
          }
        : {
            url: 'https://example.com/dashboard',
            title: 'Dashboard',
            textHash: 'after-hash',
            textLength: 96,
            textSampleLines: ['Email', 'Dashboard'],
            textSampleTruncated: false,
            capturedAt: 3,
          }
    }

    if (source.includes('const payload =') && source.includes('failureReason')) return {
        action: 'click',
        url: context.url,
        matched: true,
        selector: 'button[data-testid="sign-in"]',
        text: 'Sign in',
        capturedAt: 2,
      }

    return true
  }

  const result = await runtime.performTargetAction('session-1', context, {
    action: 'click',
    target: {
      css: 'button[data-testid="sign-in"]',
      role: 'button',
      text: 'Sign in',
      name: null,
      attributes: {
        'data-testid': 'sign-in',
      },
    },
  })

  assert.deepEqual((result as { effect?: Record<string, unknown> }).effect, {
    observed: true,
    urlChanged: true,
    titleChanged: true,
    textChanged: true,
    textDiff: {
      changed: true,
      additions: 1,
      removals: 1,
      unchanged: 1,
      truncated: false,
    },
    before: {
      url: 'https://example.com/login',
      title: 'Login',
      textHash: 'before-hash',
      textLength: 24,
    },
    after: {
      url: 'https://example.com/dashboard',
      title: 'Dashboard',
      textHash: 'after-hash',
      textLength: 96,
    },
  })
})

test('ElectronBrowserRuntime drives external page driver sessions for inspect action and goto', async () => {
  const siteChanges: string[] = []
  const runtime = new ElectronBrowserRuntime({
    onSessionSiteChange: (_sessionId, url) => siteChanges.push(url),
  })
  const executedScripts: string[] = []
  const navigatedUrls: string[] = []
  const coordinateClicks: Array<{ x: number; y: number }> = []
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
      executedScripts.push(script)
      if (script.includes('const payload =')) return {
          action: 'click',
          url: 'https://example.com/',
          matched: true,
          selector: 'button',
          text: 'Continue',
          clickPoint: {
            x: 32,
            y: 48,
          },
          clickMethod: 'coordinate',
          capturedAt: 2,
        } as T

      return {
        url: 'https://example.com/',
        title: 'External',
        metaDescription: null,
        text: 'External',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [],
        formFields: [],
        snapshot: {
          mode: 'compact',
          source: 'dom-inspection',
          lines: [],
          refCount: 0,
          truncated: false,
        },
        capturedAt: 1,
      } as T
    },
    navigateTo: async (url: string) => {
      navigatedUrls.push(url)
      return {
        url,
        title: 'External target',
      }
    },
    refreshPageState: async () => ({
      url: navigatedUrls.at(-1) ?? 'https://example.com/',
      title: navigatedUrls.isEmpty ? 'External' : 'External target',
    }),
    bringToFront: async () => undefined,
    clickCoordinates: async (options: { x: number; y: number }) => {
      coordinateClicks.push({
        x: options.x,
        y: options.y,
      })
    },
    getURL: () => navigatedUrls.at(-1) ?? 'https://example.com/',
    getTitle: () => (navigatedUrls.isEmpty ? 'External' : 'External target'),
    isDestroyed: () => false,
  }

  runtime.attachExternalPageDriver('session-1', driver)

  const inspection = await runtime.inspectPage('session-1', context)
  const action = await runtime.performTargetAction('session-1', context, {
    action: 'click',
    target: {
      css: 'button',
      role: null,
      text: null,
      name: null,
      attributes: {},
    },
  })
  const navigation = await runtime.navigatePage('session-1', context, {
    action: 'goto',
    url: 'https://example.com/docs',
  })

  assert.equal(inspection.title, 'External')
  assert.equal(action.matched, true)
  assert.deepEqual(coordinateClicks, [{ x: 32, y: 48 }])
  assert.deepEqual(navigatedUrls, ['https://example.com/docs'])
  assert.equal(navigation.url, 'https://example.com/docs')
  assert.equal(navigation.title, 'External target')
  assert.equal(executedScripts.some((script) => script.includes('const payload =')), true)
  assert.deepEqual(siteChanges, ['https://example.com/docs'])
})

test('ElectronBrowserRuntime moves external pointer for target hover actions', async () => {
  const runtime = new ElectronBrowserRuntime()
  const movedPoints: Array<{ x: number; y: number }> = []
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
      if (script.includes('const payload =')) return {
          action: 'hover',
          url: 'https://example.com/',
          matched: true,
          selector: 'button[data-testid="menu"]',
          text: 'Menu',
          clickPoint: {
            x: 22.4,
            y: 33.6,
          },
          clickMethod: 'coordinate',
          capturedAt: 2,
        } as T

      return {
        url: 'https://example.com/',
        title: 'External',
        textHash: 'same',
        textLength: 4,
        textSampleLines: ['Menu'],
        textSampleTruncated: false,
        capturedAt: 1,
      } as T
    },
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    moveMouse: async (options: { x: number; y: number }) => {
      movedPoints.push({
        x: options.x,
        y: options.y,
      })
    },
    getURL: () => 'https://example.com/',
    getTitle: () => 'External',
    isDestroyed: () => false,
  }

  runtime.attachExternalPageDriver('session-1', driver)

  const action = await runtime.performTargetAction('session-1', context, {
    action: 'hover',
    target: {
      css: 'button[data-testid="menu"]',
      role: 'button',
      text: 'Menu',
      name: null,
      attributes: {
        'data-testid': 'menu',
      },
    },
  })

  assert.equal(action.matched, true)
  assert.deepEqual(movedPoints, [{ x: 22, y: 34 }])
})

test('ElectronBrowserRuntime launches external browser page sessions through the launcher', async () => {
  const launchedUrls: string[] = []
  let disposed = false
  let hostDisposed = false
  let broughtToFront = false
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => {
      launchedUrls.push(url)
      return { url, title: 'External launcher' }
    },
    refreshPageState: async () => ({
      url: 'https://example.com/',
      title: 'External launcher',
    }),
    bringToFront: async () => {
      broughtToFront = true
    },
    getURL: () => 'https://example.com/',
    getTitle: () => 'External launcher',
    isDestroyed: () => disposed,
    dispose: () => {
      disposed = true
    },
  }
  const runtime = new ElectronBrowserRuntime({
    externalBrowserLauncher: {
      launch: async (options = {}) => {
        launchedUrls.push(options.url || '')
        return {
          driver,
          port: 33333,
          userDataDir: '/tmp/profile',
          webSocketDebuggerUrl: 'ws://127.0.0.1:33333/devtools/page/page-id',
          dispose: () => {
            hostDisposed = true
          },
        }
      },
    },
  })

  const state = await runtime.launchExternalBrowserPage('session-1', context)
  await runtime.closeSession('session-1')

  assert.deepEqual(launchedUrls, ['https://example.com/'])
  assert.equal(state.visible, true)
  assert.equal(state.url, 'https://example.com/')
  assert.equal(state.title, 'External launcher')
  assert.equal(state.driverKind, 'external')
  assert.equal(broughtToFront, true)
  assert.equal(disposed, true)
  assert.equal(hostDisposed, true)
})

test('ElectronBrowserRuntime uses the background browser launcher without foreground activation', async () => {
  const launchedUrls: string[] = []
  let manualLauncherCalled = false
  let backgroundHostDisposed = false
  let backgroundDriverDisposed = false
  let broughtToFront = false
  const context = {
    url: 'https://example.com/background',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const backgroundDriver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => {
      launchedUrls.push(url)
      return { url, title: 'Cloak background' }
    },
    refreshPageState: async () => ({
      url: context.url,
      title: 'Cloak background',
    }),
    bringToFront: async () => {
      broughtToFront = true
    },
    getURL: () => context.url,
    getTitle: () => 'Cloak background',
    isDestroyed: () => backgroundDriverDisposed,
    dispose: () => {
      backgroundDriverDisposed = true
    },
  }
  const runtime = new ElectronBrowserRuntime({
    externalBrowserLauncher: {
      launch: async () => {
        manualLauncherCalled = true
        throw new Error('manual external launcher should not handle background browser pages')
      },
    },
    backgroundBrowserLauncher: {
      launch: async (options = {}) => {
        launchedUrls.push(options.url || '')
        return {
          driver: backgroundDriver,
          port: 0,
          userDataDir: '/tmp/cloak-profile',
          webSocketDebuggerUrl: 'cloakbrowser://playwright',
          dispose: () => {
            backgroundHostDisposed = true
          },
        }
      },
    },
  })

  const state = await runtime.launchBackgroundBrowserPage('session-1', context)
  await runtime.closeSession('session-1')

  assert.equal(manualLauncherCalled, false)
  assert.deepEqual(launchedUrls, [context.url])
  assert.equal(state.visible, false)
  assert.equal(state.url, context.url)
  assert.equal(state.title, 'Cloak background')
  assert.equal(state.driverKind, 'external')
  assert.equal(broughtToFront, false)
  assert.equal(backgroundDriverDisposed, true)
  assert.equal(backgroundHostDisposed, true)
})

test('ElectronBrowserRuntime switches external page targets without disposing the browser host', async () => {
  const runtime = new ElectronBrowserRuntime()
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  let oldDisposed = false
  let hostDisposed = false
  let nextBroughtToFront = false
  const nextDriver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'Docs' }),
    refreshPageState: async () => ({
      url: 'https://example.com/docs',
      title: 'Docs',
    }),
    bringToFront: async () => {
      nextBroughtToFront = true
    },
    listPageTargets: async () => [
      {
        id: 'page-1',
        type: 'page' as const,
        url: 'https://example.com/',
        title: 'Example',
        active: false,
      },
      {
        id: 'page-2',
        type: 'page' as const,
        url: 'https://example.com/docs',
        title: 'Docs',
        active: true,
      },
    ],
    getURL: () => 'https://example.com/docs',
    getTitle: () => 'Docs',
    isDestroyed: () => false,
    dispose: () => undefined,
  }
  const oldDriver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'Example' }),
    refreshPageState: async () => ({
      url: 'https://example.com/',
      title: 'Example',
    }),
    bringToFront: async () => undefined,
    switchPageTarget: async (options: { targetId: string }) => {
      assert.deepEqual(options, { targetId: 'page-2' })
      return nextDriver
    },
    getURL: () => 'https://example.com/',
    getTitle: () => 'Example',
    isDestroyed: () => oldDisposed,
    dispose: () => {
      oldDisposed = true
    },
  }

  runtime.attachExternalPageDriver('session-1', oldDriver, {
    disposeHost: () => {
      hostDisposed = true
    },
  })
  const result = await (runtime as any).switchPageTarget('session-1', context, {
    targetId: 'page-2',
  })

  assert.equal(oldDisposed, true)
  assert.equal(hostDisposed, false)
  assert.equal(nextBroughtToFront, true)
  assert.equal(result.activeTargetId, 'page-2')
  assert.equal(result.target.url, 'https://example.com/docs')

  await runtime.closeSession('session-1')
  assert.equal(hostDisposed, true)
})

test('ElectronBrowserRuntime disposes external host when a cached driver is already destroyed', async () => {
  const runtime = new ElectronBrowserRuntime()
  let hostDisposed = false
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/closed',
      title: 'Closed',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/closed',
    getTitle: () => 'Closed',
    isDestroyed: () => true,
  }

  runtime.attachExternalPageDriver('session-1', driver, {
    disposeHost: () => {
      hostDisposed = true
    },
  })

  const state = await runtime.hideSession('session-1')

  assert.equal(hostDisposed, true)
  assert.deepEqual(state, {
    active: false,
    visible: false,
    driverKind: 'webview',
    url: null,
    title: null,
    canGoBack: false,
    canGoForward: false,
  })
})

test('ElectronBrowserRuntime captures screenshots from external page drivers', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-external-shot-'))
  const runtime = new ElectronBrowserRuntime()
  const captureModes: string[] = []
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFeAJ5gQGj4QAAAABJRU5ErkJggg==',
    'base64'
  )
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
      if (script.includes('viewportWidth')) return {
          viewportWidth: 1,
          viewportHeight: 1,
          scrollX: 0,
          scrollY: 0,
          documentWidth: 1,
          documentHeight: 1,
          deviceScaleFactor: 1,
          cursor: null,
          login: {
            requiresLogin: false,
            confidence: 0,
            reason: 'none',
            signals: [],
            passwordInputs: 0,
            usernameInputs: 0,
            loginButtons: 0,
            loginLinks: 0,
            forms: 0,
          },
        } as T

      return true as T
    },
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/',
    getTitle: () => 'External',
    isDestroyed: () => false,
    captureScreenshot: async (options: { mode: 'viewport' | 'full-page' | 'region' }) => {
      captureModes.push(options.mode)
      return {
        bytes: pngBytes,
        capture: {
          mode: options.mode,
          coordinateSpace: 'page-css-px' as const,
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          documentWidth: 1,
          documentHeight: 1,
          viewport: {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
          },
          clipped: false,
        },
      }
    },
  }

  try {
    runtime.attachExternalPageDriver('session-1', driver)
    const artifact = await runtime.captureScreenshot(
      'session-1',
      {
        url: 'https://example.com/',
        workspaceRoot,
      },
      {
        path: 'external.png',
        fullPage: true,
        compareWithPrevious: true,
      }
    )
    const persisted = await readFile(artifact.path)

    assert.deepEqual(captureModes, ['full-page'])
    assert.equal(artifact.url, 'https://example.com/')
    assert.equal(artifact.relativePath, 'external.png')
    assert.equal(artifact.bytes, pngBytes.byteLength)
    assert.equal(artifact.capture?.mode, 'full-page')
    assert.equal(artifact.diff?.reason, 'first-capture')
    assert.deepEqual([...persisted], [...pngBytes])
  } finally {
    runtime.dispose()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('ElectronBrowserRuntime routes keyboard and mouse input to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const calls: Array<{ method: string; options: unknown }> = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
      if (script.includes('__velaros_drag_targets__')) return {
          matched: true,
          url: 'https://example.com/after-input',
          source: {
            matched: true,
            selector: '[data-testid="card"]',
            text: 'Card',
            point: { x: 10, y: 20 },
          },
          target: {
            matched: true,
            selector: '[data-testid="drop-zone"]',
            text: 'Drop',
            point: { x: 120, y: 160 },
          },
          failureReason: null,
          capturedAt: 1,
        } as T

      return true as T
    },
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/after-input',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/after-input',
    getTitle: () => 'External',
    isDestroyed: () => false,
    typeText: async (options: unknown) => {
      calls.push({ method: 'typeText', options })
    },
    pressKey: async (options: unknown) => {
      calls.push({ method: 'pressKey', options })
    },
    moveMouse: async (options: unknown) => {
      calls.push({ method: 'moveMouse', options })
    },
    clickCoordinates: async (options: unknown) => {
      calls.push({ method: 'clickCoordinates', options })
    },
    dragCoordinates: async (options: unknown) => {
      calls.push({ method: 'dragCoordinates', options })
    },
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const typed = await runtime.typeText('session-1', context, { text: 'hello' })
  const pressed = await runtime.pressKey('session-1', context, {
    key: 'Ctrl+a',
    repeat: 2,
  })
  const moved = await runtime.moveMouse('session-1', context, { x: 12.6, y: 34.4 })
  const clicked = await runtime.clickCoordinates('session-1', context, {
    x: 12,
    y: 34,
    button: 'left',
    clickCount: 2,
  })
  const dragged = await (runtime as ElectronBrowserRuntime & {
    dragTargets(
      sessionId: string,
      context: BrowserSiteContext,
      options: {
        source: { css: string }
        target: { css: string }
        steps?: number
      }
    ): Promise<{
      matched: boolean
      startX: number
      startY: number
      endX: number
      endY: number
      steps: number
    }>
  }).dragTargets('session-1', context, {
    source: { css: '[data-testid="card"]' },
    target: { css: '[data-testid="drop-zone"]' },
    steps: 4,
  })

  assert.deepEqual(calls.map((call) => call.method), [
    'typeText',
    'pressKey',
    'moveMouse',
    'clickCoordinates',
    'dragCoordinates',
  ])
  assert.equal(typed.textLength, 5)
  assert.equal(pressed.key, 'Ctrl+a')
  assert.equal(pressed.repeat, 2)
  assert.deepEqual(calls[1]?.options, {
    key: 'a',
    repeat: 2,
    modifiers: ['control'],
  })
  assert.equal(moved.x, 13)
  assert.equal(moved.y, 34)
  assert.equal(clicked.clickCount, 2)
  assert.equal(clicked.url, 'https://example.com/after-input')
  assert.deepEqual(calls[4]?.options, {
    startX: 10,
    startY: 20,
    endX: 120,
    endY: 160,
    steps: 4,
  })
  assert.equal(dragged.matched, true)
  assert.equal(dragged.startX, 10)
  assert.equal(dragged.endY, 160)
})

test('ElectronBrowserRuntime routes script-backed page helpers to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const scripts: string[] = []
  const results: unknown[] = [
    {
      url: 'https://example.com/external',
      scrollX: 0,
      scrollY: 80,
      maxScrollX: 0,
      maxScrollY: 1200,
      viewportWidth: 1280,
      viewportHeight: 720,
      capturedAt: 1,
    },
    {
      url: 'https://example.com/external',
      selector: '.item',
      selectorError: null,
      count: 0,
      limit: 5,
      elements: [],
      capturedAt: 2,
    },
    {
      items: [],
      truncated: false,
    },
    {
      links: [],
      iframes: [],
      mediaCount: 3,
      truncated: false,
    },
    {
      url: 'https://example.com/external',
      selector: '.ready',
      matched: true,
      visible: true,
      count: 1,
      elapsedMs: 4,
      target: null,
      capturedAt: 3,
    },
    {
      url: 'https://example.com/external',
      localStorage: [],
      sessionStorage: [],
      capturedAt: 4,
    },
    {
      url: 'https://example.com/external',
      ok: true,
      mode: 'expression',
      result: 42,
      resultText: '42',
      resultTruncated: false,
      error: null,
      durationMs: 1,
      capturedAt: 5,
    },
  ]
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script: string): Promise<T> => {
      scripts.push(script)
      return results.shift() as T
    },
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/external',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/external',
    getTitle: () => 'External',
    isDestroyed: () => false,
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)

  const scrolled = await runtime.scrollPage('session-1', context, { y: 80 })
  const queried = await runtime.queryElements('session-1', context, { selector: '.item', limit: 5 })
  const media = await runtime.listMediaSources('session-1', context, { limit: 5 })
  const resources = await runtime.listPageResources('session-1', context, { limit: 5 })
  const waited = await runtime.waitForSelector('session-1', context, { selector: '.ready' })
  const storage = await runtime.readPageStorage('session-1', context, {
    includeLocalStorage: true,
  })
  const evaluated = await runtime.evaluateScript('session-1', context, {
    script: '21 * 2',
  })

  assert.equal(scripts.length, 7)
  assert.equal(scrolled.scrollY, 80)
  assert.equal(queried.selector, '.item')
  assert.equal(media.url, 'https://example.com/external')
  assert.equal(resources.mediaCount, 3)
  assert.equal(waited.matched, true)
  assert.deepEqual(storage.localStorage, [])
  assert.equal(evaluated.result, 42)
})

test('ElectronBrowserRuntime reads external browser cookies through the driver cookie jar', async () => {
  const runtime = new ElectronBrowserRuntime()
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> =>
      ({
        url: 'https://example.com/account',
        localStorage: [],
        sessionStorage: [],
        cookies: [{ name: 'visible', value: 'js-cookie', valueTruncated: false }],
        capturedAt: 1_700_000_000_000,
      }) as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/account',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/account',
    getTitle: () => 'External',
    isDestroyed: () => false,
    readCookies: async () => [
      {
        name: 'session',
        value: 'secret',
        domain: 'example.com',
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ],
  }
  runtime.attachExternalPageDriver('session-1', driver)

  const storage = await runtime.readPageStorage(
    'session-1',
    {
      url: 'https://example.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { includeCookies: true, limit: 10, maxValueChars: 100 }
  )

  assert.equal(storage.url, 'https://example.com/account')
  assert.deepEqual(storage.cookies, [
    {
      name: 'session',
      value: 'secret',
      valueTruncated: false,
      details: {
        domain: 'example.com',
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    },
  ])
})

test('ElectronBrowserRuntime forwards all-cookie scope to external browser drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const readCookieOptions: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> =>
      ({
        url: 'https://example.com/account',
        localStorage: [],
        sessionStorage: [],
        cookies: [{ name: 'visible', value: 'js-cookie', valueTruncated: false }],
        capturedAt: 1_700_000_000_000,
      }) as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/account',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/account',
    getTitle: () => 'External',
    isDestroyed: () => false,
    readCookies: async (options?: unknown) => {
      readCookieOptions.push(options)
      return [
        {
          name: 'session',
          value: 'secret',
          domain: 'example.com',
          path: '/',
        },
      ]
    },
  }
  runtime.attachExternalPageDriver('session-1', driver)

  await runtime.readPageStorage(
    'session-1',
    {
      url: 'https://example.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { includeCookies: true, cookieScope: 'all', limit: 10, maxValueChars: 100 }
  )

  assert.deepEqual(readCookieOptions, [{ scope: 'all' }])
})

test('ElectronBrowserRuntime augments external storage reads with all frame origins', async () => {
  const runtime = new ElectronBrowserRuntime()
  const storageOriginReads: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> =>
      ({
        url: 'https://example.com/account',
        localStorage: [],
        sessionStorage: [],
        capturedAt: 1_700_000_000_000,
      }) as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/account',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/account',
    getTitle: () => 'External',
    isDestroyed: () => false,
    readStorageOrigins: async (options: unknown) => {
      storageOriginReads.push(options)
      return [
        {
          origin: 'https://example.com',
          localStorage: [{ name: 'theme', value: 'dark', valueTruncated: false }],
          sessionStorage: [],
        },
        {
          origin: 'https://cdn.example.net',
          localStorage: [{ name: 'token', value: 'abcd', valueTruncated: true }],
          sessionStorage: [],
        },
      ]
    },
  }
  runtime.attachExternalPageDriver('session-1', driver)

  const storage = await runtime.readPageStorage(
    'session-1',
    {
      url: 'https://example.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    {
      includeLocalStorage: true,
      includeSessionStorage: false,
      storageScope: 'all-origins',
      limit: 10,
      maxValueChars: 4,
    }
  )

  assert.deepEqual(storageOriginReads, [
    {
      includeLocalStorage: true,
      includeSessionStorage: false,
      limit: 10,
      maxValueChars: 4,
    },
  ])
  assert.deepEqual(storage.origins, [
    {
      origin: 'https://example.com',
      localStorage: [{ name: 'theme', value: 'dark', valueTruncated: false }],
      sessionStorage: [],
    },
    {
      origin: 'https://cdn.example.net',
      localStorage: [{ name: 'token', value: 'abcd', valueTruncated: true }],
      sessionStorage: [],
    },
  ])
})

test('ElectronBrowserRuntime routes pending event broker operations to external page sessions', async () => {
  const runtime = new ElectronBrowserRuntime()
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/external',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/external',
    getTitle: () => 'External',
    isDestroyed: () => false,
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const pending = await runtime.listPendingEvents('session-1', context)

  assert.deepEqual(pending.pending, [])
  await assert.rejects(
    () => runtime.handleDialog('session-1', context, { accept: true }),
    /没有找到待处理的 JS 弹窗事件/
  )
  await assert.rejects(
    () => runtime.handleDownload('session-1', context, { action: 'cancel' }),
    /没有找到待处理的下载事件/
  )
  await assert.rejects(
    () => runtime.handlePermission('session-1', context, { grant: false }),
    /没有找到待处理的权限请求事件/
  )
})

test('ElectronBrowserRuntime registers external driver downloads as pending events', async () => {
  const runtime = new ElectronBrowserRuntime()
  type ExternalDownloadListener = (event: {
    url: string | null
    item: {
      getFilename(): string
      getMimeType(): string
      getTotalBytes(): number
      getReceivedBytes(): number
      getSavePath(): string
      pause(): void
      cancel(): void
      setSavePath(path: string): void
      resume(): void
      once(event: 'done', listener: (_event: unknown, state: string) => void): unknown
    }
  }) => void
  const downloadListeners: ExternalDownloadListener[] = []
  const item = {
    paused: false,
    cancelled: false,
    resumed: false,
    savePath: '',
    getFilename: () => 'report.pdf',
    getMimeType: () => 'application/pdf',
    getTotalBytes: () => 42,
    getReceivedBytes: () => 7,
    getSavePath: () => item.savePath,
    pause: () => {
      item.paused = true
    },
    cancel: () => {
      item.cancelled = true
    },
    setSavePath: (path: string) => {
      item.savePath = path
    },
    resume: () => {
      item.resumed = true
    },
    once: () => item,
  }
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/downloads',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/downloads',
    getTitle: () => 'External',
    isDestroyed: () => false,
    onDownload: (listener: ExternalDownloadListener) => {
      downloadListeners.push(listener)
      return () => {
        const index = downloadListeners.indexOf(listener)
        if (index >= 0) {
          downloadListeners.splice(index, 1)
        }
      }
    },
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  assert.equal(downloadListeners.length, 1)
  const emitDownload = downloadListeners[0]!
  emitDownload({
    url: 'https://example.com/report.pdf',
    item,
  })

  const pending = await runtime.listPendingEvents('session-1', context)

  assert.equal(item.paused, true)
  assert.equal(pending.pending.length, 1)
  assert.equal(pending.pending[0]?.kind, 'download')
  assert.equal(pending.pending[0]?.details.filename, 'report.pdf')
  assert.equal(pending.pending[0]?.details.receivedBytes, 7)

  const handled = await runtime.handleDownload('session-1', context, {
    action: 'accept',
    savePath: 'downloads/report.pdf',
  })

  assert.equal(handled.action, 'accept')
  assert.equal(handled.savePath, '/tmp/browser-workspace/downloads/report.pdf')
  assert.equal(item.savePath, '/tmp/browser-workspace/downloads/report.pdf')
  assert.equal(item.resumed, true)
  assert.equal(item.cancelled, false)
})

test('ElectronBrowserRuntime routes viewport changes to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const viewportCalls: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/viewport',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/viewport',
    getTitle: () => 'External',
    isDestroyed: () => false,
    setViewport: async (options: unknown) => {
      viewportCalls.push(options)
    },
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await runtime.setViewport('session-1', context, {
    width: 1024.4,
    height: 768.2,
  })

  assert.deepEqual(viewportCalls, [{ width: 1024, height: 768 }])
  assert.equal(result.url, 'https://example.com/viewport')
  assert.equal(result.width, 1024)
  assert.equal(result.height, 768)
})

test('ElectronBrowserRuntime routes page zoom changes to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const zoomCalls: number[] = []
  let zoomFactor = 1.1
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/zoom',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/zoom',
    getTitle: () => 'External',
    isDestroyed: () => false,
    getPageZoomFactor: () => zoomFactor,
    setPageZoomFactor: async (nextZoomFactor: number) => {
      zoomCalls.push(nextZoomFactor)
      zoomFactor = nextZoomFactor
    },
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await runtime.setPageZoom('session-1', context, {
    action: 'in',
    step: 0.2,
  })

  assert.deepEqual(zoomCalls, [1.3])
  assert.equal(result.url, 'https://example.com/zoom')
  assert.equal(result.previousZoomFactor, 1.1)
  assert.equal(result.zoomFactor, 1.3)
})

test('ElectronBrowserRuntime routes network control to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const networkCalls: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/network',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/network',
    getTitle: () => 'External',
    isDestroyed: () => false,
    configureNetwork: async (options: unknown) => {
      networkCalls.push(options)
      return {
        offline: true,
        extraHTTPHeaders: {
          'X-Test-Run': 'browser-agent',
        },
        blockedURLPatterns: ['*://*/analytics/*'],
        blockedResourceTypes: ['Script'],
        mockResponses: [
          {
            urlPattern: '*://*/api/users',
            status: 200,
            contentType: 'application/json',
            body: '{"users":[]}',
            headers: {
              'X-Mocked': 'yes',
            },
          },
        ],
      }
    },
  }
  const context: BrowserSiteContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await runtime.configureNetwork('session-1', context, {
    offline: true,
    extraHTTPHeaders: {
      'X-Test-Run': 'browser-agent',
    },
    blockedURLPatterns: ['*://*/analytics/*'],
    blockedResourceTypes: ['script'],
    mockResponses: [
      {
        urlPattern: '*://*/api/users',
        status: 200,
        contentType: 'application/json',
        body: '{"users":[]}',
        headers: {
          'X-Mocked': 'yes',
        },
      },
    ],
  })

  assert.deepEqual(networkCalls, [
    {
      offline: true,
      extraHTTPHeaders: {
        'X-Test-Run': 'browser-agent',
      },
      blockedURLPatterns: ['*://*/analytics/*'],
      blockedResourceTypes: ['script'],
      mockResponses: [
        {
          urlPattern: '*://*/api/users',
          status: 200,
          contentType: 'application/json',
          body: '{"users":[]}',
          headers: {
            'X-Mocked': 'yes',
          },
        },
      ],
    },
  ])
  assert.equal(result.url, 'https://example.com/network')
  assert.equal(result.offline, true)
  assert.deepEqual(result.extraHTTPHeaders, {
    'X-Test-Run': 'browser-agent',
  })
  assert.deepEqual(result.blockedURLPatterns, ['*://*/analytics/*'])
  assert.deepEqual(result.blockedResourceTypes, ['Script'])
  assert.deepEqual(result.mockResponses, [
    {
      urlPattern: '*://*/api/users',
      status: 200,
      contentType: 'application/json',
      body: '{"users":[]}',
      headers: {
        'X-Mocked': 'yes',
      },
    },
  ])
})

test('ElectronBrowserRuntime reads network response bodies from external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const bodyReads: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/network',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/network',
    getTitle: () => 'External',
    isDestroyed: () => false,
    readNetworkResponseBody: async (options: unknown) => {
      bodyReads.push(options)
      return {
        requestId: 'ok-1',
        body: '{"ok"',
        base64Encoded: false,
        bodyLength: 11,
        returnedChars: 5,
        bodyTruncated: true,
      }
    },
  }
  const context: BrowserSiteContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await (runtime as any).readNetworkResponseBody('session-1', context, {
    requestId: 'ok-1',
    maxChars: 5,
  })

  assert.deepEqual(bodyReads, [
    {
      requestId: 'ok-1',
      maxChars: 5,
    },
  ])
  assert.equal(result.url, 'https://example.com/network')
  assert.equal(result.requestId, 'ok-1')
  assert.equal(result.body, '{"ok"')
  assert.equal(result.base64Encoded, false)
  assert.equal(result.bodyLength, 11)
  assert.equal(result.returnedChars, 5)
  assert.equal(result.bodyTruncated, true)
  assert.equal(result.capturedAt > 0, true)
})

test('ElectronBrowserRuntime reads network request details from external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const detailReads: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/network',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/network',
    getTitle: () => 'External',
    isDestroyed: () => false,
    readNetworkRequestDetails: async (options: unknown) => {
      detailReads.push(options)
      return {
        requestId: 'api-1',
        request: {
          method: 'POST',
          url: 'https://example.com/api/profile',
          headers: { 'Content-Type': 'application/json' },
          postData: '{"name":"Ada"}',
          resourceType: 'Fetch',
          timestamp: 10,
          wallTime: 1_700_000_000.5,
        },
        response: {
          status: 201,
          statusText: 'Created',
          headers: { 'Content-Type': 'application/json' },
          mimeType: 'application/json',
          protocol: 'h2',
          fromDiskCache: false,
          fromServiceWorker: true,
          encodedDataLength: 456,
          remoteIPAddress: '203.0.113.10',
          remotePort: 443,
          timing: { requestTime: 10, receiveHeadersEnd: 42.5 },
        },
        failure: null,
        durationMs: 200,
        responseBody: {
          body: '{"ok"',
          base64Encoded: false,
          bodyLength: 11,
          returnedChars: 5,
          bodyTruncated: true,
        },
      }
    },
  }
  const context: BrowserSiteContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await (runtime as any).readNetworkRequestDetails('session-1', context, {
    requestId: 'api-1',
    includeResponseBody: true,
    maxBodyChars: 5,
  })

  assert.deepEqual(detailReads, [
    {
      requestId: 'api-1',
      includeResponseBody: true,
      maxBodyChars: 5,
    },
  ])
  assert.equal(result.url, 'https://example.com/network')
  assert.equal(result.requestId, 'api-1')
  assert.equal(result.request.method, 'POST')
  assert.equal(result.response?.status, 201)
  assert.equal(result.responseBody?.body, '{"ok"')
  assert.equal(result.capturedAt > 0, true)
})

test('ElectronBrowserRuntime waits for network idle on webview page waits', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const waitCalls: Array<{ idleMs?: number; maxWaitMs?: number }> = []
  const context: BrowserSiteContext = {
    url: 'https://example.com/app',
    workspaceRoot: '/tmp/browser-workspace',
  }

  internals.sessionManager.attachWebContents('session-1', webContents as any)
  internals.pageWaiter.waitForNetworkIdle = async (targetWebContents, idleMs, maxWaitMs) => {
    assert.equal(targetWebContents, webContents)
    waitCalls.push({ idleMs, maxWaitMs })
  }
  webContents.executeJavaScript = async (script?: string) => {
    assert.match(String(script), /networkidle/)
    return {
      url: 'https://example.com/app',
      loadState: 'complete',
      requestedLoadState: 'networkidle',
      urlPattern: null,
      functionExpression: null,
      functionResult: null,
      text: null,
      matched: true,
      durationMs: 0,
      timeoutMs: 1000,
      elapsedMs: 25,
      timedOut: false,
      capturedAt: 1,
    }
  }

  const result = await (runtime as any).waitForPage('session-1', context, {
    loadState: 'networkidle',
    timeoutMs: 1000,
  })

  assert.deepEqual(waitCalls, [{ idleMs: 500, maxWaitMs: 1000 }])
  assert.equal(result.requestedLoadState, 'networkidle')
  assert.equal(result.timedOut, false)
})

test('ElectronBrowserRuntime waits for network idle through external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const calls: string[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(script?: string): Promise<T> => {
      calls.push(`script:${String(script).includes('networkidle')}`)
      return {
        url: 'https://example.com/app',
        loadState: 'complete',
        requestedLoadState: 'networkidle',
        urlPattern: null,
        functionExpression: null,
        functionResult: null,
        text: null,
        matched: true,
        durationMs: 0,
        timeoutMs: 1000,
        elapsedMs: 25,
        timedOut: false,
        capturedAt: 1,
      } as T
    },
    waitForNetworkIdle: async (options: unknown) => {
      calls.push(JSON.stringify(options))
    },
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/app',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/app',
    getTitle: () => 'External',
    isDestroyed: () => false,
  }
  const context: BrowserSiteContext = {
    url: 'https://example.com/app',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await (runtime as any).waitForPage('session-1', context, {
    loadState: 'networkidle',
    timeoutMs: 1000,
  })

  assert.deepEqual(calls, [
    JSON.stringify({ idleMs: 500, timeoutMs: 1000 }),
    'script:true',
  ])
  assert.equal(result.requestedLoadState, 'networkidle')
  assert.equal(result.timedOut, false)
})

test('ElectronBrowserRuntime routes emulation control to external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const emulationCalls: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/emulation',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/emulation',
    getTitle: () => 'External',
    isDestroyed: () => false,
    configureEmulation: async (options: unknown) => {
      emulationCalls.push(options)
      return {
        colorScheme: 'dark' as const,
        reducedMotion: 'reduce' as const,
        timezoneId: 'Asia/Shanghai',
        locale: 'zh-CN',
        geolocation: {
          latitude: 31.2304,
          longitude: 121.4737,
          accuracy: 12,
        },
        cpuThrottlingRate: 1,
        networkThrottling: 'none' as const,
      }
    },
  }
  const context: BrowserSiteContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await runtime.configureEmulation('session-1', context, {
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    geolocation: {
      latitude: 31.2304,
      longitude: 121.4737,
      accuracy: 12,
    },
  })

  assert.deepEqual(emulationCalls, [
    {
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      timezoneId: 'Asia/Shanghai',
      locale: 'zh-CN',
      geolocation: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
    },
  ])
  assert.equal(result.url, 'https://example.com/emulation')
  assert.equal(result.colorScheme, 'dark')
  assert.equal(result.reducedMotion, 'reduce')
  assert.equal(result.timezoneId, 'Asia/Shanghai')
  assert.equal(result.locale, 'zh-CN')
  assert.deepEqual(result.geolocation, {
    latitude: 31.2304,
    longitude: 121.4737,
    accuracy: 12,
  })
})

test('ElectronBrowserRuntime reads diagnostics from external page sessions', async () => {
  const runtime = new ElectronBrowserRuntime()
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/diagnostics',
      title: 'External Diagnostics',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/diagnostics',
    getTitle: () => 'External Diagnostics',
    isDestroyed: () => false,
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const diagnostics = await runtime.getPageDiagnostics(
    'session-1',
    {
      url: 'https://example.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { clear: true }
  )

  assert.equal(diagnostics.url, 'https://example.com/diagnostics')
  assert.equal(diagnostics.title, 'External Diagnostics')
  assert.deepEqual(diagnostics.entries, [])
})

test('ElectronBrowserRuntime reads external driver diagnostics', async () => {
  const runtime = new ElectronBrowserRuntime()
  const diagnosticEntries = [
    {
      kind: 'console' as const,
      level: 'error' as const,
      message: 'external console error',
      url: 'https://example.com/app.js',
      line: 3,
      column: 9,
      code: null,
      capturedAt: 1_700_000_000_000,
    },
    {
      kind: 'network' as const,
      level: 'warning' as const,
      message: 'GET 404 https://api.example.com/users',
      url: 'https://api.example.com/users',
      line: null,
      column: null,
      code: 404,
      capturedAt: 1_700_000_000_001,
      details: {
        resourceType: 'Fetch',
        status: 404,
      },
    },
    {
      kind: 'network' as const,
      level: 'error' as const,
      message: 'Script request failed: net::ERR_BLOCKED_BY_CLIENT',
      url: 'https://cdn.example.net/app.js',
      line: null,
      column: null,
      code: null,
      capturedAt: 1_700_000_000_002,
      details: {
        resourceType: 'Script',
        errorText: 'net::ERR_BLOCKED_BY_CLIENT',
      },
    },
  ]
  const diagnosticReads: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/diagnostics',
      title: 'External Diagnostics',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/diagnostics',
    getTitle: () => 'External Diagnostics',
    isDestroyed: () => false,
    readDiagnostics: (options: unknown) => {
      diagnosticReads.push(options)
      return diagnosticEntries
    },
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const diagnostics = await runtime.getPageDiagnostics(
    'session-1',
    {
      url: 'https://example.com/',
      workspaceRoot: '/tmp/browser-workspace',
    },
    { limit: 2, clear: true }
  )

  assert.deepEqual(diagnosticReads, [{ limit: 2, clear: true }])
  assert.equal(diagnostics.url, 'https://example.com/diagnostics')
  assert.equal(diagnostics.entries.length, 3)
  assert.equal(diagnostics.entries[0]?.message, 'external console error')
  assert.deepEqual(diagnostics.summary, {
    total: 3,
    byLevel: {
      error: 2,
      warning: 1,
    },
    byKind: {
      console: 1,
      network: 2,
    },
    byOrigin: {
      'https://api.example.com': 1,
      'https://cdn.example.net': 1,
      'https://example.com': 1,
    },
    byStatus: {
      '404': 1,
    },
    byResourceType: {
      Fetch: 1,
      Script: 1,
    },
  })
})

test('ElectronBrowserRuntime uploads files through external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const fileInputCalls: unknown[] = []
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> =>
      ({
        matched: true,
        selector: 'input[type="file"]',
      }) as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/upload',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/upload',
    getTitle: () => 'External',
    isDestroyed: () => false,
    setFileInputFiles: async (options: unknown) => {
      fileInputCalls.push(options)
      return true
    },
  }
  const context = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }

  runtime.attachExternalPageDriver('session-1', driver)
  const result = await runtime.uploadFile('session-1', context, {
    target: {
      css: 'input[type="file"]',
      role: null,
      text: null,
      name: null,
      attributes: {},
    },
    filePath: 'uploads/document.txt',
  })

  assert.deepEqual(fileInputCalls, [
    {
      selector: 'input[type="file"]',
      files: ['/tmp/browser-workspace/uploads/document.txt'],
    },
  ])
  assert.equal(result.matched, true)
  assert.equal(result.selector, 'input[type="file"]')
  assert.deepEqual(result.files, ['/tmp/browser-workspace/uploads/document.txt'])
})

test('ElectronBrowserRuntime exports PDFs through external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-pdf-'))
  const printCalls: unknown[] = []
  const pdfBytes = Buffer.from('%PDF-1.4 external')
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/pdf',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/pdf',
    getTitle: () => 'External',
    isDestroyed: () => false,
    printToPdf: async (options: unknown) => {
      printCalls.push(options)
      return pdfBytes
    },
  }

  try {
    runtime.attachExternalPageDriver('session-1', driver)
    const artifact = await runtime.exportPagePdf(
      'session-1',
      {
        url: 'https://example.com/',
        workspaceRoot,
      },
      {
        savePath: 'exports/external.pdf',
        printBackground: false,
      }
    )
    const persisted = await readFile(artifact.path)

    assert.deepEqual(printCalls, [{ printBackground: false }])
    assert.equal(artifact.url, 'https://example.com/pdf')
    assert.equal(artifact.relativePath, 'exports/external.pdf')
    assert.equal(artifact.bytes, pdfBytes.byteLength)
    assert.deepEqual([...persisted], [...pdfBytes])
  } finally {
    runtime.dispose()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('ElectronBrowserRuntime fetches resources through external page drivers', async () => {
  const runtime = new ElectronBrowserRuntime()
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-fetch-'))
  const fetchCalls: unknown[] = []
  const resourceBytes = Buffer.from('external resource')
  const driver = {
    kind: 'external' as const,
    executeJavaScript: async <T = unknown>(): Promise<T> => true as T,
    navigateTo: async (url: string) => ({ url, title: 'External' }),
    refreshPageState: async () => ({
      url: 'https://example.com/fetch',
      title: 'External',
    }),
    bringToFront: async () => undefined,
    getURL: () => 'https://example.com/fetch',
    getTitle: () => 'External',
    isDestroyed: () => false,
    fetchResource: async (options: unknown) => {
      fetchCalls.push(options)
      return {
        ok: true,
        status: 200,
        mimeType: 'text/plain',
        bytes: resourceBytes,
      }
    },
  }

  try {
    runtime.attachExternalPageDriver('session-1', driver)
    const artifact = await runtime.fetchResource(
      'session-1',
      {
        url: 'https://example.com/',
        workspaceRoot,
      },
      {
        url: 'https://cdn.example.com/file.txt',
        savePath: 'downloads/file.txt',
      }
    )
    const persisted = await readFile(artifact.path)

    assert.deepEqual(fetchCalls, [
      {
        url: 'https://cdn.example.com/file.txt',
        referer: 'https://example.com/fetch',
      },
    ])
    assert.equal(artifact.url, 'https://cdn.example.com/file.txt')
    assert.equal(artifact.relativePath, 'downloads/file.txt')
    assert.equal(artifact.mimeType, 'text/plain')
    assert.equal(artifact.status, 200)
    assert.deepEqual([...persisted], [...resourceBytes])
  } finally {
    runtime.dispose()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
