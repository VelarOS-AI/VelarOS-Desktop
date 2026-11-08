import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { DesktopProjectRootAddOptions, DesktopSpaceOverview } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import {
  type DesktopSpaceHydrationApi,
  ensureSessionWorkspaceHydrated,
} from '@/hooks/workspace/sessionWorkspace/hydration'
import { persistSessionWorkspaceOverview } from '@/hooks/workspace/sessionWorkspace/sessionSync'

const storage = new Map<string, string>()
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    dispatchEvent: () => true,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  },
})

function overview(paths: string[], activeProjectRoot: Nullable<string>): DesktopSpaceOverview {
  return {
    projectRoots: paths.map((path) => ({ path, active: path === activeProjectRoot, exists: true })),
    activeProjectRoot,
    browserSiteContext: null,
  }
}

function fixture(initial: DesktopSpaceOverview) {
  let live = initial
  const added: Array<{ path: string; activate?: boolean }> = []
  const activated: string[] = []
  const api = {
    desktop: { getDesktopSpaceOverview: async () => Result.ok(live) },
    project: {
      addProjectRoot: async (
        _sessionId: string,
        path: string,
        options?: DesktopProjectRootAddOptions
      ) => {
        added.push({ path, activate: options?.activate })
        live = overview(
          [...new Set([...live.projectRoots.map((root) => root.path), path])],
          options?.activate === false ? live.activeProjectRoot : path
        )
        return Result.ok(live)
      },
      setActiveProjectRoot: async (_sessionId: string, path: string) => {
        activated.push(path)
        live = overview(
          live.projectRoots.map((root) => root.path),
          path
        )
        return Result.ok(live)
      },
    },
    browser: { enterBrowserSite: async () => Result.ok(live) },
  } satisfies DesktopSpaceHydrationApi
  return { api, added, activated }
}

void test('a live project selection survives registration of missing persisted roots', async () => {
  const id = 'live-selection'
  persistSessionWorkspaceOverview(id, overview(['/saved'], '/saved'))
  const { api, added, activated } = fixture(overview(['/live'], '/live'))
  const result = await ensureSessionWorkspaceHydrated(id, api)
  assert.equal(result.activeProjectRoot, '/live')
  assert.deepEqual(added, [{ path: '/saved', activate: false }])
  assert.deepEqual(activated, [])
})

void test('an unbound runtime restores the persisted selection among registered roots', async () => {
  const id = 'unbound-selection'
  persistSessionWorkspaceOverview(id, overview(['/saved'], '/saved'))
  const { api, activated } = fixture(overview(['/saved', '/last'], null))
  const result = await ensureSessionWorkspaceHydrated(id, api)
  assert.equal(result.activeProjectRoot, '/saved')
  assert.deepEqual(activated, ['/saved'])
})

void test('an unbound runtime without a persisted selection selects its last registered root', async () => {
  const { api, activated } = fixture(overview(['/first', '/last'], null))
  const result = await ensureSessionWorkspaceHydrated('last-registered', api)
  assert.equal(result.activeProjectRoot, '/last')
  assert.deepEqual(activated, ['/last'])
})

void test('a cold runtime restores all roots and then the persisted active selection', async () => {
  const id = 'cold-selection'
  persistSessionWorkspaceOverview(id, overview(['/saved', '/last'], '/saved'))
  const { api, added, activated } = fixture(overview([], null))
  const result = await ensureSessionWorkspaceHydrated(id, api)
  assert.deepEqual(
    result.projectRoots.map((root) => root.path),
    ['/saved', '/last']
  )
  assert.equal(result.activeProjectRoot, '/saved')
  assert.deepEqual(
    added.map((item) => item.path),
    ['/saved', '/last']
  )
  assert.deepEqual(activated, ['/saved'])
})
