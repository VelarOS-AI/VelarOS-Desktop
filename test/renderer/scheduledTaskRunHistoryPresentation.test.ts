import { expect, test } from 'bun:test'

import { formatTaskRunExecutionDuration } from '../../src/renderer/src/features/tasks/models/runHistoryPresentation'
import { transcriptToReplayMessages } from '../../src/renderer/src/features/tasks/models/transcriptReplay'

const t = (
  key: 'status.elapsedSeconds' | 'status.elapsedMinutesSeconds' | 'status.elapsedHoursMinutes',
  params: Record<string, string | number>
): string => {
  switch (key) {
    case 'status.elapsedSeconds':
      return `${params.seconds}秒`
    case 'status.elapsedMinutesSeconds':
      return `${params.minutes}分${params.seconds}秒`
    case 'status.elapsedHoursMinutes':
      return `${params.hours}小时${params.minutes}分`
  }
}

test('formatTaskRunExecutionDuration uses finishedAt for completed runs', () => {
  expect(formatTaskRunExecutionDuration(1_000, 66_000, 120_000, t)).toBe('1分5秒')
})

test('formatTaskRunExecutionDuration uses now for running runs', () => {
  expect(formatTaskRunExecutionDuration(1_000, null, 4_000, t)).toBe('3秒')
})

test('transcript replay messages display the run start time instead of the finish time', () => {
  const replay = transcriptToReplayMessages({
    version: 1,
    runId: 'run-1',
    taskId: 'task-1',
    taskName: '测试',
    prompt: '测试',
    startedAt: 1_000,
    finishedAt: 66_000,
    status: 'success',
    detail: null,
    blocks: [{ kind: 'text', text: 'done' }],
  })

  expect(replay.userMessage.timestamp).toBe(1_000)
  expect(replay.assistantMessage?.timestamp).toBe(1_000)
})
