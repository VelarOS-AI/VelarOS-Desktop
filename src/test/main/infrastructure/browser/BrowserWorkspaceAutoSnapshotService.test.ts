/**
 * @test-meta
 * title: 浏览器工作区自动服务
 * summary: 主进程 · 基础设施浏览器基础设施：浏览器工作区自动服务的会话、页面与自动化行为。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { BrowserAutoSnapshotService } from '../../../../main/BrowserSnapshot'
import { AppError } from '../../../../shared/error'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    warn: () => undefined,
  }),
})

async function createTempBrowserWorkspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'velaros-browser-workspace-'))
}

async function removeTempBrowserWorkspace(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true })
}

async function readWorkspaceFile(root: string, path: string): Promise<string> {
  return readFile(join(root, path), 'utf8')
}

async function workspaceFileExists(root: string, path: string): Promise<boolean> {
  return readFile(join(root, path))
    .then(() => true)
    .catch(() => false)
}

test('BrowserAutoSnapshotService only snapshots the latest navigation for a session', async () => {
  const workspaceRoot = await createTempBrowserWorkspace()
  const inspectedUrls: string[] = []
  let currentUrl = 'https://docs.openai.com/guides'

  try {
    const service = new BrowserAutoSnapshotService(
      {
        getBrowserSiteContext: () => ({
          url: currentUrl,
          workspaceRoot,
        }),
        enterBrowserSiteContext: (_sessionId: string, url: string) => {
          currentUrl = url
          return {
            url,
            workspaceRoot,
          }
        },
      } as any,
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
      } as any,
      {
        debounceMs: 0,
      }
    )

    service.schedule('session-1', 'https://docs.openai.com/guides')
    currentUrl = 'https://docs.openai.com/api-reference'
    service.schedule('session-1', 'https://docs.openai.com/api-reference')

    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.deepEqual(inspectedUrls, ['https://docs.openai.com/api-reference'])
    assert.equal(await workspaceFileExists(workspaceRoot, 'pages/guides.json'), false)
    assert.equal(await workspaceFileExists(workspaceRoot, 'pages/api-reference.json'), true)
    assert.equal(
      await workspaceFileExists(workspaceRoot, 'recipes/api-reference-skeleton.json'),
      true
    )
    assert.equal(await workspaceFileExists(workspaceRoot, 'manifest.json'), true)

    const savedSnapshot = JSON.parse(await readWorkspaceFile(workspaceRoot, 'pages/api-reference.json')) as {
      url: string
    }
    assert.equal(savedSnapshot.url, 'https://docs.openai.com/api-reference')
    const savedRecipe = JSON.parse(
      await readWorkspaceFile(workspaceRoot, 'recipes/api-reference-skeleton.json')
    ) as {
      url: string
      sourceSnapshotPath: Nullable<string>
      suggestedSteps: unknown[]
    }
    assert.equal(savedRecipe.url, 'https://docs.openai.com/api-reference')
    assert.equal(savedRecipe.sourceSnapshotPath, 'pages/api-reference.json')
    assert.equal(savedRecipe.suggestedSteps.length > 0, true)
  } finally {
    await removeTempBrowserWorkspace(workspaceRoot)
  }
})

test('BrowserAutoSnapshotService ignores stale snapshots after a manual site switch', async () => {
  const inspectedUrls: string[] = []
  let currentUrl = 'https://docs.openai.com/guides'

  const service = new BrowserAutoSnapshotService(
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
    } as any,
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
    } as any,
    {
      debounceMs: 0,
    }
  )

  service.schedule('session-1', 'https://docs.openai.com/guides')
  currentUrl = 'https://platform.openai.com/docs'

  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.deepEqual(inspectedUrls, [])
})

test('BrowserAutoSnapshotService ignores aborted snapshot inspections', async () => {
  const workspaceRoot = await createTempBrowserWorkspace()

  try {
    const service = new BrowserAutoSnapshotService(
      {
        getBrowserSiteContext: () => ({
          url: 'https://search.bilibili.com/all?keyword=test',
          workspaceRoot,
        }),
        enterBrowserSiteContext: (_sessionId: string, url: string) => ({
          url,
          workspaceRoot,
        }),
      } as any,
      {
        inspectPage: async () => {
          throw new AppError('NETWORK', 'ERR_ABORTED (-3) loading page', undefined, {
            errorCode: -3,
          })
        },
      } as any,
      {
        debounceMs: 0,
      }
    )

    service.schedule('session-1', 'https://search.bilibili.com/all?keyword=test')

    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.equal(await workspaceFileExists(workspaceRoot, 'manifest.json'), false)
  } finally {
    await removeTempBrowserWorkspace(workspaceRoot)
  }
})

test('BrowserAutoSnapshotService never switches the active browser site', async () => {
  const workspaceRoot = await createTempBrowserWorkspace()
  let enterCalls = 0

  try {
    const service = new BrowserAutoSnapshotService(
      {
        getBrowserSiteContext: () => ({
          url: 'https://example.com/page',
          workspaceRoot,
        }),
        enterBrowserSiteContext: () => {
          enterCalls += 1
          throw new Error('snapshot must not mutate active browser context')
        },
      } as any,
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
      } as any,
      {
        debounceMs: 0,
      }
    )

    service.schedule('session-1', 'https://example.com/page')

    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.equal(enterCalls, 0)
    assert.equal(await workspaceFileExists(workspaceRoot, 'pages/page.json'), true)
  } finally {
    await removeTempBrowserWorkspace(workspaceRoot)
  }
})
