import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { BrowserWorkspaceAutoSnapshotService } from '../../../../main/infrastructure/browser/BrowserWorkspaceAutoSnapshotService'
import { AppError } from '../../../../shared/error'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    warn: () => undefined,
  }),
})

test('BrowserWorkspaceAutoSnapshotService only snapshots the latest navigation for a session', async () => {
  const files = new Map<string, string>()
  const inspectedUrls: string[] = []
  let currentUrl = 'https://docs.openai.com/guides'

  const service = new BrowserWorkspaceAutoSnapshotService(
    {
      getBrowserSiteContext: () => ({
        url: currentUrl,
        workspaceRoot: '/tmp/browser-workspace',
      }),
      enterBrowserSiteContext: (_sessionId: string, url: string) => {
        currentUrl = url
        return {
          url,
          workspaceRoot: '/tmp/browser-workspace',
        }
      },
      runWithBrowserWorkspace: (_sessionId: string, _url: string, action: () => Promise<unknown>) =>
        action(),
    } as never,
    {
      readFile: async (path: string) => {
        const content = files.get(path)
        if (content === undefined) {
          throw new Error(`missing file: ${path}`)
        }

        return {
          path,
          content,
          totalLines: 1,
          startLine: 1,
          endLine: 1,
          totalChars: content.length,
          returnedChars: content.length,
          truncated: false,
        }
      },
      writeFile: async (path: string, content: string) => {
        files.set(path, content)
        return {
          path,
          bytes: content.length,
          created: true,
          change: null,
        }
      },
      listFiles: async () => [],
    } as never,
    {
      inspectPage: async (_sessionId: string, context: { url: string }) => {
        inspectedUrls.push(context.url)
        return {
          url: context.url,
          title: context.url.includes('api-reference') ? 'API Reference' : 'Guides',
          metaDescription: null,
          text: context.url,
          textTruncated: false,
          headings: [],
          links: [],
          actions: [],
          formFields: [],
          capturedAt: 1,
        }
      },
    } as never,
    {
      debounceMs: 0,
    }
  )

  service.schedule('session-1', 'https://docs.openai.com/guides')
  currentUrl = 'https://docs.openai.com/api-reference'
  service.schedule('session-1', 'https://docs.openai.com/api-reference')

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.deepEqual(inspectedUrls, ['https://docs.openai.com/api-reference'])
  assert.equal(files.has('pages/guides.json'), false)
  assert.equal(files.has('pages/api-reference.json'), true)
  assert.equal(files.has('recipes/api-reference-skeleton.json'), true)
  assert.equal(files.has('manifest.json'), true)

  const savedSnapshot = JSON.parse(files.get('pages/api-reference.json') ?? '{}') as {
    url: string
  }
  assert.equal(savedSnapshot.url, 'https://docs.openai.com/api-reference')
  const savedRecipe = JSON.parse(files.get('recipes/api-reference-skeleton.json') ?? '{}') as {
    url: string
    sourceSnapshotPath: string | null
    suggestedSteps: unknown[]
  }
  assert.equal(savedRecipe.url, 'https://docs.openai.com/api-reference')
  assert.equal(savedRecipe.sourceSnapshotPath, 'pages/api-reference.json')
  assert.equal(savedRecipe.suggestedSteps.length > 0, true)
})

