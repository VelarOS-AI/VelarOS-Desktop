import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

  void test('broadcasts upward wheel intent before the browser scrolls', () => {
    const source = readFileSync(
      new URL(
        '../../../../../../src/renderer/src/hooks/ui/useScrollToBottom.ts',
        import.meta.url
      ),
      'utf8'
    )
    const wheelDecisionIndex = source.indexOf('if (!decision.shouldSuspendAutoScroll) return')
    const wheelCallbackEndIndex = source.indexOf('\n    []\n  )', wheelDecisionIndex)
    const wheelBranch = source.slice(wheelDecisionIndex, wheelCallbackEndIndex)

    assert.ok(wheelDecisionIndex >= 0)
    assert.ok(wheelCallbackEndIndex > wheelDecisionIndex)
    assert.match(
      wheelBranch,
      /dispatchEvent\(new Event\(AutoScrollSuspendEventName, \{ bubbles: true \}\)\)/u
    )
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
