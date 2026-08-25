import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { shouldInitiallyExpandToolActivityDisclosure } from '@velaros-ai/ui/conversation'

void describe('tool activity disclosure state', () => {
  void test('starts running activity expanded without making runtime state a permanent lock', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseAfterPaint: false,
        defaultExpanded: false,
        hasRunningTool: true,
      }),
      true
    )
  })

  void test('keeps idle activity collapsed unless the caller explicitly opens it', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseAfterPaint: false,
        defaultExpanded: false,
        hasRunningTool: false,
      }),
      false
    )
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseAfterPaint: false,
        defaultExpanded: true,
        hasRunningTool: false,
      }),
      true
    )
  })

  void test('mounts processed activity expanded first so its collapse animation still runs', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseAfterPaint: true,
        defaultExpanded: false,
        hasRunningTool: false,
      }),
      true
    )
  })
})
