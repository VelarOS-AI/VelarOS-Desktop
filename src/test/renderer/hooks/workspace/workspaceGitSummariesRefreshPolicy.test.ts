import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  shouldSkipGitSummariesRefresh,
  WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS,
} from '../../../../renderer/src/hooks/workspace/workspaceGitSummariesRefreshPolicy'

test('shouldSkipGitSummariesRefresh skips recent refresh for same root', () => {
  const now = 1_000_000
  const last = { rootPath: '/project', completedAt: now - 500 }

  assert.equal(
    shouldSkipGitSummariesRefresh(last, '/project', false, now),
    true,
  )
})

test('shouldSkipGitSummariesRefresh allows refresh after min interval', () => {
  const now = 1_000_000
  const last = {
    rootPath: '/project',
    completedAt: now - WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS,
  }

  assert.equal(
    shouldSkipGitSummariesRefresh(last, '/project', false, now),
    false,
  )
})

test('shouldSkipGitSummariesRefresh always refreshes when forced', () => {
  const now = 1_000_000
  const last = { rootPath: '/project', completedAt: now - 100 }

  assert.equal(
    shouldSkipGitSummariesRefresh(last, '/project', true, now),
    false,
  )
})

test('shouldSkipGitSummariesRefresh refreshes when root changes', () => {
  const now = 1_000_000
  const last = { rootPath: '/project-a', completedAt: now - 100 }

  assert.equal(
    shouldSkipGitSummariesRefresh(last, '/project-b', false, now),
    false,
  )
})
