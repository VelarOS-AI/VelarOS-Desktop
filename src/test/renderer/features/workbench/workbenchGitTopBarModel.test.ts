import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  SystemWorkspaceGitLineStatsSnapshot,
  SystemWorkspaceGitSummary,
} from '@velaros/core/types'

import {
  buildWorkbenchGitTopBarSummary,
  resolveWorkbenchHasGitRepository,
} from '../../../../renderer/src/features/workbench/models/git/workbenchGitTopBarModel'

const lineStatsSnapshot: SystemWorkspaceGitLineStatsSnapshot = {
  rootPath: '/project',
  repository: true,
  checkedAt: 1,
  branch: 'main',
  lineStats: {
    additions: 12,
    deletions: 3,
    changedFiles: 2,
    binaryFiles: 0,
  },
}

const fullSummary: SystemWorkspaceGitSummary = {
  rootPath: '/project',
  repository: true,
  checkedAt: 2,
  lineStats: {
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    binaryFiles: 0,
  },
  branches: [{ name: 'main', current: true, upstream: 'origin/main' }],
  status: {
    branch: 'main',
    upstream: 'origin/main',
    ahead: 1,
    behind: 0,
    isClean: false,
    changedFiles: 1,
    stagedFiles: 1,
    unstagedFiles: 0,
    untrackedFiles: 0,
    entries: [{ path: 'a.ts', indexStatus: 'M', workTreeStatus: ' ' }],
  },
}

test('buildWorkbenchGitTopBarSummary overlays lineStats onto full summary', () => {
  const merged = buildWorkbenchGitTopBarSummary(fullSummary, lineStatsSnapshot)

  assert.equal(merged?.lineStats.additions, 12)
  assert.equal(merged?.lineStats.deletions, 3)
  assert.equal(merged?.status?.branch, 'main')
  assert.equal(merged?.status?.upstream, 'origin/main')
  assert.equal(merged?.status?.changedFiles, 2)
})

test('buildWorkbenchGitTopBarSummary builds partial summary from line stats only', () => {
  const merged = buildWorkbenchGitTopBarSummary(null, lineStatsSnapshot)

  assert.equal(merged?.repository, true)
  assert.equal(merged?.lineStats.additions, 12)
  assert.equal(merged?.status?.branch, 'main')
  assert.equal(merged?.branches.length, 1)
})

test('resolveWorkbenchHasGitRepository prefers either snapshot source', () => {
  assert.equal(resolveWorkbenchHasGitRepository(null, lineStatsSnapshot), true)
  assert.equal(resolveWorkbenchHasGitRepository(fullSummary, null), true)
  assert.equal(resolveWorkbenchHasGitRepository(null, null), false)
})
