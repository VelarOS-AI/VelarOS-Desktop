/**
 * @test-meta
 * title: RRULE 调度计算
 * summary: 主进程 · scheduler：验证时区感知的 RRULE next-run 计算、endAt 与非法规则兜底。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ScheduledTaskRRuleSchedule } from '@velaros/core/types'

import {
  assertValidTimezone,
  computeNextRunAt,
  normalizeRRuleBody,
} from '../../../main/scheduler/ScheduleComputation'

// 用 Asia/Shanghai（UTC+8，无 DST）保证断言确定性。
const TZ = 'Asia/Shanghai'
/** 构造「上海墙钟时刻」对应的真实 epoch（UTC = 当地 - 8h）。 */
function shanghai(y: number, m: number, d: number, h: number, min = 0): number {
  return Date.UTC(y, m - 1, d, h - 8, min, 0)
}

function rrule(body: string, startAt: number, endAt?: number): ScheduledTaskRRuleSchedule {
  return { kind: 'rrule', rrule: body, timezone: TZ, startAt, endAt: endAt ?? null }
}

test('computeNextRunAt(rrule daily 09:00) returns the next 09:00 in the timezone', () => {
  const schedule = rrule(
    'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0',
    shanghai(2026, 6, 1, 0, 0)
  )
  const from = shanghai(2026, 6, 18, 8, 0)
  assert.equal(computeNextRunAt(schedule, from), shanghai(2026, 6, 18, 9, 0))
})

test('computeNextRunAt(rrule daily 09:00) rolls to tomorrow when today already passed', () => {
  const schedule = rrule('FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0', shanghai(2026, 6, 1, 0, 0))
  const from = shanghai(2026, 6, 18, 10, 0)
  assert.equal(computeNextRunAt(schedule, from), shanghai(2026, 6, 19, 9, 0))
})

test('computeNextRunAt(rrule every 15 min) aligns to the anchor', () => {
  const anchor = shanghai(2026, 6, 18, 9, 0)
  const schedule = rrule('FREQ=MINUTELY;INTERVAL=15', anchor)
  const from = shanghai(2026, 6, 18, 9, 7)
  assert.equal(computeNextRunAt(schedule, from), shanghai(2026, 6, 18, 9, 15))
})

test('computeNextRunAt(rrule weekly weekdays) picks the next weekday occurrence', () => {
  // 2026-06-18 is a Thursday; weekdays Mon–Fri at 09:00.
  const schedule = rrule(
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0',
    shanghai(2026, 6, 1, 0, 0)
  )
  // Friday 2026-06-19 10:00 → next weekday occurrence is Monday 2026-06-22 09:00.
  const fromFriEvening = shanghai(2026, 6, 19, 10, 0)
  assert.equal(computeNextRunAt(schedule, fromFriEvening), shanghai(2026, 6, 22, 9, 0))
})

test('computeNextRunAt(rrule) returns null past endAt', () => {
  const schedule = rrule(
    'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0',
    shanghai(2026, 6, 1, 0, 0),
    shanghai(2026, 6, 10, 0, 0)
  )
  assert.equal(computeNextRunAt(schedule, shanghai(2026, 6, 18, 0, 0)), null)
})

test('computeNextRunAt(rrule) returns null for an invalid rule or timezone', () => {
  assert.equal(computeNextRunAt(rrule('not a rule', shanghai(2026, 6, 1, 0, 0)), 0), null)
  assert.equal(
    computeNextRunAt(
      { kind: 'rrule', rrule: 'FREQ=DAILY', timezone: 'Not/AZone', startAt: 0, endAt: null },
      0
    ),
    null
  )
})

test('normalizeRRuleBody strips prefix and rejects DTSTART / multi-line', () => {
  assert.equal(normalizeRRuleBody('RRULE:FREQ=DAILY'), 'FREQ=DAILY')
  assert.equal(normalizeRRuleBody('  FREQ=WEEKLY;BYDAY=MO  '), 'FREQ=WEEKLY;BYDAY=MO')
  assert.throws(() => normalizeRRuleBody('DTSTART:20260101\nRRULE:FREQ=DAILY'), /单行|DTSTART/)
  assert.throws(() => normalizeRRuleBody(''), /不能为空/)
})

test('assertValidTimezone accepts IANA zones and rejects junk', () => {
  assertValidTimezone('Asia/Shanghai')
  assertValidTimezone('UTC')
  assert.throws(() => assertValidTimezone('Nope/Nope'), /非法时区/)
})
