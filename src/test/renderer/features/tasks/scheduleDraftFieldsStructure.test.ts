/**
 * @test-meta
 * title: 定时任务调度字段条件显示
 * summary: 渲染层 · tasks：ScheduleDraftFields 按频率类型控制开始、结束和时区字段。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const sourcePath = fileURLToPath(
  new URL(
    '../../../../renderer/src/features/tasks/components/ScheduleDraftFields.tsx',
    import.meta.url
  )
)

test('ScheduleDraftFields gates date fields by the selected schedule kind', () => {
  const source = readFileSync(sourcePath, 'utf8')
  const rruleFieldsIndex = source.indexOf("{draft.kind === 'rrule' &&")
  const dateFieldsIndex = source.indexOf('{showStartAtField &&')

  assert.match(source, /const ScheduleKindsWithStart = new Set<ScheduleFormKind>\(\[[\s\S]*'interval'/u)
  assert.match(source, /const showStartAtField = ScheduleKindsWithStart\.has\(draft\.kind\)/u)
  assert.match(source, /const showTimezoneField = ScheduleKindsWithTimezone\.has\(draft\.kind\)/u)
  assert.match(source, /const showIntervalFields = draft\.kind === 'interval'/u)
  assert.match(source, /const showEndAtField = draft\.kind === 'rrule'/u)
  assert.match(source, /rruleEndAt: kind === 'rrule' \? draft\.rruleEndAt : null/u)
  assert.match(source, /!showTimezoneField && !showIntervalFields && 'scheduleDateTopGridSingle'/u)
  assert.match(source, /showIntervalFields && 'scheduleDateTopGridInterval'/u)
  assert.doesNotMatch(source, /className=\{cx\('scheduleIntervalFields'\)\}/u)
  assert.match(source, /variant="plain"/u)
  assert.match(source, /<Switch[\s\S]*size="xs"/u)
  assert.match(source, /aria-label=\{t\('tasksPage\.endToggle'\)\}/u)
  assert.match(source, /<Select[\s\S]*size="sm"[\s\S]*className=\{cx\('timezoneSelectTrigger'\)\}/u)
  assert.doesNotMatch(source, /endToggleLabel/u)
  assert.ok(rruleFieldsIndex >= 0, 'rrule fields must be present')
  assert.ok(dateFieldsIndex >= 0, 'date fields must be present')
  assert.ok(
    rruleFieldsIndex < dateFieldsIndex,
    'advanced rrule content should render above start/end/timezone fields'
  )
})
