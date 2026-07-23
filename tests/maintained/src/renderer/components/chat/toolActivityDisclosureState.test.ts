import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { shouldInitiallyExpandToolActivityDisclosure } from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/tools/MessageToolActivity'

void describe('tool activity disclosure state', () => {
  void test('starts running activity expanded without making runtime state a permanent lock', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: false,
        defaultExpanded: false,
        hasRunningTool: true,
      }),
      true
    )
  })

  void test('keeps idle activity collapsed unless the caller explicitly opens it', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: false,
        defaultExpanded: false,
        hasRunningTool: false,
      }),
      false
    )
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: false,
        defaultExpanded: true,
        hasRunningTool: false,
      }),
      true
    )
  })

  void test('mounts processed activity expanded first so its collapse animation still runs', () => {
    assert.equal(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: true,
        defaultExpanded: false,
        hasRunningTool: false,
      }),
      true
    )
  })
})
