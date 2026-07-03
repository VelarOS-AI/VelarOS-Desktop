/**
 * @test-meta
 * title: Workbench 当前项目工作区持久化
 * summary: 渲染层 · Workbench：打开项目时同步工作区 active root 快照，供下次启动自动选中。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import { Result } from '@velaros/core/result'
import type { SystemOverview, WorkspaceRootEntry } from '@velaros/core/types'

import { bindWorkbenchProjectWorkspace } from '@/features/workbench/hooks/useWorkbenchProjectController'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { loadPersistedSessionWorkspace } from '@/hooks/workspace/sessionWorkspacePersistence'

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

const globals = globalThis as Record<string, unknown>

beforeEach(() => {
  fakeStorage.clear()
  if (!globals.window) {
    globals.window = { localStorage: fakeLocalStorage, dispatchEvent: () => true }
  } else {
    const win = globals.window as Record<string, unknown>
    win.localStorage = fakeLocalStorage
    win.dispatchEvent = () => true
  }
})

function createRoot(path: string, activeWorkspaceRoot: Nullable<string>): WorkspaceRootEntry {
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
      createRoot('/repo-alpha', activeWorkspaceRoot),
      createRoot('/repo-beta', activeWorkspaceRoot),
    ],
    activeWorkspaceRoot,
    browserSiteContext: null,
  }
}

function createProject(): WorkbenchProject {
  return {
    id: 'project-beta',
    name: 'repo-beta',
    rootPath: '/repo-beta',
    createdAt: 100,
    lastOpenedAt: null,
    pinned: false,
  }
}

test('bindWorkbenchProjectWorkspace persists the active workbench root for restart restore', async () => {
  const calls: string[] = []
  let overview = createOverview('/repo-alpha')
  const api = {
    addWorkspaceRoot: async (sessionId: string, path: string) => {
      calls.push(`add:${sessionId}:${path}`)
      return Result.ok(overview)
    },
    setActiveWorkspaceRoot: async (sessionId: string, path: string) => {
      calls.push(`active:${sessionId}:${path}`)
      overview = createOverview(path)
      return Result.ok(overview)
    },
  }

  await bindWorkbenchProjectWorkspace(createProject(), api)

  assert.deepEqual(calls, [
    'add:workbench:project-beta:/repo-beta',
    'active:workbench:project-beta:/repo-beta',
  ])
  assert.equal(loadPersistedSessionWorkspace('workbench:project-beta').activeRoot, '/repo-beta')
  assert.deepEqual(loadPersistedSessionWorkspace('workbench:project-beta').roots, [
    '/repo-alpha',
    '/repo-beta',
  ])
})
