/**
 * @test-meta
 * title: 聊天会话 workspace payload
 * summary: 渲染层 · 钩子钩子：会话显示态和模型重放 payload 的工具参数裁剪边界。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, ToolCallBlock } from '@velaros/core/types'

import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  sanitizeSessionModelPayloads,
  stripSessionForStorage,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads'

function createWidgetBlock(widgetCode: string): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: 'widget-1',
    toolName: 'show_widget',
    args: {
      title: '可视化',
      widget_code: widgetCode,
      height: 320,
    },
    result: {
      kind: 'widget',
      title: '可视化',
    },
  }
}

function createAssistantMessage(block: ToolCallBlock): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    blocks: [block],
    serialized: {
      role: 'assistant',
      textBlocks: [],
      toolCalls: [
        {
          toolCallId: block.toolCallId,
          toolName: block.toolName,
          args: block.args,
          serializedResult: '{"kind":"widget"}',
        },
      ],
    },
    timestamp: 100,
  }
}

function getStoredWidgetBlock(session: ChatSession): ToolCallBlock {
  const block = session.messages[0]?.blocks[0]
  assert.equal(block?.type, 'tool-call')
  return block
}

test('stripSessionForStorage preserves show_widget code in visible tool blocks', () => {
  const widgetCode = `<div data-widget="chart">${'render me '.repeat(80)}</div>`
  const session: ChatSession = {
    ...createSession('session-widget-storage', 1),
    messages: [createAssistantMessage(createWidgetBlock(widgetCode))],
  }

  const stored = stripSessionForStorage(session) as ChatSession
  const storedBlock = getStoredWidgetBlock(stored)

  assert.equal(storedBlock.args.widget_code, widgetCode)
  assert.equal(storedBlock.result, undefined)
  assert.equal(storedBlock.resultStoredInWorkspace, true)
})

test('sanitizeSessionModelPayloads keeps display widget code while compacting model replay args', () => {
  const widgetCode = `<section><h1>${'display only widget '.repeat(80)}</h1></section>`
  const session: ChatSession = {
    ...createSession('session-widget-sanitize', 1),
    messages: [createAssistantMessage(createWidgetBlock(widgetCode))],
  }

  const sanitized = sanitizeSessionModelPayloads(session) as ChatSession
  const displayBlock = getStoredWidgetBlock(sanitized)
  const replayArgs = sanitized.messages[0]?.serialized?.toolCalls[0]?.args

  assert.equal(displayBlock.args.widget_code, widgetCode)
  assert.ok(replayArgs)
  assert.equal(typeof replayArgs?.widget_code, 'string')
  assert.notEqual(replayArgs?.widget_code, widgetCode)
  assert.match(replayArgs.widget_code as string, /omitted \d+ chars from "widget_code"/)
})
