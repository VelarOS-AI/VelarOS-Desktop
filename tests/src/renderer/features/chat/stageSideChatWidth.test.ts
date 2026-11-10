import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  clampStageSideChatWidth,
  resolveStageSideChatResizeWidth,
} from '../../../../../src/renderer/src/features/chat/surfaces/useStageSideChatWidth'

void describe('stage side chat width', () => {
  void test('preserves the side rail and main pane width boundaries', () => {
    assert.equal(clampStageSideChatWidth(100, 2_000), 352)
    assert.equal(clampStageSideChatWidth(900, 2_000), 720)
    assert.equal(clampStageSideChatWidth(600, 1_000), 480)
    assert.equal(clampStageSideChatWidth(600, 800), 352)
  })

  void test('grows left-edge side chat drags toward the left and shrinks toward the right', () => {
    assert.equal(resolveStageSideChatResizeWidth(456, -100, 2_000), 556)
    assert.equal(resolveStageSideChatResizeWidth(456, 100, 2_000), 356)
  })
})
