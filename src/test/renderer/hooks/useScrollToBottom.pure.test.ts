/**
 * @test-meta
 * title: 自动滚动到底部策略
 * summary: 渲染层 · 滚动：验证启动/切换会话时默认钉到底部，用户上滑后再暂停自动滚动。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveAutoScrollPinnedAfterReset,
  resolveAutoScrollPinnedAfterScroll,
  resolveRestoredScrollTop,
  shouldAutoScrollAfterContentResize,
  shouldCommitScheduledAutoScroll,
} from '../../../renderer/src/utils/dom/scrollBehavior.utils'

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

test('auto-scroll unpins when the user navigates to the middle of long history', () => {
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: true,
      previousScrollTop: 0,
      currentScrollTop: 1200,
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

test('auto-scroll resize unpins when the user moved before the resize observer runs', () => {
  assert.equal(
    shouldAutoScrollAfterContentResize({
      pinned: true,
      previousScrollTop: 0,
      currentScrollTop: 1400,
      isNearBottom: false,
    }),
    false
  )
})

test('auto-scroll scheduled bottom frame is cancelled after the viewport moved away', () => {
  assert.equal(
    shouldCommitScheduledAutoScroll({
      pinned: true,
      scheduledScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    false
  )
  assert.equal(
    shouldCommitScheduledAutoScroll({
      pinned: true,
      scheduledScrollTop: 2400,
      currentScrollTop: 2400,
      isNearBottom: true,
    }),
    true
  )
})

test('restored scroll position waits when virtual content height is not ready', () => {
  assert.deepEqual(
    resolveRestoredScrollTop({
      scrollTop: 2400,
      maxScrollTop: 900,
    }),
    {
      nextScrollTop: 900,
      pendingScrollTop: 2400,
      shouldPersist: false,
    }
  )
  assert.deepEqual(
    resolveRestoredScrollTop({
      scrollTop: 2400,
      maxScrollTop: 2600,
    }),
    {
      nextScrollTop: 2400,
      pendingScrollTop: null,
      shouldPersist: true,
    }
  )
})
