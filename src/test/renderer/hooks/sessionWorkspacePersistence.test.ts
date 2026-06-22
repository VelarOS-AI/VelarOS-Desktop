/**
 * @test-meta
 * title: 工作区持久化
 * summary: 渲染层 · 钩子钩子：工作区持久化的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, test } from 'bun:test'

import { Result } from '@velaros/core/result'
import type { SystemOverview, WorkspaceRootEntry } from '@velaros/core/types'

import {
  ensureSessionWorkspaceHydrated,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from '../../../renderer/src/hooks/workspace/sessionWorkspacePersistence'
import {
  syncWorkspaceForActiveChatSession,
  syncWorkspaceRootForSelectedWorkspaceContext,
} from '../../../renderer/src/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

// ─── localStorage fake ───────────────────────────────────────────────────────
// sessionWorkspacePersistence 通过 window.localStorage 读写持久化数据。
// 在 Node 测试环境里没有真实 DOM，挂一个模块级 fake 替代，
// 每个 test 前清空，避免测试间状态污染。
const fakeStorage = new Map<string, string>()
const fakeLocalStorage = {
  getItem: (key: string) => fakeStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    fakeStorage.set(key, value)
  },
  removeItem: (key: string) => {
    fakeStorage.delete(key)
  },
  clear: () => fakeStorage.clear(),
}

// window.dispatchEvent 在 persistSessionWorkspaceOverview 里会被调用。
const fakeDispatchEvent = () => true

const globals = globalThis as Record<string, unknown>
const UseSessionWorkspaceSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/hooks/workspace/useSessionWorkspace.ts'
)
const UseChatSessionActionsSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts'
)
const UseChatIndexSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx'
)

beforeEach(() => {
  fakeStorage.clear()
  // 只挂 localStorage 和 dispatchEvent，不替换整个 window，
  // 也不挂 IPC preload 对象（api 通过参数注入，不走 window）。
  if (!globals.window) {
    globals.window = { localStorage: fakeLocalStorage, dispatchEvent: fakeDispatchEvent }
  } else {
    const win = globals.window as Record<string, unknown>
    win.localStorage = fakeLocalStorage
    win.dispatchEvent = fakeDispatchEvent
  }
})

afterEach(() => {
  fakeStorage.clear()
})

// ─── helpers ──────────────────────────────────────────────────────────────────

function createRoot(
  path: string,
  activeWorkspaceRoot: Nullable<string>
): WorkspaceRootEntry {
  return {
    path,
    source: 'project',
    active: activeWorkspaceRoot === path,
    exists: true,
    removable: true,
  }
}

function createOverview(activeWorkspaceRoot: Nullable<string>): SystemOverview {
  return {
    providers: [],
    workspaceRoots: [
      createRoot('/project-workspace', activeWorkspaceRoot),
    ],
    activeWorkspaceRoot,
    browserSiteContext: null,
  }
}

// ─── tests ────────────────────────────────────────────────────────────────────

test('toPersistedSessionWorkspace does not persist the hidden shared system root', () => {
  const workspace = toPersistedSessionWorkspace(createOverview('/system-workspace'))

  assert.equal(workspace.activeRoot, null)
  assert.deepEqual(workspace.roots, ['/project-workspace'])
})

test('ensureSessionWorkspaceHydrated ignores a persisted hidden system root selection', async () => {
  const overviewRef = {
    current: createOverview('/project-workspace'),
    selectedRoots: [] as string[],
  }

  // mock api 直接作为参数传入，不触碰全局 preload 对象。
  const mockApi = {
    getSystemOverview: async () => Result.ok(overviewRef.current),
    addWorkspaceRoot: async () => Result.ok(overviewRef.current.workspaceRoots),
    enterBrowserSite: async () => Result.ok(overviewRef.current),
    setActiveWorkspaceRoot: async (_sessionId: string, path: string) => {
      overviewRef.selectedRoots.push(path)
      overviewRef.current = createOverview(path)
      return Result.ok(overviewRef.current)
    },
  } as any

  persistSessionWorkspace('session-1', {
    roots: ['/project-workspace'],
    activeRoot: '/system-workspace',
    browserSiteUrl: null,
    browserSiteUrls: [],
    browserNavigationHistory: [],
    browserNavigationHistoryIndex: -1,
  })

  const overview = await ensureSessionWorkspaceHydrated('session-1', mockApi)

  assert.deepEqual(overviewRef.selectedRoots, [])
  assert.equal(overview.activeWorkspaceRoot, '/project-workspace')
})

test('ensureSessionWorkspaceHydrated does not revert to system root when main picks a newly added project root', async () => {
  const overviewRef = {
    current: {
      providers: [],
      workspaceRoots: [
        createRoot('/old-project', '/brand-new-project'),
        createRoot('/brand-new-project', '/brand-new-project'),
      ],
      activeWorkspaceRoot: '/brand-new-project',
      browserSiteContext: null,
    } satisfies SystemOverview,
    selectedRoots: [] as string[],
  }

  const mockApi = {
    getSystemOverview: async () => Result.ok(overviewRef.current),
    addWorkspaceRoot: async () => Result.ok(overviewRef.current.workspaceRoots),
    enterBrowserSite: async () => Result.ok(overviewRef.current),
    setActiveWorkspaceRoot: async (_sessionId: string, path: string) => {
      overviewRef.selectedRoots.push(path)
      overviewRef.current = {
        ...overviewRef.current,
        workspaceRoots: overviewRef.current.workspaceRoots.map((root) => ({
          ...root,
          active: root.path === path,
        })),
        activeWorkspaceRoot: path,
      }
      return Result.ok(overviewRef.current)
    },
  } as any

  persistSessionWorkspace('session-2', {
    roots: ['/old-project'],
    activeRoot: '/system-workspace',
    browserSiteUrl: null,
    browserSiteUrls: [],
    browserNavigationHistory: [],
    browserNavigationHistoryIndex: -1,
  })

  const overview = await ensureSessionWorkspaceHydrated('session-2', mockApi)

  assert.deepEqual(overviewRef.selectedRoots, [])
  assert.equal(overview.activeWorkspaceRoot, '/brand-new-project')
})

test('useSessionWorkspace subscribes to main-process workspace root changes', () => {
  const source = readFileSync(UseSessionWorkspaceSourcePath, 'utf8')

  assert.match(source, /onWorkspaceRootsChanged/u)
  assert.match(source, /persistSessionWorkspaceOverview\(sessionId,\s*event\.overview/u)
  assert.match(source, /setOverview\(event\.overview\)/u)
})

test('workspace context selection syncs the session active root through main process events', async () => {
  const overviewRef = {
    current: {
      providers: [],
      workspaceRoots: [
        createRoot('/repo-alpha', '/repo-beta'),
        createRoot('/repo-beta', '/repo-beta'),
      ],
      activeWorkspaceRoot: '/repo-beta',
      browserSiteContext: null,
    } satisfies SystemOverview,
    selectedRoots: [] as string[],
  }
  const mockApi = {
    setActiveWorkspaceRoot: async (sessionId: string, path: string) => {
      overviewRef.selectedRoots.push(`${sessionId}:${path}`)
      return Result.ok(overviewRef.current)
    },
  }

  await syncWorkspaceRootForSelectedWorkspaceContext('session-context-sync', ' /repo-beta ', mockApi)

  assert.deepEqual(overviewRef.selectedRoots, ['session-context-sync:/repo-beta'])
  assert.equal(loadPersistedSessionWorkspace('session-context-sync').activeRoot, '/repo-beta')
})

test('active chat session sync prefers the active workspace context root over stale persisted workspace', async () => {
  const overviewRef = {
    current: {
      providers: [],
      workspaceRoots: [
        createRoot('/repo-alpha', '/repo-alpha'),
        createRoot('/repo-beta', '/repo-alpha'),
      ],
      activeWorkspaceRoot: '/repo-alpha',
      browserSiteContext: null,
    } satisfies SystemOverview,
    selectedRoots: [] as string[],
  }
  const mockApi = {
    setActiveWorkspaceRoot: async (sessionId: string, path: string) => {
      overviewRef.selectedRoots.push(`${sessionId}:${path}`)
      overviewRef.current = {
        ...overviewRef.current,
        workspaceRoots: overviewRef.current.workspaceRoots.map((root) => ({
          ...root,
          active: root.path === path,
        })),
        activeWorkspaceRoot: path,
      }
      return Result.ok(overviewRef.current)
    },
  }

  persistSessionWorkspace('session-active-sync', {
    roots: ['/repo-alpha'],
    activeRoot: '/repo-alpha',
    browserSiteUrl: null,
    browserSiteUrls: [],
    browserNavigationHistory: [],
    browserNavigationHistoryIndex: -1,
  })

  await syncWorkspaceForActiveChatSession('session-active-sync', {
    ensureWorkspacePayloadsHydrated: async () => undefined,
    activeWorkspaceContextRootPath: '/repo-beta',
    workspaceRootApi: mockApi,
  })

  assert.deepEqual(overviewRef.selectedRoots, ['session-active-sync:/repo-beta'])
  assert.equal(loadPersistedSessionWorkspace('session-active-sync').activeRoot, '/repo-beta')
})

test('active workspace context selection invokes active-root synchronization', () => {
  const source = readFileSync(UseChatSessionActionsSourcePath, 'utf8')

  assert.match(source, /syncWorkspaceRootForSelectedWorkspaceContext/u)
  assert.match(source, /rendererIpc\.workspace/u)
  assert.match(source, /targetContext\?\.rootPath/u)
})

test('active session workspace sync receives the active workspace context root', () => {
  const source = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(source, /activeWorkspaceContextRootPath:\s*currentSession\.projectRef/u)
  assert.match(source, /workspaceRootApi:\s*rendererIpc\.workspace/u)
})
