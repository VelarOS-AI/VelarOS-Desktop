/**
 * @test-meta
 * title: 会话分区工具函数
 * summary: 渲染层 · 工具函数工具函数：浏览器登录态共享 partition 的契约。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createChatSessionWebviewPartition,
  SharedBrowserWebviewPartition,
} from '../../../renderer/src/utils/browser/browserSessionPartition.utils'

test('chat webview partition is the shared persistent browser profile', () => {
  // 登录态全局化：所有会话共用一个持久 profile，登录一次全会话可用。
  assert.equal(SharedBrowserWebviewPartition, 'persist:velaros-browser')
  assert.equal(createChatSessionWebviewPartition('session-abc-123'), SharedBrowserWebviewPartition)
})

test('chat webview partition is identical across sessions', () => {
  assert.equal(
    createChatSessionWebviewPartition('session-one'),
    createChatSessionWebviewPartition('session-two')
  )
})

test('chat webview partition never falls back to the default (non-persistent) session', () => {
  assert.equal(createChatSessionWebviewPartition('   '), SharedBrowserWebviewPartition)
  assert.ok(createChatSessionWebviewPartition('').startsWith('persist:'))
})
