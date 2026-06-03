/**
 * @test-meta
 * title: 自动滚动到底部策略
 * summary: 渲染层 · 滚动：验证启动/切换会话时默认钉到底部，用户上滑后再暂停自动滚动。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveAutoScrollPinnedAfterReset,
  resolveAutoScrollPinnedAfterScroll,
  shouldAutoScrollAfterContentResize,
} from '../../../renderer/src/hooks/ui/useScrollToBottom.pure'

test('auto-scroll starts pinned even when the newly mounted container is at the top', () => {
  assert.equal(
    resolveAutoScrollPinnedAfterReset({
      currentPinned: false,
      resetKeyChanged: true,
    }),
    true
  )
})

test('auto-scroll unpins only after the user scrolls upward', () => {
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: true,
      previousScrollTop: 500,
      currentScrollTop: 320,
      isNearBottom: false,
    }),
    false
  )
})

test('auto-scroll repins when the user returns near the bottom', () => {
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: false,
      previousScrollTop: 320,
      currentScrollTop: 980,
      isNearBottom: true,
    }),
    true
  )
})

test('auto-scroll follows late assistant content growth only while pinned', () => {
  assert.equal(shouldAutoScrollAfterContentResize({ pinned: true }), true)
  assert.equal(shouldAutoScrollAfterContentResize({ pinned: false }), false)
})
