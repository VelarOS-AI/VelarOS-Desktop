import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  clampStageSideChatWidth,
  resolveStageSideChatResizeWidth,
} from '../../../../../../src/renderer/src/features/chat/surfaces/useStageSideChatWidth'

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

  void test('delegates pointer lifecycle and body cursor cleanup to Platform', () => {
    const source = readFileSync(
      new URL(
        '../../../../../../src/renderer/src/features/chat/surfaces/useStageSideChatWidth.ts',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(source, /usePointerResize<'side-chat', StageSideChatResizeContext>/u)
    assert.doesNotMatch(source, /addEventListener\('pointer(?:move|up|cancel)'/u)
    assert.doesNotMatch(source, /document\.body\.style\.(?:cursor|userSelect)/u)
  })
})
