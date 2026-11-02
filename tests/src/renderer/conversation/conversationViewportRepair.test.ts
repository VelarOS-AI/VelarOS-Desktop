import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  repairEmptyConversationViewport,
  resolveEmptyConversationScroll,
} from '../../../../src/renderer/src/hooks/chat/conversation/conversationViewportRepair'

void test('引导后结束重排，消息全在上方时回到最后内容', () => {
  assert.equal(
    resolveEmptyConversationScroll({
      scrollTop: 3000,
      viewportTop: 100,
      viewportHeight: 600,
      lastMessageBottom: 50,
    }),
    2650
  )
})
void test('仍在阅读历史或正常贴底时不抢滚动', () => {
  for (const lastMessageBottom of [101, 600, 3000]) {
    assert.equal(
      resolveEmptyConversationScroll({
        scrollTop: 3000,
        viewportTop: 100,
        viewportHeight: 600,
        lastMessageBottom,
      }),
      null
    )
  }
})
void test('短内容不滚出顶部，隐藏面板不调整', () => {
  assert.equal(
    resolveEmptyConversationScroll({
      scrollTop: 10,
      viewportTop: 100,
      viewportHeight: 600,
      lastMessageBottom: 50,
    }),
    0
  )
  assert.equal(
    resolveEmptyConversationScroll({
      scrollTop: 10,
      viewportTop: 100,
      viewportHeight: 0,
      lastMessageBottom: 50,
    }),
    null
  )
})

void test('回收空白占位并忽略隐藏消息，重复观察不滚动', () => {
  let bottom = 50
  const removed: string[] = []
  const scrolled: number[] = []
  const element = {
    scrollTop: 3000,
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: () => [
      { getClientRects: () => [1], getBoundingClientRect: () => ({ bottom }) },
      { getClientRects: () => [], getBoundingClientRect: () => ({ bottom: 9000 }) },
    ],
    style: { removeProperty: (name: string) => removed.push(name) },
    scrollTo: ({ top }: { top: number }) => {
      scrolled.push(top)
      bottom = 400
    },
  } as unknown as HTMLElement
  repairEmptyConversationViewport(element)
  repairEmptyConversationViewport(element)
  assert.deepEqual(removed, ['--velar-scroll-clamp-guard'])
  assert.deepEqual(scrolled, [2650])
})
