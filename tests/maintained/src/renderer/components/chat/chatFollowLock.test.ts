import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveAutoScrollWheelDecision } from '../../../../../../apps/desktop/src/renderer/src/utils/dom/scrollBehavior.utils'

void describe('chat follow lock', () => {
  void test('cancels every wheel gesture while follow is locked without suspending auto-scroll', () => {
    assert.deepEqual(resolveAutoScrollWheelDecision(true, -120), {
      shouldPreventDefault: true,
      shouldSuspendAutoScroll: false,
    })
    assert.deepEqual(resolveAutoScrollWheelDecision(true, 120), {
      shouldPreventDefault: true,
      shouldSuspendAutoScroll: false,
    })
  })

  void test('restores the existing free-scroll behavior after follow is unlocked', () => {
    assert.deepEqual(resolveAutoScrollWheelDecision(false, -120), {
      shouldPreventDefault: false,
      shouldSuspendAutoScroll: true,
    })
    assert.deepEqual(resolveAutoScrollWheelDecision(false, 120), {
      shouldPreventDefault: false,
      shouldSuspendAutoScroll: false,
    })
  })
})
