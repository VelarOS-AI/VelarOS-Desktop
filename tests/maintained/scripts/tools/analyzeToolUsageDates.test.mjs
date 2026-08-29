import assert from 'node:assert/strict'
import test from 'node:test'

import { parseToolUsageDateBoundary } from '../../../../scripts/tools/analyzeToolUsageDates.mjs'

test('plain tool-usage dates use the local calendar day', () => {
  const start = new Date(parseToolUsageDateBoundary('2026-08-30', 'start'))
  const end = new Date(parseToolUsageDateBoundary('2026-08-30', 'end'))

  assert.deepEqual(
    [start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes()],
    [2026, 7, 30, 0, 0]
  )
  assert.deepEqual(
    [
      end.getFullYear(),
      end.getMonth(),
      end.getDate(),
      end.getHours(),
      end.getMinutes(),
      end.getSeconds(),
      end.getMilliseconds(),
    ],
    [2026, 7, 30, 23, 59, 59, 999]
  )
})

test('explicit timestamps keep their declared timezone', () => {
  const value = '2026-08-30T00:00:00.000Z'
  assert.equal(parseToolUsageDateBoundary(value, 'start'), Date.parse(value))
})

test('invalid calendar dates do not normalize into another day', () => {
  assert.equal(parseToolUsageDateBoundary('2026-02-30', 'start'), undefined)
})
