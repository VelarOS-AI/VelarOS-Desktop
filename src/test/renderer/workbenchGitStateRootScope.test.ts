import { describe, expect, test } from 'bun:test'

import { isWorkbenchGitSnapshotForProjectRoot } from '../../renderer/src/features/workbench/hooks/useWorkbenchGitState'

describe('workbench git state root scope', () => {
  test('keeps cached Git summaries scoped to the active project root', () => {
    const activeProject = { rootPath: '/repo-b' }

    expect(isWorkbenchGitSnapshotForProjectRoot({ rootPath: '/repo-b' }, activeProject)).toBe(true)
    expect(isWorkbenchGitSnapshotForProjectRoot({ rootPath: '/repo-a' }, activeProject)).toBe(false)
    expect(isWorkbenchGitSnapshotForProjectRoot(null, activeProject)).toBe(false)
  })
})
