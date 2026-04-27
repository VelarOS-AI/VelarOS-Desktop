import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserInspectPageOptions,
} from '../../../shared/types'
import { browserTools } from '../../../main/tools/collections/BrowserTools'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createBrowserContext(active = true): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    browser: {
      isActive: () => active,
      enterSite: async (url: string) => ({
        url,
        workspaceRoot: '/tmp/browser-workspace',
      }),
      leaveSite: async () => undefined,
      getContext: () =>
        active
          ? {
              url: 'https://example.com',
              workspaceRoot: '/tmp/browser-workspace',
            }
          : null,
      inspectPage: async (options?: BrowserInspectPageOptions) => ({
        url: 'https://example.com',
        title: 'Example',
        metaDescription: null,
        text: `max:${options?.maxTextChars ?? 'default'}`,
        textTruncated: false,
        headings: [],
        links: [],
        capturedAt: 1,
      }),
      captureScreenshot: async (options?: BrowserCaptureScreenshotOptions) => ({
        url: 'https://example.com',
        path: `/tmp/browser-workspace/${options?.path ?? 'shot.png'}`,
        relativePath: options?.path ?? 'shot.png',
        width: options?.width ?? 1365,
        height: options?.height ?? 768,
        bytes: 12,
        capturedAt: 1,
      }),
      listFiles: async (options?: { limit?: number }) => [
        {
          path: `limit:${options?.limit ?? 'default'}`,
          type: 'file',
        },
      ],
      readFile: async (
        path: string,
        _startLine?: number,
        _endLine?: number,
        maxChars?: number
      ) => ({
        path,
        content: `max:${maxChars ?? 'default'}`,
        totalLines: 1,
        startLine: 1,
        endLine: 1,
        totalChars: 12,
        returnedChars: 12,
        truncated: false,
      }),
      writeFile: async (path: string, content: string, options?: { overwrite?: boolean }) => ({
        path: `/tmp/browser-workspace/${path}`,
        bytes: content.length,
        created: options?.overwrite !== true,
      }),
    },
  } as never
}

test('enter_browser_site opens a browser page session', async () => {
  const result = await browserTools.enter_browser_site.execute(
    { url: 'example.com' },
    createBrowserContext(false)
  )

  assert.deepEqual(result, {
    active: true,
    browserContext: {
      url: 'example.com',
      workspaceRoot: '/tmp/browser-workspace',
    },
    message: '已打开并进入当前网站的浏览器会话；如果之前已绑定其他网站，则已同步切换。',
  })
})

test('browser_inspect_page requires an active browser session and forwards limits', async () => {
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserContext(false)), false)
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserContext(true)), true)

  const result = await browserTools.browser_inspect_page.execute(
    {
      maxTextChars: 42,
      includeHtml: true,
      maxHtmlChars: 100,
    },
    createBrowserContext(true)
  )

  assert.equal((result as { text: string }).text, 'max:42')
})

test('browser_capture_screenshot saves into the active browser workspace', async () => {
  const result = await browserTools.browser_capture_screenshot.execute(
    {
      path: 'artifacts/home.png',
      width: 800,
      height: 600,
    },
    createBrowserContext(true)
  )

  assert.deepEqual(result, {
    url: 'https://example.com',
    path: '/tmp/browser-workspace/artifacts/home.png',
    relativePath: 'artifacts/home.png',
    width: 800,
    height: 600,
    bytes: 12,
    capturedAt: 1,
  })
})

test('browser file tools require bounded inputs and forward overwrite intent', async () => {
  assert.equal(
    browserTools.browser_read_file.schema.safeParse({ path: 'snapshot.json' }).success,
    false
  )
  assert.equal(
    browserTools.browser_read_file.schema.safeParse({ path: 'snapshot.json', maxChars: 200 })
      .success,
    true
  )
  assert.equal(
    browserTools.browser_list_files.schema.safeParse({ recursive: true, limit: 20 }).success,
    false
  )
  assert.equal(
    browserTools.browser_list_files.schema.safeParse({
      recursive: true,
      maxDepth: 2,
      limit: 20,
    }).success,
    true
  )

  const result = await browserTools.browser_write_file.execute(
    {
      path: 'recipe.json',
      content: '{}',
      overwrite: true,
    },
    createBrowserContext(true)
  )

  assert.equal((result as { created: boolean }).created, false)
})
