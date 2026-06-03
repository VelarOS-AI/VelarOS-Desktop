/**
 * @test-meta
 * title: 聊天会话消息状态
 * summary: 渲染层 · 钩子钩子：聊天会话消息状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { formatChatErrorMessage } from '../../../renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { AppError } from '../../../shared/error'

test('formatChatErrorMessage describes undici terminated socket failures as connection drops', () => {
  assert.equal(
    formatChatErrorMessage(new AppError('UND_ERR_SOCKET', 'terminated'), 'zh-CN'),
    '连接中断。请检查网络或稍后再试。'
  )
})

test('formatChatErrorMessage mentions exhausted retries only after a retry happened', () => {
  assert.equal(
    formatChatErrorMessage(new AppError('UND_ERR_SOCKET', 'terminated'), 'zh-CN', {
      didRetry: true,
    }),
    '连接中断，已重试但仍未恢复。请检查网络或稍后再试。'
  )
})

test('formatChatErrorMessage keeps explicit execution aborts as terminated runs', () => {
  assert.equal(
    formatChatErrorMessage(new AppError('EXECUTION_ABORTED', 'terminated'), 'zh-CN'),
    '运行被终止'
  )
})

test('formatChatErrorMessage maps context capacity failures to user-facing copy', () => {
  assert.equal(
    formatChatErrorMessage(
      new AppError('UNKNOWN', 'context_length_exceeded: maximum context window reached'),
      'zh-CN'
    ),
    '模型上下文容量已满，本次请求无法发送。请缩短消息、移除较大的附件，或压缩/新建对话后再试。'
  )
})
