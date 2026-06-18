/**
 * @test-meta
 * title: 聊天直播文本渲染模式
 * summary: 渲染层 · 工具函数：验证直播过的文本在后续重渲染中继续使用稳定的直播渲染器。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { shouldUseLiveTextRenderer } from '../../../renderer/src/utils/chat/liveTextRendererMode.utils'

test('live text renderer is used while a message is streaming', () => {
  assert.equal(
    shouldUseLiveTextRenderer({
      isStreaming: true,
      animateStreamingText: false,
      hasRenderedLiveText: false,
    }),
    true
  )
})

test('live text renderer stays active after the one-frame streaming tail flag clears', () => {
  assert.equal(
    shouldUseLiveTextRenderer({
      isStreaming: false,
      animateStreamingText: false,
      hasRenderedLiveText: true,
    }),
    true
  )
})

test('restored historical text still uses the deferred rich markdown path', () => {
  assert.equal(
    shouldUseLiveTextRenderer({
      isStreaming: false,
      animateStreamingText: false,
      hasRenderedLiveText: false,
    }),
    false
  )
})
