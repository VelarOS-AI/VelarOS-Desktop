import '@velaros/core/extensions'

import { expect, test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { buildPostRunSummaryMemoryRequestPlan } from '../../src/renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import type { ChatSession } from '../../src/renderer/src/hooks/chat/runtime/models/chatTypes'

function message(
  id: string,
  role: ChatMessage['role'],
  text: string,
  extraBlocks: ChatMessage['blocks'] = []
): ChatMessage {
  return {
    id,
    role,
    blocks: text ? [{ type: 'text', text }, ...extraBlocks] : extraBlocks,
    timestamp: 1,
  }
}

function session(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: 'session-1',
    kind: 'chat',
    messages: [
      message('user-1', 'user', '修复登录后的白屏问题'),
      message('assistant-1', 'assistant', '## 完成\n\n- 修复了登录后的白屏。\n- 已跑过验证。'),
    ],
    messageRunMarkers: [
      {
        messageId: 'assistant-1',
        status: 'completed',
        detail: 'done',
        turnCount: 1,
        turnKind: 'turn',
        timestamp: 2,
      },
    ],
    isStreaming: false,
    workspaceSourceRoot: '/Users/mac/WebstormProjects/VelarOS-Desktop',
    activeBranchId: 'main',
    checkpoints: {
      checkpoints: [],
      activeCheckpointId: null,
    },
    runtime: {
      status: 'completed',
    },
    trace: [
      {
        id: 'trace-tool-finish',
        kind: 'tool-finish',
        timestamp: 2,
        toolCallId: 'tool-1',
        toolName: 'exec_command',
      },
    ],
    ...overrides,
  } as unknown as ChatSession
}

test('buildPostRunSummaryMemoryRequestPlan extracts the final completed assistant markdown', () => {
  const plan = buildPostRunSummaryMemoryRequestPlan(session())

  expect(plan).toMatchObject({
    key: 'post-run-summary:session-1:assistant-1',
    input: {
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      sourceMessageIds: ['user-1', 'assistant-1'],
      question: '修复登录后的白屏问题',
      answer: '## 完成\n\n- 修复了登录后的白屏。\n- 已跑过验证。',
      targetKind: 'fact',
      workspaceRoot: '/Users/mac/WebstormProjects/VelarOS-Desktop',
      trigger: 'model',
      conversationMessageCount: 2,
      conversationTurnCount: 1,
    },
  })
})

test('buildPostRunSummaryMemoryRequestPlan skips completed chat with no task activity signal', () => {
  expect(buildPostRunSummaryMemoryRequestPlan(session({ trace: [] }))).toBeNull()
})

test('buildPostRunSummaryMemoryRequestPlan skips empty final assistant output', () => {
  expect(
    buildPostRunSummaryMemoryRequestPlan(
      session({
        messages: [message('user-1', 'user', '处理一下'), message('assistant-1', 'assistant', '')],
      })
    )
  ).toBeNull()
})

test('buildPostRunSummaryMemoryRequestPlan skips assistant messages already handled by memory', () => {
  expect(
    buildPostRunSummaryMemoryRequestPlan(
      session({
        messages: [
          message('user-1', 'user', '处理一下'),
          message('assistant-1', 'assistant', '## 完成', [
            {
              type: 'tool-call',
              toolCallId: 'memory-tool',
              toolName: 'save_memory',
              args: {},
              isRunning: false,
              startedAt: 1,
              finishedAt: 2,
            },
          ]),
        ],
      })
    )
  ).toBeNull()
})
