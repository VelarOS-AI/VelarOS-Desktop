/**
 * @test-meta
 * title: 面板视图模型
 * summary: 渲染层 · 功能视图模型：面板的界面状态推导与纯逻辑分支。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkspaceGitLogEntry } from '@velaros/core/types'

import {
  filterWorkbenchGitLogCommits,
  formatWorkbenchGitCommitDate,
} from '../../../../renderer/src/features/workbench/models/git/changesPanel.model'

test('filterWorkbenchGitLogCommits matches sha, subject, author, and refs', () => {
  const commits: WorkspaceGitLogEntry[] = [
    {
      sha: 'deadbeef',
      shortSha: 'dead',
      subject: 'Fix login',
      authorName: 'Ada',
      authorEmail: 'ada@example.com',
      authoredAt: Date.UTC(2025, 0, 1),
      refs: ['HEAD', 'origin/main'],
    },
  ]
  assert.deepEqual(filterWorkbenchGitLogCommits(commits, ''), commits)
  assert.deepEqual(filterWorkbenchGitLogCommits(commits, 'login'), commits)
  assert.deepEqual(filterWorkbenchGitLogCommits(commits, 'ADA'), commits)
  assert.deepEqual(filterWorkbenchGitLogCommits(commits, 'origin/main'), commits)
  assert.deepEqual(filterWorkbenchGitLogCommits(commits, 'missing'), [])
})

test('formatWorkbenchGitCommitDate returns dash when authoredAt is zero', () => {
  assert.equal(
    formatWorkbenchGitCommitDate('en-US', {
      sha: 'a',
      shortSha: 'a',
      subject: 'x',
      authorName: 'y',
      authorEmail: null,
      authoredAt: 0,
      refs: [],
    }),
    '-'
  )
})
