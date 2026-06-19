/**
 * @test-meta
 * title: 浏览器 WYSIWYG 工具
 * summary: 所见即所得提取工具组的路由与执行。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { browserTools } from '@velaros/browser-tools'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserEvaluateScriptOptions,
  BrowserExportPagePdfOptions,
  BrowserFetchResourceOptions,
  BrowserListMediaSourcesOptions,
  BrowserListPageResourcesOptions,
  BrowserMoveMouseOptions,
  BrowserPressKeyOptions,
  BrowserTypeTextOptions,
  BrowserWaitForSelectorOptions,
} from '@velaros/core/types'

import type { ToolContext } from '../../../main/tools/ToolTypes'

function createWysiwygHarness() {
  const fetchedResources: BrowserFetchResourceOptions[] = []
  const listedMedia: BrowserListMediaSourcesOptions[] = []
  const listedResources: BrowserListPageResourcesOptions[] = []
  const screenshots: BrowserCaptureScreenshotOptions[] = []
  const pdfExports: BrowserExportPagePdfOptions[] = []
  const evaluatedScripts: Array<{ script: string }> = []
  const writtenArtifacts: Array<{ kind: string; format: string; content: string }> = []

  const ctx = {
    abortSignal: new AbortController().signal,
    browser: {
      isActive: () => true,
      getContext: () => ({
        url: 'https://example.com/article',
        workspaceRoot: '/tmp/browser-workspace',
      }),
      enterSite: async (url: string) => ({ url, workspaceRoot: '/tmp/browser-workspace' }),
      leaveSite: async () => {},
      showPage: async () => ({
        active: true,
        visible: true,
        driverKind: 'webview',
        url: 'https://example.com/article',
        title: 'Article',
        canGoBack: false,
        canGoForward: false,
      }),
      hidePage: async () => ({
        active: true,
        visible: false,
        driverKind: 'webview',
        url: 'https://example.com/article',
        title: 'Article',
        canGoBack: false,
        canGoForward: false,
      }),
      inspectPage: async () => ({
        url: 'https://example.com/article',
        title: 'Article',
        metaDescription: null,
        text: 'Hello world',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [],
        formFields: [],
        capturedAt: Date.now(),
      }),
      captureScreenshot: async (options?: BrowserCaptureScreenshotOptions) => {
        screenshots.push(options ?? {})
        return {
          url: 'https://example.com/article',
          path: '/tmp/browser-workspace/shot.png',
          relativePath: options?.path ?? 'shot.png',
          width: 800,
          height: 600,
          bytes: 100,
          capturedAt: Date.now(),
        }
      },
      performTargetAction: async () => ({
        action: 'click',
        matched: false,
        url: 'https://example.com/article',
        selector: null,
        text: null,
        capturedAt: Date.now(),
      }),
      navigatePage: async () => ({
        action: 'reload',
        navigated: true,
        url: 'https://example.com/article',
        title: 'Article',
        canGoBack: false,
        canGoForward: false,
        capturedAt: Date.now(),
      }),
      scrollPage: async () => ({
        url: 'https://example.com/article',
        scrollX: 0,
        scrollY: 0,
        maxScrollX: 0,
        maxScrollY: 0,
        viewportWidth: 1365,
        viewportHeight: 768,
        capturedAt: Date.now(),
      }),
      queryElements: async () => ({
        url: 'https://example.com/article',
        selector: 'article',
        selectorError: null,
        count: 0,
        limit: 50,
        elements: [],
        capturedAt: Date.now(),
      }),
      getPageDiagnostics: async () => ({
        url: 'https://example.com/article',
        title: 'Article',
        entries: [],
        capturedAt: Date.now(),
      }),
      typeText: async (options: BrowserTypeTextOptions) => ({
        url: 'https://example.com/article',
        textLength: options.text.length,
        capturedAt: Date.now(),
      }),
      pressKey: async (options: BrowserPressKeyOptions) => ({
        url: 'https://example.com/article',
        key: options.key,
        repeat: options.repeat ?? 1,
        capturedAt: Date.now(),
      }),
      moveMouse: async (options: BrowserMoveMouseOptions) => ({
        url: 'https://example.com/article',
        x: options.x,
        y: options.y,
        capturedAt: Date.now(),
      }),
      clickCoordinates: async (options: BrowserClickCoordinatesOptions) => ({
        url: 'https://example.com/article',
        x: options.x,
        y: options.y,
        button: options.button ?? 'left',
        clickCount: options.clickCount ?? 1,
        capturedAt: Date.now(),
      }),
      waitForSelector: async (options: BrowserWaitForSelectorOptions) => ({
        url: 'https://example.com/article',
        selector: options.selector,
        matched: true,
        visible: options.visible ?? true,
        count: 1,
        elapsedMs: 1,
        target: null,
        capturedAt: Date.now(),
      }),
      setViewport: async () => ({
        url: 'https://example.com/article',
        width: 1365,
        height: 768,
        capturedAt: Date.now(),
      }),
      setPageZoom: async () => ({
        url: 'https://example.com/article',
        zoomFactor: 1,
        previousZoomFactor: 1,
        capturedAt: Date.now(),
      }),
      listPendingEvents: async () => ({ pending: [], capturedAt: Date.now() }),
      handleDialog: async () => ({
        handled: true,
        eventId: '1',
        accept: true,
        promptText: '',
      }),
      handleDownload: async () => ({
        handled: true,
        eventId: '1',
        action: 'accept',
        savePath: null,
        state: null,
      }),
      handlePermission: async () => ({ handled: true, eventId: '1', granted: true, capturedAt: Date.now() }),
      uploadFile: async () => ({ matched: true, selector: 'input', files: [], capturedAt: Date.now() }),
      fetchResource: async (options: BrowserFetchResourceOptions) => {
        fetchedResources.push(options)
        return {
          url: options.url,
          path: `/tmp/browser-workspace/${options.savePath}`,
          relativePath: options.savePath,
          mimeType: 'image/jpeg',
          bytes: 128,
          status: 200,
          capturedAt: Date.now(),
        }
      },
      listMediaSources: async (options: BrowserListMediaSourcesOptions = {}) => {
        listedMedia.push(options)
        return {
          url: 'https://example.com/article',
          items: [{ kind: 'image', url: 'https://example.com/a.jpg', fetchable: true, tagName: 'img', attribute: 'src', alt: null, width: 100, height: 100 }],
          truncated: false,
          capturedAt: Date.now(),
        }
      },
      listPageResources: async (options: BrowserListPageResourcesOptions = {}) => {
        listedResources.push(options)
        return {
          url: 'https://example.com/article',
          links: [
            { text: 'Home', href: 'https://example.com/' },
            { text: 'CDN', href: 'https://cdn.example.net/app.js' },
          ],
          iframes: [{ src: 'https://accounts.example.org/login', title: 'Login', sandbox: null }],
          resourceOrigins: {
            pageOrigin: 'https://example.com',
            sameOrigin: ['https://example.com'],
            crossOrigin: ['https://accounts.example.org', 'https://cdn.example.net'],
            totalUniqueOrigins: 3,
          },
          mediaCount: 3,
          truncated: false,
          capturedAt: Date.now(),
        }
      },
      exportPagePdf: async (options: BrowserExportPagePdfOptions = {}) => {
        pdfExports.push(options)
        return {
          url: 'https://example.com/article',
          path: '/tmp/browser-workspace/artifacts/exports/page.pdf',
          relativePath: options.savePath ?? 'artifacts/exports/page.pdf',
          bytes: 4096,
          capturedAt: Date.now(),
        }
      },
      readPageStorage: async () => ({
        url: 'https://example.com/article',
        localStorage: [],
        sessionStorage: [],
        cookies: [],
        capturedAt: Date.now(),
      }),
      evaluateScript: async (options: BrowserEvaluateScriptOptions) => {
        evaluatedScripts.push({ script: options.script })
        const base = {
          url: 'https://example.com/article',
          ok: true,
          mode: options.mode ?? 'expression',
          error: undefined,
          durationMs: 1,
          capturedAt: Date.now(),
        }
        if (options.script.includes('headers')) {
          const result = { headers: ['A'], rows: [['1']], rowCount: 1 }
          return {
            ...base,
            ...result,
            result,
            resultText: JSON.stringify(result),
            resultTruncated: false,
          }
        }
        const result = {
          format: 'markdown',
          content: '# Title\n\nBody text',
          truncated: false,
        }
        return {
          ...base,
          ...result,
          result,
          resultText: JSON.stringify(result),
          resultTruncated: false,
        }
      },
      getPageState: async () => ({
        url: 'https://example.com/article',
        title: 'Article',
        loadState: 'loaded',
        lastNavigationError: null,
      }),
      listFiles: async () => [],
      readFile: async (path: string) => ({
        path,
        content: '{}',
        totalLines: 1,
        startLine: 1,
        endLine: 1,
        totalChars: 2,
        returnedChars: 2,
        truncated: false,
      }),
      writeFile: async () => ({
        path: 'notes/x.txt',
        created: true,
        changed: true,
        bytes: 1,
      }),
    },
  } as unknown as ToolContext

  return {
    ctx,
    fetchedResources,
    listedMedia,
    listedResources,
    screenshots,
    pdfExports,
    evaluatedScripts,
    writtenArtifacts,
  }
}

test('browser_fetch_resource forwards url and savePath', async () => {
  const { ctx, fetchedResources } = createWysiwygHarness()
  const result = await browserTools.browser_fetch_resource.execute(
    { url: 'https://example.com/a.jpg', savePath: 'downloads/a.jpg' },
    ctx
  ) as { relativePath: string }
  assert.equal(fetchedResources.length, 1)
  assert.equal(fetchedResources[0]?.savePath, 'downloads/a.jpg')
  assert.equal(result.relativePath, 'downloads/a.jpg')
})

test('browser_list_page_resources returns link inventory', async () => {
  const { ctx, listedResources } = createWysiwygHarness()
  const result = await browserTools.browser_list_page_resources.execute({ limit: 40 }, ctx) as {
    links: unknown[]
    resourceOrigins?: {
      pageOrigin: string
      sameOrigin: string[]
      crossOrigin: string[]
      totalUniqueOrigins: number
    }
    mediaCount: number
  }
  assert.equal(listedResources.length, 1)
  assert.equal(result.links.length, 2)
  assert.deepEqual(result.resourceOrigins, {
    pageOrigin: 'https://example.com',
    sameOrigin: ['https://example.com'],
    crossOrigin: ['https://accounts.example.org', 'https://cdn.example.net'],
    totalUniqueOrigins: 3,
  })
  assert.equal(result.mediaCount, 3)
})

test('browser_extract routes structured page extraction actions', async () => {
  const { ctx, evaluatedScripts } = createWysiwygHarness()
  for (const legacyName of [
    'browser_extract_table',
    'browser_extract_list',
    'browser_paginate_extract',
    'browser_extract_page_content',
  ]) {
    assert.equal(
      (browserTools as Record<string, unknown>)[legacyName],
      undefined,
      `${legacyName} should be folded into browser_extract`
    )
  }
  assert.equal(
    browserTools.browser_extract.schema.safeParse({ action: 'content', format: 'markdown' }).success,
    true
  )
  assert.equal(
    browserTools.browser_extract.schema.safeParse({
      action: 'content',
      ignoreSelectors: ['nav', '.cookie-banner'],
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_extract.schema.safeParse({ action: 'table', maxRows: 0 }).success,
    false
  )

  const result = await browserTools.browser_extract.execute(
    {
      action: 'content',
      format: 'markdown',
      ignoreSelectors: ['nav', '.cookie-banner'],
      save: false,
    },
    ctx
  ) as {
    content: string
    contentBoundary?: {
      source: string
      origin: string
      nonce: string
      fields: string[]
    }
  }
  assert.ok(evaluatedScripts.length >= 1)
  assert.match(evaluatedScripts[0]?.script ?? '', /markdown/)
  assert.match(evaluatedScripts[0]?.script ?? '', /ignoreSelectors/)
  assert.match(evaluatedScripts[0]?.script ?? '', /\.cookie-banner/)
  assert.equal(result.content, '# Title\n\nBody text')
  assert.deepEqual(result.contentBoundary?.fields, ['content'])
  assert.equal(result.contentBoundary?.origin, 'https://example.com')
  assert.equal(result.contentBoundary?.source, 'browser-page-content')
  assert.match(result.contentBoundary?.nonce ?? '', /^[a-f0-9]{16}$/)
})

test('browser_capture_region passes region selector to screenshot', async () => {
  const { ctx, screenshots } = createWysiwygHarness()
  await browserTools.browser_capture_region.execute({ selector: 'article.main' }, ctx)
  assert.equal(screenshots.length, 1)
  assert.equal(screenshots[0]?.region?.selector, 'article.main')
})

test('browser_export_page routes pdf kind to exportPagePdf', async () => {
  const { ctx, pdfExports } = createWysiwygHarness()
  const result = await browserTools.browser_export_page.execute(
    { kind: 'pdf', savePath: 'artifacts/exports/article.pdf' },
    ctx
  ) as { kind: string }
  assert.equal(pdfExports.length, 1)
  assert.equal(pdfExports[0]?.savePath, 'artifacts/exports/article.pdf')
  assert.equal(result.kind, 'pdf')
})

test('browser_export_page routes media kind to listMediaSources', async () => {
  const { ctx, listedMedia } = createWysiwygHarness()
  await browserTools.browser_export_page.execute({ kind: 'media' }, ctx)
  assert.equal(listedMedia.length, 1)
})
