import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveAutoScrollWheelDecision,
  shouldAutoScrollAfterContentResize,
  shouldCommitScheduledAutoScroll,
  shouldStartImmediateAutoScroll,
} from '@velaros-ai/ui/conversation'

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

  void test('does not reclaim the bottom after a large upward movement', () => {
    assert.equal(
      shouldAutoScrollAfterContentResize({
        pinned: true,
        previousScrollTop: 900,
        currentScrollTop: 0,
        isNearBottom: false,
      }),
      false
    )
    assert.equal(
      shouldStartImmediateAutoScroll({
        pinned: true,
        previousScrollTop: 900,
        currentScrollTop: 0,
        isNearBottom: false,
      }),
      false
    )
    assert.equal(
      shouldCommitScheduledAutoScroll({
        pinned: true,
        scheduledScrollTop: 900,
        currentScrollTop: 0,
        isNearBottom: false,
      }),
      false
    )
  })
})
