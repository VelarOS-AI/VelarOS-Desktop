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
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadSnapshot,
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

test('workspace payload snapshots include and hydrate non-active workspace contexts', () => {
  const base = createSession('session-context-payloads', 1)
  const betaBlock: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: 'tool-beta',
    toolName: 'workspace-read',
    args: { path: 'beta.txt' },
    result: { text: 'beta payload' },
    serializedResult: '{"text":"beta payload"}',
  }
  const storedBetaBlock: ToolCallBlock = {
    ...betaBlock,
    result: undefined,
    serializedResult: undefined,
    resultStoredInWorkspace: true,
  }
  const betaMessage: ChatMessage = {
    id: 'assistant-beta',
    role: 'assistant',
    blocks: [betaBlock],
    timestamp: 200,
  }
  const storedBetaMessage: ChatMessage = {
    ...betaMessage,
    blocks: [storedBetaBlock],
  }
  const betaContext = {
    ...base.workspaceContexts[0]!,
    id: 'ctx-beta',
    rootPath: '/repo-beta',
    messages: [betaMessage],
    trace: [
      {
        kind: 'tool-finish' as const,
        id: 'trace-beta',
        toolCallId: 'tool-beta',
        toolName: 'workspace-read',
        result: { text: 'beta payload' },
        timestamp: 201,
      },
    ],
  }
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: base.workspaceContexts[0]!.id,
    messages: [],
    trace: [],
    workspaceContexts: [
      {
        ...base.workspaceContexts[0]!,
        messages: [],
        trace: [],
      },
      betaContext,
    ],
  }

  const snapshot = buildSessionWorkspacePayloadSnapshot(session)
  assert.equal(snapshot.toolResults['tool-beta']?.serializedResult, '{"text":"beta payload"}')

  const storedSession: ChatSession = {
    ...session,
    workspaceContexts: [
      session.workspaceContexts[0]!,
      {
        ...betaContext,
        messages: [storedBetaMessage],
        trace: [
          {
            ...betaContext.trace[0]!,
            result: undefined,
            resultStoredInWorkspace: true,
          },
        ],
      },
    ],
  }
  const hydrated = applyWorkspacePayloadSnapshotToSession(storedSession, snapshot)
  const hydratedBeta = hydrated.workspaceContexts.find((context) => context.id === 'ctx-beta')
  const hydratedBlock = hydratedBeta?.messages[0]?.blocks[0]
  assert.equal(hydratedBlock?.type, 'tool-call')
  assert.deepEqual((hydratedBlock as ToolCallBlock).result, { text: 'beta payload' })
  assert.equal((hydratedBlock as ToolCallBlock).resultStoredInWorkspace, undefined)
  assert.deepEqual(hydratedBeta?.trace[0]?.result, { text: 'beta payload' })
})
