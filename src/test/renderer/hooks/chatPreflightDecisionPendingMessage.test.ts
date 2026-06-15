/**
 * @test-meta
 * title: 发送前决策等待消息
 * summary: 渲染层 · 聊天：验证插件/计划 preflight 等待用户决策时会生成可见的用户消息占位。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createPreflightDecisionPendingMessage } from '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/pendingPreflightDecisionMessage.pure'

test('createPreflightDecisionPendingMessage marks text as waiting for user decision', () => {
  const message = createPreflightDecisionPendingMessage({
    id: 'preflight-1',
    input: '先做一个计划',
    createdAt: 10,
  })

  assert.ok(message)
  assert.equal(message.id, 'preflight-1')
  assert.equal(message.role, 'user')
  assert.equal(message.guidanceStatus, 'awaiting-decision')
  assert.equal(message.blocks[0]?.type, 'text')
  assert.equal(message.blocks[0]?.type === 'text' ? message.blocks[0].text : '', '先做一个计划')
})

test('createPreflightDecisionPendingMessage ignores blank text without attachments', () => {
  assert.equal(
    createPreflightDecisionPendingMessage({
      id: 'preflight-blank',
      input: '   ',
      createdAt: 10,
    }),
    null
  )
})
