/**
 * @test-meta
 * title: 聊天 transcript 派生索引
 * summary: 渲染层 · 工具函数：一次扫描派生 transcript 渲染所需索引。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, ToolCallBlock } from '@velaros/core/types'

import type { ChatMessageRunMarker } from '../../../renderer/src/hooks/chat'
import { buildChatTranscriptDerivedIndexes } from '../../../renderer/src/utils/chat/chatTranscriptDerivedIndexes.utils'

function message(id: string, role: ChatMessage['role'], blocks: ChatMessage['blocks'] = []): ChatMessage {
  return {
    id,
    role,
    blocks,
    timestamp: 1,
  }
}

function planTool(toolCallId: string): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName: 'update_plan',
    args: {},
  }
}

function marker(
  messageId: string,
  status: ChatMessageRunMarker['status'],
  detail: Nullable<string> = null
): ChatMessageRunMarker {
  return {
    messageId,
    status,
    detail,
    turnCount: null,
    turnKind: null,
    timestamp: 1,
  }
}

test('chat transcript indexes render metadata in one message pass', () => {
  const messages = [
    message('user-1', 'user', [planTool('plan-user')]),
    message('assistant-awaiting-1', 'assistant', [planTool('plan-1')]),
    message('user-response', 'user'),
    message('assistant-completed', 'assistant', [planTool('plan-2')]),
    message('assistant-awaiting-2', 'assistant'),
  ]
  const messageRunMarkerMap = new Map([
    ['assistant-awaiting-1', marker('assistant-awaiting-1', 'awaiting-input', 'Need answer')],
    ['assistant-completed', marker('assistant-completed', 'completed')],
    ['assistant-awaiting-2', marker('assistant-awaiting-2', 'awaiting-input', 'Need answer')],
  ])

  const indexes = buildChatTranscriptDerivedIndexes({
    messages,
    messageRunMarkerMap,
    awaitingInputQuestion: ' Need answer ',
    shouldRenderAwaitingInputCard: true,
  })

  assert.equal(indexes.latestAssistantMessage?.id, 'assistant-awaiting-2')
  assert.equal(indexes.latestCompletedAssistantMessage?.id, 'assistant-completed')
  assert.equal(indexes.latestCompletedAssistantMessageId, 'assistant-completed')
  assert.equal(indexes.planUpdateIndexByToolCallId.get('plan-user'), 0)
  assert.equal(indexes.planUpdateIndexByToolCallId.get('plan-1'), 1)
  assert.equal(indexes.planUpdateIndexByToolCallId.get('plan-2'), 2)
  assert.equal(indexes.latestPlanUpdateToolCallId, 'plan-2')
  assert.equal(indexes.assistantQuestionMap.get('assistant-awaiting-1')?.id, 'user-1')
  assert.equal(indexes.assistantQuestionMap.get('assistant-completed')?.id, 'user-response')
  assert.equal(indexes.assistantQuestionMap.get('assistant-awaiting-2')?.id, 'user-response')
  assert.equal(indexes.guidedInputMessageIds.has('user-response'), true)
  assert.equal(indexes.activeAwaitingInputMessageId, 'assistant-awaiting-2')
})

test('chat transcript awaiting-input index respects visibility and question matching', () => {
  const messages = [
    message('user-1', 'user'),
    message('assistant-awaiting', 'assistant'),
  ]
  const messageRunMarkerMap = new Map([
    ['assistant-awaiting', marker('assistant-awaiting', 'awaiting-input', 'Need answer')],
  ])

  assert.equal(
    buildChatTranscriptDerivedIndexes({
      messages,
      messageRunMarkerMap,
      awaitingInputQuestion: 'Other question',
      shouldRenderAwaitingInputCard: true,
    }).activeAwaitingInputMessageId,
    null
  )
  assert.equal(
    buildChatTranscriptDerivedIndexes({
      messages,
      messageRunMarkerMap,
      awaitingInputQuestion: 'Need answer',
      shouldRenderAwaitingInputCard: false,
    }).activeAwaitingInputMessageId,
    null
  )
})
