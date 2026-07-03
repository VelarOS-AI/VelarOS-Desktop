/**
 * @test-meta
 * title: 后台任务呈现模型
 * summary: 渲染层 · tasks：后台任务页只查询侧边栏会话中的运行任务，并展示运行持续时间。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  formatBackgroundTaskDuration,
  getSidebarBackgroundTaskSessionIds,
} from '../../../../renderer/src/features/tasks/models/backgroundTaskPresentation'

const hookPath = fileURLToPath(
  new URL('../../../../renderer/src/features/tasks/hooks/useBackgroundTasks.ts', import.meta.url)
)

const t = (key: string, params?: Record<string, string | number>): string => {
  switch (key) {
    case 'status.elapsedSeconds':
      return `${params?.seconds}s`
    case 'status.elapsedMinutesSeconds':
      return `${params?.minutes}m ${params?.seconds}s`
    case 'status.elapsedHoursMinutes':
      return `${params?.hours}h ${params?.minutes}m`
    default:
      return key
  }
}

test('getSidebarBackgroundTaskSessionIds dedupes visible sidebar member sessions', () => {
  assert.deepEqual(
    getSidebarBackgroundTaskSessionIds([
      {
        members: [
          { memberSessionId: 'session-a' },
          { memberSessionId: 'session-b' },
          { memberSessionId: 'session-a' },
        ],
      },
      {
        members: [{ memberSessionId: '   ' }, { memberSessionId: 'session-c' }],
      },
    ]),
    ['session-a', 'session-b', 'session-c']
  )
})

test('formatBackgroundTaskDuration renders a compact running duration', () => {
  assert.equal(formatBackgroundTaskDuration(1_000, 1_400, t), '1s')
  assert.equal(formatBackgroundTaskDuration(1_000, 66_000, t), '1m 5s')
  assert.equal(formatBackgroundTaskDuration(1_000, 3_665_000, t), '1h 1m')
})

test('useBackgroundTasks queries only running tasks for scoped sidebar sessions', () => {
  const source = readFileSync(hookPath, 'utf8')

  assert.match(source, /listBackgroundTasks\([^,]+,\s*\{[\s\S]*onlyRunning:\s*true/u)
  assert.doesNotMatch(source, /listAllBackgroundTasks/u)
  assert.doesNotMatch(source, /result\.data\.filter/u)
  assert.doesNotMatch(source, /sessionIds\.filter/u)
})
