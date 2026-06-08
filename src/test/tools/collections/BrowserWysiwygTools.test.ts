/**
 * @test-meta
 * title: 浏览器 WYSIWYG 工具
 * summary: 所见即所得提取工具组的路由与执行。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { browserTools } from '@velaros/browser-tools'

import type { ToolContext } from '../../../main/tools/ToolTypes'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserExportPagePdfOptions,
  BrowserFetchResourceOptions,
  BrowserListMediaSourcesOptions,
  BrowserListPageResourcesOptions,
} from '@velaros/core/types'

function createWysiwygHarness() {
  const fetchedResources: BrowserFetchResourceOptions[] = []
  const listedMedia: BrowserListMediaSourcesOptions[] = []
  const listedResources: BrowserListPageResourcesOptions[] = []
  const screenshots: BrowserCaptureScreenshotOptions[] = []
  const pdfExports: BrowserExportPagePdfOptions[] = []
  const evaluatedScripts: { script: string }[] = []
  const writtenArtifacts: { kind: string; format: string; content: string }[] = []

  const ctx: ToolContext = {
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
        url: 'https://example.com/article',
        title: 'Article',
        canGoBack: false,
        canGoForward: false,
      }),
      hidePage: async () => ({
        active: true,
        visible: false,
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
        capturedAt: Date.now(),
      }),
      navigatePage: async () => ({
        url: 'https://example.com/article',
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
      typeText: async () => ({ typed: true, capturedAt: Date.now() }),
      pressKey: async () => ({ pressed: true, capturedAt: Date.now() }),
      moveMouse: async () => ({ moved: true, capturedAt: Date.now() }),
      clickCoordinates: async () => ({ clicked: true, capturedAt: Date.now() }),
      waitForSelector: async () => ({ found: true, capturedAt: Date.now() }),
      setViewport: async () => ({
        width: 1365,
        height: 768,
        capturedAt: Date.now(),
      }),
      setPageZoom: async () => ({ zoom: 1, capturedAt: Date.now() }),
      listPendingEvents: async () => ({ events: [], capturedAt: Date.now() }),
      handleDialog: async () => ({ handled: true, eventId: '1', action: 'accept', capturedAt: Date.now() }),
      handleDownload: async () => ({ handled: true, eventId: '1', action: 'accept', capturedAt: Date.now() }),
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
          links: [{ text: 'Home', href: 'https://example.com/' }],
          iframes: [],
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
        localStorage: {},
        sessionStorage: {},
        cookies: null,
        capturedAt: Date.now(),
      }),
      evaluateScript: async (options) => {
        evaluatedScripts.push({ script: options.script })
        if (options.script.includes('headers')) {
          return { ok: true, headers: ['A'], rows: [['1']], rowCount: 1 }
        }
        return {
          ok: true,
          format: 'markdown',
          content: '# Title\n\nBody text',
          truncated: false,
          url: 'https://example.com/article',
          capturedAt: Date.now(),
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
        bytes: 1,
      }),
    },
  }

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
  )
  assert.equal(fetchedResources.length, 1)
  assert.equal(fetchedResources[0]?.savePath, 'downloads/a.jpg')
  assert.equal(result.relativePath, 'downloads/a.jpg')
})

test('browser_list_page_resources returns link inventory', async () => {
  const { ctx, listedResources } = createWysiwygHarness()
  const result = await browserTools.browser_list_page_resources.execute({ limit: 40 }, ctx)
  assert.equal(listedResources.length, 1)
  assert.equal(result.links.length, 1)
  assert.equal(result.mediaCount, 3)
})

test('browser_extract_page_content evaluates extraction script', async () => {
  const { ctx, evaluatedScripts } = createWysiwygHarness()
  const result = await browserTools.browser_extract_page_content.execute(
    { format: 'markdown', save: false },
    ctx
  )
  assert.ok(evaluatedScripts.length >= 1)
  assert.match(evaluatedScripts[0]?.script ?? '', /markdown/)
  assert.equal(result.content, '# Title\n\nBody text')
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
  )
  assert.equal(pdfExports.length, 1)
  assert.equal(pdfExports[0]?.savePath, 'artifacts/exports/article.pdf')
  assert.equal(result.kind, 'pdf')
})

test('browser_export_page routes media kind to listMediaSources', async () => {
  const { ctx, listedMedia } = createWysiwygHarness()
  await browserTools.browser_export_page.execute({ kind: 'media' }, ctx)
  assert.equal(listedMedia.length, 1)
})
