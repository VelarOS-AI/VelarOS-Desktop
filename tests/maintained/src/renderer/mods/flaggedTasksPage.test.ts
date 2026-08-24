import { describe, expect, test } from 'bun:test'

import type { FlaggedTaskRecord } from '@velaros/ipc'
import { FlaggedTaskSessionPrefix, isFlaggedTaskSessionId } from '@velaros/ipc'

import { FlaggedTasksRendererContribution } from '../../../../../src/mods/flagged-tasks/renderer/contribution'
import {
  flaggedTaskHasExecution,
  getFlaggedTaskWorkspaceLabel,
  shouldReplaceFlaggedTaskRecord,
  sortFlaggedTaskRecords,
} from '../../../../../src/mods/flagged-tasks/renderer/models/flaggedTaskPresentation'

function record(
  id: string,
  status: FlaggedTaskRecord['status'],
  updatedAt: number,
  workspaceRoot: string | null = '/repo/velaros'
): FlaggedTaskRecord {
  return {
    suggestion: {
      id,
      title: id,
      tldr: id,
      prompt: id,
      files: [],
      workspaceRoot,
      space: workspaceRoot ? 'project' : 'system',
      createdAt: 1,
    },
    sessionId: 'source-session',
    status,
    summary: null,
    duplicateCount: 0,
    updatedAt,
  }
}

describe('改进项 Mod 页面', () => {
  test('由 flagged-tasks renderer contribution 注册侧边栏页面', () => {
    expect(FlaggedTasksRendererContribution.pages).toHaveLength(1)
    expect(FlaggedTasksRendererContribution.pages[0]).toMatchObject({
      id: 'flagged-tasks',
      path: '/flagged-tasks',
      labelKey: 'flaggedTasksPage.title',
      showInSidebar: true,
    })
  })

  test('活动任务优先，其余按最近更新时间排序', () => {
    const records = [
      record('completed', 'completed', 40),
      record('pending-old', 'pending', 10),
      record('running', 'running', 1),
      record('pending-new', 'pending', 20),
      record('failed', 'failed', 50),
    ]

    expect(sortFlaggedTaskRecords(records).map((item) => item.suggestion.id)).toEqual([
      'running',
      'pending-new',
      'pending-old',
      'failed',
      'completed',
    ])
  })

  test('执行会话命名空间与展示判断保持一致', () => {
    expect(isFlaggedTaskSessionId(`${FlaggedTaskSessionPrefix}task-1`)).toBe(true)
    expect(isFlaggedTaskSessionId('scheduled-task:task-1')).toBe(false)
    expect(flaggedTaskHasExecution(record('pending', 'pending', 1))).toBe(false)
    expect(flaggedTaskHasExecution(record('running', 'running', 1))).toBe(true)
    expect(getFlaggedTaskWorkspaceLabel(record('task', 'pending', 1, '/repo/velaros/'))).toBe(
      'velaros'
    )
  })

  test('同毫秒的 running 推送不会被 queued 响应回退', () => {
    const running = record('task', 'running', 10)
    const queued = record('task', 'queued', 10)

    expect(shouldReplaceFlaggedTaskRecord(running, queued)).toBe(false)
    expect(shouldReplaceFlaggedTaskRecord(queued, running)).toBe(true)
  })
})
