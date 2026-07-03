/**
 * @test-meta
 * title: 定时任务调度计算
 * summary: 主进程 · scheduler：验证 interval/daily 的 nextRun 计算、到期判定与推进。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ScheduledTask } from '@velaros/core/types'

import {
  advanceNextRunAt,
  computeNextRunAt,
  isScheduledTaskDue,
} from '../../../main/scheduler/ScheduleComputation'

function localTime(year: number, month1: number, day: number, hour: number, minute: number): number {
  return new Date(year, month1 - 1, day, hour, minute, 0, 0).getTime()
}

test('computeNextRunAt(interval) adds the interval', () => {
  assert.equal(computeNextRunAt({ kind: 'interval', everyMs: 60_000 }, 1_000), 61_000)
})

test('computeNextRunAt(interval) uses a future startAt before applying the interval', () => {
  assert.equal(
    computeNextRunAt({ kind: 'interval', everyMs: 60_000, startAt: 120_000 }, 1_000),
    120_000
  )
  assert.equal(
    computeNextRunAt({ kind: 'interval', everyMs: 60_000, startAt: 120_000 }, 120_000),
    180_000
  )
})

test('computeNextRunAt(interval) guards a non-positive interval to one minute', () => {
  assert.equal(computeNextRunAt({ kind: 'interval', everyMs: 0 }, 1_000), 1_000 + 60_000)
})

test('computeNextRunAt(daily) picks today when the time is still ahead', () => {
  const from = localTime(2026, 6, 17, 10, 0)
  const next = computeNextRunAt({ kind: 'daily', minuteOfDay: 11 * 60 }, from)
  assert.equal(next, localTime(2026, 6, 17, 11, 0))
})

test('computeNextRunAt(daily) rolls to tomorrow when the time already passed', () => {
  const from = localTime(2026, 6, 17, 10, 0)
  const next = computeNextRunAt({ kind: 'daily', minuteOfDay: 9 * 60 }, from)
  assert.equal(next, localTime(2026, 6, 18, 9, 0))
})

test('computeNextRunAt(daily) rolls to tomorrow when exactly at the boundary', () => {
  const from = localTime(2026, 6, 17, 9, 0)
  const next = computeNextRunAt({ kind: 'daily', minuteOfDay: 9 * 60 }, from)
  assert.equal(next, localTime(2026, 6, 18, 9, 0))
})

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 't1',
    name: 'task',
    prompt: 'do it',
    schedule: { kind: 'interval', everyMs: 60_000 },
    workspaceRoot: null,
    enabled: true,
    nextRunAt: 1_000,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

test('isScheduledTaskDue requires enabled + nextRunAt reached', () => {
  assert.equal(isScheduledTaskDue(makeTask({ nextRunAt: 1_000 }), 1_000), true)
  assert.equal(isScheduledTaskDue(makeTask({ nextRunAt: 2_000 }), 1_000), false)
  assert.equal(isScheduledTaskDue(makeTask({ enabled: false, nextRunAt: 1_000 }), 5_000), false)
  assert.equal(isScheduledTaskDue(makeTask({ nextRunAt: null }), 5_000), false)
})

test('advanceNextRunAt advances from now and nulls when disabled', () => {
  assert.equal(advanceNextRunAt({ kind: 'interval', everyMs: 60_000 }, true, 1_000), 61_000)
  assert.equal(advanceNextRunAt({ kind: 'interval', everyMs: 60_000 }, false, 1_000), null)
})
