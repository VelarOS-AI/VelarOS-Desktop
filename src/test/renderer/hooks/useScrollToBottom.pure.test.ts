/**
 * @test-meta
 * title: 自动滚动到底部策略
 * summary: 渲染层 · 滚动：验证启动/切换会话时默认钉到底部，用户上滑后再暂停自动滚动。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import {
  AutoScrollSuspendEventName,
  resolveAutoScrollPinnedAfterReset,
  resolveAutoScrollPinnedAfterScroll,
  resolveRestoredScrollTop,
  shouldAutoScrollAfterContentResize,
  shouldStartImmediateAutoScroll,
  shouldCommitScheduledAutoScroll,
} from '../../../renderer/src/utils/dom/scrollBehavior.utils'

const UseScrollToBottomPath = resolve('src/renderer/src/hooks/ui/useScrollToBottom.ts')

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

test('auto-scroll resize unpins when the viewport moved upward before the resize observer runs', () => {
  assert.equal(
    shouldAutoScrollAfterContentResize({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    false
  )
})

test('auto-scroll resize keeps following browser scroll anchoring drift while pinned', () => {
  assert.equal(
    shouldAutoScrollAfterContentResize({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 2460,
      isNearBottom: false,
    }),
    true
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

test('auto-scroll scheduled bottom frame keeps following browser scroll anchoring drift while pinned', () => {
  assert.equal(
    shouldCommitScheduledAutoScroll({
      pinned: true,
      scheduledScrollTop: 2400,
      currentScrollTop: 2460,
      isNearBottom: false,
    }),
    true
  )
})

test('auto-scroll can be suspended by user interaction inside preserved content', () => {
  const source = readFileSync(UseScrollToBottomPath, 'utf8')

  assert.equal(AutoScrollSuspendEventName, 'velaros:auto-scroll-suspend')
  assert.match(source, /AutoScrollSuspendEventName/u)
  assert.match(source, /suspendAutoScroll/u)
  assert.match(source, /useEventListener\(AutoScrollSuspendEventName/u)
  assert.match(source, /cancelPendingScroll\(\)/u)
  assert.match(source, /shouldStickToBottomRef\.current\s*=\s*false/u)
})

test('auto-scroll immediate layout pass is skipped after the viewport moved away', () => {
  assert.equal(
    shouldStartImmediateAutoScroll({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    false
  )
  assert.equal(
    shouldStartImmediateAutoScroll({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 2400,
      isNearBottom: true,
    }),
    true
  )
})

test('auto-scroll immediate layout pass keeps following browser scroll anchoring drift while pinned', () => {
  assert.equal(
    shouldStartImmediateAutoScroll({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 2460,
      isNearBottom: false,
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
