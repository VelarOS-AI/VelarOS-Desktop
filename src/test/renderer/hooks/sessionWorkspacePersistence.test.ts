import assert from 'node:assert/strict'

import { afterEach, beforeEach, test } from 'bun:test'

import {
  ensureSessionWorkspaceHydrated,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from '../../../renderer/src/hooks/workspace/sessionWorkspacePersistence'
import { Result } from '../../../shared/result'
import type { SystemOverview, WorkspaceRootEntry } from '../../../shared/types'

import '../../../shared/extensions'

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
  source: WorkspaceRootEntry['source'],
  activeWorkspaceRoot: Nullable<string>
): WorkspaceRootEntry {
  return {
    path,
    source,
    active: activeWorkspaceRoot === path,
    exists: true,
    removable: source === 'user',
  }
}

function createOverview(activeWorkspaceRoot: Nullable<string>): SystemOverview {
  return {
    providers: [],
    workspaceRoots: [
      createRoot('/session-workspace', 'session', activeWorkspaceRoot),
      createRoot('/project-workspace', 'user', activeWorkspaceRoot),
    ],
    activeWorkspaceRoot,
    browserSiteContext: null,
  }
}

// ─── tests ────────────────────────────────────────────────────────────────────

test('toPersistedSessionWorkspace keeps an active session workspace root', () => {
  const workspace = toPersistedSessionWorkspace(createOverview('/session-workspace'))

  assert.equal(workspace.activeRoot, '/session-workspace')
  assert.deepEqual(workspace.roots, ['/project-workspace'])
})

test('ensureSessionWorkspaceHydrated respects a persisted session root selection', async () => {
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
  } as unknown as NonNullable<Parameters<typeof ensureSessionWorkspaceHydrated>[1]>

  persistSessionWorkspace('session-1', {
    roots: ['/project-workspace'],
    activeRoot: '/session-workspace',
    browserSiteUrl: null,
    browserSiteUrls: [],
    browserNavigationHistory: [],
    browserNavigationHistoryIndex: -1,
  })

  const overview = await ensureSessionWorkspaceHydrated('session-1', mockApi)

  assert.deepEqual(overviewRef.selectedRoots, ['/session-workspace'])
  assert.equal(overview.activeWorkspaceRoot, '/session-workspace')
})

test('ensureSessionWorkspaceHydrated does not revert to session root when main picks a newly added user root', async () => {
  const overviewRef = {
    current: {
      providers: [],
      workspaceRoots: [
        createRoot('/session-workspace', 'session', '/brand-new-project'),
        createRoot('/old-project', 'user', '/brand-new-project'),
        createRoot('/brand-new-project', 'user', '/brand-new-project'),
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
  } as unknown as NonNullable<Parameters<typeof ensureSessionWorkspaceHydrated>[1]>

  persistSessionWorkspace('session-2', {
    roots: ['/old-project'],
    activeRoot: '/session-workspace',
    browserSiteUrl: null,
    browserSiteUrls: [],
    browserNavigationHistory: [],
    browserNavigationHistoryIndex: -1,
  })

  const overview = await ensureSessionWorkspaceHydrated('session-2', mockApi)

  assert.deepEqual(overviewRef.selectedRoots, [])
  assert.equal(overview.activeWorkspaceRoot, '/brand-new-project')
})
