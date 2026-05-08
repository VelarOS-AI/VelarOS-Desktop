import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import { Result } from '../../../shared/result'
import type { SystemOverview, WorkspaceRootEntry } from '../../../shared/types'
import {
  ensureSessionWorkspaceHydrated,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from '../../../renderer/src/hooks/workspace/sessionWorkspacePersistence'

function createRoot(
  path: string,
  source: WorkspaceRootEntry['source'],
  activeWorkspaceRoot: string | null
): WorkspaceRootEntry {
  return {
    path,
    source,
    active: activeWorkspaceRoot === path,
    exists: true,
    removable: source === 'user',
  }
}

function createOverview(activeWorkspaceRoot: string | null): SystemOverview {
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

function installWorkspaceWindow(overviewRef: {
  current: SystemOverview
  selectedRoots: string[]
}): () => void {
  const globals = globalThis as unknown as { window?: unknown }
  const previousWindow = globals.window
  const storage = new Map<string, string>()

  globals.window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
      removeItem: (key: string) => {
        storage.delete(key)
      },
      clear: () => storage.clear(),
    },
    api: {
      getSystemOverview: async () => Result.ok(overviewRef.current),
      addWorkspaceRoot: async () => Result.ok(overviewRef.current.workspaceRoots),
      enterBrowserSite: async () => Result.ok(overviewRef.current),
      setActiveWorkspaceRoot: async (_sessionId: string, path: string) => {
        overviewRef.selectedRoots.push(path)
        overviewRef.current = createOverview(path)
        return Result.ok(overviewRef.current)
      },
    },
    dispatchEvent: () => true,
  } as unknown as Window

  return () => {
    globals.window = previousWindow
  }
}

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
  const restoreWindow = installWorkspaceWindow(overviewRef)

  try {
    persistSessionWorkspace('session-1', {
      roots: ['/project-workspace'],
      activeRoot: '/session-workspace',
      browserSiteUrl: null,
      browserSiteUrls: [],
      browserNavigationHistory: [],
      browserNavigationHistoryIndex: -1,
    })

    const overview = await ensureSessionWorkspaceHydrated('session-1')

    assert.deepEqual(overviewRef.selectedRoots, ['/session-workspace'])
    assert.equal(overview.activeWorkspaceRoot, '/session-workspace')
  } finally {
    restoreWindow()
  }
})
