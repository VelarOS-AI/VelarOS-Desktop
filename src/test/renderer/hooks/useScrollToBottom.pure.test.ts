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

test('auto-scroll unpins when the user navigates up to the middle of long history', () => {
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 1200,
      isNearBottom: false,
    }),
    false
  )
})

test('auto-scroll repins only when the user returns to the actual bottom', () => {
  // 回到真正底部：恢复跟随。
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: false,
      previousScrollTop: 320,
      currentScrollTop: 980,
      isNearBottom: true,
      isAtBottom: true,
    }),
    true
  )
  // 停在 near-bottom 区但没贴底：保持「已解除跟随」，避免小幅上滑被下一帧拽回底部。
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: false,
      previousScrollTop: 320,
      currentScrollTop: 980,
      isNearBottom: true,
      isAtBottom: false,
    }),
    false
  )
})

test('auto-scroll keeps following once pinned even when settling inside the near-bottom zone', () => {
  // 已在跟随、无上滑：继续跟随（流式贴底的程序滚动 / near-bottom 内的惯性停顿都走这条）。
  assert.equal(
    resolveAutoScrollPinnedAfterScroll({
      previousPinned: true,
      previousScrollTop: 980,
      currentScrollTop: 980,
      isNearBottom: true,
      isAtBottom: false,
    }),
    true
  )
})

test('auto-scroll follows late assistant content growth only while pinned', () => {
  assert.equal(shouldAutoScrollAfterContentResize({ pinned: true }), true)
  assert.equal(shouldAutoScrollAfterContentResize({ pinned: false }), false)
})

test('auto-scroll resize follows whenever pinned, ignoring content-driven scrollTop shifts', () => {
  // 内容重排（工具卡插入 / 折叠）把 scrollTop 上移不是用户意图——仍在跟随就贴底，不误判为上滑而停跟随。
  assert.equal(
    shouldAutoScrollAfterContentResize({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    true
  )
  // 滚动锚定引起的小幅漂移同理，继续跟随。
  assert.equal(
    shouldAutoScrollAfterContentResize({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 2460,
      isNearBottom: false,
    }),
    true
  )
  // 未跟随时不动。
  assert.equal(shouldAutoScrollAfterContentResize({ pinned: false }), false)
})

test('auto-scroll scheduled bottom frame follows whenever pinned', () => {
  assert.equal(
    shouldCommitScheduledAutoScroll({
      pinned: true,
      scheduledScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    true
  )
  assert.equal(
    shouldCommitScheduledAutoScroll({
      pinned: false,
      scheduledScrollTop: 2400,
      currentScrollTop: 2400,
      isNearBottom: true,
    }),
    false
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

test('auto-scroll immediate layout pass follows whenever pinned', () => {
  // 流式 tick 的 layout 只要仍在跟随就贴底；是否跟随由 scroll 事件决定，不在这里因内容漂移二次判断。
  assert.equal(
    shouldStartImmediateAutoScroll({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 900,
      isNearBottom: false,
    }),
    true
  )
  assert.equal(
    shouldStartImmediateAutoScroll({
      pinned: true,
      previousScrollTop: 2400,
      currentScrollTop: 2460,
      isNearBottom: false,
    }),
    true
  )
  assert.equal(shouldStartImmediateAutoScroll({ pinned: false }), false)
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
