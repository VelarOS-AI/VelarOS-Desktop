import { describe, expect, test } from 'bun:test'

import { shouldSuspendAutoScrollForWheel } from '../../../src/renderer/src/utils/dom/scrollBehavior.utils'

describe('chat auto-scroll wheel intent', () => {
  test('suspends auto-scroll as soon as the user wheels upward', () => {
    expect(shouldSuspendAutoScrollForWheel(-0.1)).toBe(true)
    expect(shouldSuspendAutoScrollForWheel(-120)).toBe(true)
  })

  test('keeps following for downward or stationary wheel input', () => {
    expect(shouldSuspendAutoScrollForWheel(0)).toBe(false)
    expect(shouldSuspendAutoScrollForWheel(120)).toBe(false)
  })

  test('ignores invalid wheel deltas', () => {
    expect(shouldSuspendAutoScrollForWheel(Number.NaN)).toBe(false)
    expect(shouldSuspendAutoScrollForWheel(Number.NEGATIVE_INFINITY)).toBe(false)
  })
})
