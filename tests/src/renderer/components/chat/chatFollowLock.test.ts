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

  void test('reuses the Platform-owned scroll state machine', () => {
    const source = readFileSync(
      new URL(
        '../../../../../src/renderer/src/hooks/chat/conversation/useChatConversationViewModel.ts',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(
      source,
      /import \{[^}]*\buseScrollToBottom\b[^}]*\} from '@velaros-ai\/ui\/conversation'/u
    )
    assert.doesNotMatch(source, /@hooks\/ui\/useScrollToBottom/u)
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
