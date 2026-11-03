import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { Result } from '@velaros-ai/velaros/core/result'

import { syncBrowserWorkspaceForSelectedWorkspaceContext } from '../../../../../../src/renderer/src/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { persistSessionWorkspaceOverview } from '../../../../../../src/renderer/src/hooks/workspace/sessionWorkspace/sessionSync'

const storage = new Map()
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    dispatchEvent: () => true,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => storage.delete(key),
      setItem: (key, value) => storage.set(key, value),
    },
  },
})

function createOverview(url) {
  return {
    projectRoots: [],
    activeProjectRoot: null,
    browserSiteContext: url
      ? {
          url,
          workspaceRoot: '/tmp/browser-workspace',
        }
      : null,
  }
}

// Renderer regression: this exercises localStorage/event persistence around the workspace bridge.
void describe('syncBrowserWorkspaceForSelectedWorkspaceContext', () => {
  void test('preserves the live browser URL when a message is sent', async () => {
    const liveOverview = createOverview('https://example.com/current')
    let enteredUrl = null

    const overview = await syncBrowserWorkspaceForSelectedWorkspaceContext(
      'session-1',
      'https://example.com/initial',
      {
        desktop: { getDesktopSpaceOverview: async () => Result.ok(liveOverview) },
        project: { setActiveProjectRoot: async () => Result.ok(liveOverview) },
        system: { setSystemWorkspaceActive: async () => Result.ok(liveOverview) },
        browser: {
          enterBrowserSite: async (_sessionId, url) => {
            enteredUrl = url
            return Result.ok(createOverview(url))
          },
        },
      }
    )

    assert.equal(enteredUrl, null)
    assert.equal(overview?.browserSiteContext?.url, 'https://example.com/current')
  })

  void test('uses the member URL only when no live browser context exists', async () => {
    const emptyOverview = createOverview(null)
    let enteredUrl = null

    const overview = await syncBrowserWorkspaceForSelectedWorkspaceContext(
      'session-2',
      'https://example.com/initial',
      {
        desktop: { getDesktopSpaceOverview: async () => Result.ok(emptyOverview) },
        project: { setActiveProjectRoot: async () => Result.ok(emptyOverview) },
        system: { setSystemWorkspaceActive: async () => Result.ok(emptyOverview) },
        browser: {
          enterBrowserSite: async (_sessionId, url) => {
            enteredUrl = url
            return Result.ok(createOverview(url))
          },
        },
      }
    )

    assert.equal(enteredUrl, 'https://example.com/initial')
    assert.equal(overview?.browserSiteContext?.url, 'https://example.com/initial')
  })

  void test('returns to the page the session last stood on after a restart', async () => {
    persistSessionWorkspaceOverview('session-4', createOverview('https://docs.example.org/last'))
    const emptyOverview = createOverview(null)
    let enteredUrl = null

    await syncBrowserWorkspaceForSelectedWorkspaceContext(
      'session-4',
      'https://example.com/initial',
      {
        desktop: { getDesktopSpaceOverview: async () => Result.ok(emptyOverview) },
        project: { setActiveProjectRoot: async () => Result.ok(emptyOverview) },
        system: { setSystemWorkspaceActive: async () => Result.ok(emptyOverview) },
        browser: {
          enterBrowserSite: async (_sessionId, url) => {
            enteredUrl = url
            return Result.ok(createOverview(url))
          },
        },
      }
    )

    assert.equal(enteredUrl, 'https://docs.example.org/last')
  })

  void test('does not overwrite navigation when the live context cannot be read', async () => {
    let enterCount = 0
    const fallbackOverview = createOverview('https://example.com/initial')

    const overview = await syncBrowserWorkspaceForSelectedWorkspaceContext(
      'session-3',
      'https://example.com/initial',
      {
        desktop: {
          getDesktopSpaceOverview: async () => Result.fail(new Error('overview unavailable')),
        },
        project: { setActiveProjectRoot: async () => Result.ok(fallbackOverview) },
        system: { setSystemWorkspaceActive: async () => Result.ok(fallbackOverview) },
        browser: {
          enterBrowserSite: async () => {
            enterCount += 1
            return Result.ok(fallbackOverview)
          },
        },
      }
    )

    assert.equal(enterCount, 0)
    assert.equal(overview, null)
  })
})