test('BrowserWorkspaceAutoSnapshotService ignores stale snapshots after a manual site switch', async () => {
  const inspectedUrls: string[] = []
  let currentUrl = 'https://docs.openai.com/guides'

  const service = new BrowserWorkspaceAutoSnapshotService(
    {
      getBrowserSiteContext: () => ({
        url: currentUrl,
        workspaceRoot: '/tmp/browser-workspace',
      }),
      enterBrowserSiteContext: (_sessionId: string, url: string) => {
        currentUrl = url
        return {
          url,
          workspaceRoot: '/tmp/browser-workspace',
        }
      },
      runWithBrowserWorkspace: (_sessionId: string, _url: string, action: () => Promise<unknown>) =>
        action(),
    } as never,
    {
      readFile: async () => {
        throw new Error('not expected')
      },
      writeFile: async () => {
        throw new Error('not expected')
      },
      listFiles: async () => [],
    } as never,
    {
      inspectPage: async (_sessionId: string, context: { url: string }) => {
        inspectedUrls.push(context.url)
        return {
          url: context.url,
          title: 'Guides',
          metaDescription: null,
          text: context.url,
          textTruncated: false,
          headings: [],
          links: [],
          actions: [],
          formFields: [],
          capturedAt: 1,
        }
      },
    } as never,
    {
      debounceMs: 0,
    }
  )

  service.schedule('session-1', 'https://docs.openai.com/guides')
  currentUrl = 'https://platform.openai.com/docs'

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.deepEqual(inspectedUrls, [])
})

test('BrowserWorkspaceAutoSnapshotService ignores aborted snapshot inspections', async () => {
  let writeCalls = 0
  const service = new BrowserWorkspaceAutoSnapshotService(
    {
      getBrowserSiteContext: () => ({
        url: 'https://search.bilibili.com/all?keyword=test',
        workspaceRoot: '/tmp/browser-workspace',
      }),
      enterBrowserSiteContext: (_sessionId: string, url: string) => ({
        url,
        workspaceRoot: '/tmp/browser-workspace',
      }),
      runWithBrowserWorkspace: (_sessionId: string, _url: string, action: () => Promise<unknown>) =>
        action(),
    } as never,
    {
      readFile: async () => {
        throw new Error('not expected')
      },
      writeFile: async () => {
        writeCalls += 1
        throw new Error('not expected')
      },
      listFiles: async () => [],
    } as never,
    {
      inspectPage: async () => {
        throw new AppError('NETWORK', 'ERR_ABORTED (-3) loading page', undefined, {
          errorCode: -3,
        })
      },
    } as never,
    {
      debounceMs: 0,
    }
  )

  service.schedule('session-1', 'https://search.bilibili.com/all?keyword=test')

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.equal(writeCalls, 0)
})

test('BrowserWorkspaceAutoSnapshotService never switches the active browser site', async () => {
  const files = new Map<string, string>()
  let enterCalls = 0
  const service = new BrowserWorkspaceAutoSnapshotService(
    {
      getBrowserSiteContext: () => ({
        url: 'https://example.com/page',
        workspaceRoot: '/tmp/browser-workspace',
      }),
      enterBrowserSiteContext: () => {
        enterCalls += 1
        throw new Error('snapshot must not mutate active browser context')
      },
      runWithBrowserWorkspace: (_sessionId: string, _url: string, action: () => Promise<unknown>) =>
        action(),
    } as never,
    {
      readFile: async (path: string) => {
        const content = files.get(path)
        if (content === undefined) {
          throw new Error(`missing file: ${path}`)
        }

        return {
          path,
          content,
          totalLines: 1,
          startLine: 1,
          endLine: 1,
          totalChars: content.length,
          returnedChars: content.length,
          truncated: false,
        }
      },
      writeFile: async (path: string, content: string) => {
        files.set(path, content)
        return {
          path,
          bytes: content.length,
          created: true,
          change: null,
        }
      },
      listFiles: async () => [],
    } as never,
    {
      inspectPage: async () => ({
        url: 'https://example.com/page#loaded',
        title: 'Loaded',
        metaDescription: null,
        text: 'Loaded page',
        textTruncated: false,
        headings: [],
        links: [],
        actions: [],
        formFields: [],
        capturedAt: 1,
      }),
    } as never,
    {
      debounceMs: 0,
    }
  )

  service.schedule('session-1', 'https://example.com/page')

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.equal(enterCalls, 0)
  assert.equal([...files.keys()].some((path) => path.startsWith('pages/')), true)
})
