/**
 * @test-meta
 * title: Chat 工作区 Stage 会话变更
 * summary: 渲染层 · Chat Stage：验证本会话变更视图从 edit log 与 workspace apply 结果构建文件列表。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, ToolCallBlock } from '@velaros/core/types'

import { resolveChatWorkspaceStageSessionChanges } from '../../../../renderer/src/features/chat/surfaces/chatWorkspaceStageSessionChanges'

function assistantMessage(id: string, blocks: ToolCallBlock[]): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

function toolBlock(overrides: Partial<ToolCallBlock>): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'get_session_edit_log',
    args: {},
    ...overrides,
  }
}

test('builds newest-first entries from get_session_edit_log results', () => {
  const entries = resolveChatWorkspaceStageSessionChanges([
    assistantMessage('assistant-1', [
      toolBlock({
        result: {
          count: 2,
          entries: [
            {
              tool: 'ws_apply_edit',
              path: 'src/old.ts',
              created: false,
              added: 1,
              removed: 0,
              changeId: 'tx-old',
            },
            {
              tool: 'ws_apply_edit',
              path: 'src/new.ts',
              created: true,
              added: 3,
              removed: 1,
              changeId: 'tx-new',
            },
          ],
        },
      }),
    ]),
  ])

  assert.deepEqual(
    entries.map((entry) => ({
      path: entry.path,
      changeId: entry.changeId,
      added: entry.added,
      removed: entry.removed,
      created: entry.created,
      toolName: entry.toolName,
    })),
    [
      {
        path: 'src/new.ts',
        changeId: 'tx-new',
        added: 3,
        removed: 1,
        created: true,
        toolName: 'ws_apply_edit',
      },
      {
        path: 'src/old.ts',
        changeId: 'tx-old',
        added: 1,
        removed: 0,
        created: false,
        toolName: 'ws_apply_edit',
      },
    ]
  )
})

test('falls back to completed workspace apply result files', () => {
  const entries = resolveChatWorkspaceStageSessionChanges([
    assistantMessage('assistant-1', [
      toolBlock({
        toolName: 'ws_apply_edit',
        toolCallId: 'apply-1',
        result: {
          transactionId: 'tx-1',
          changedFiles: ['src/app.ts', 'src/view.tsx'],
          newRevisions: {
            'src/app.ts': 2,
            'src/view.tsx': 3,
          },
        },
        effects: {
          fileChanged: true,
        },
      }),
    ]),
  ])

  assert.deepEqual(
    entries.map((entry) => ({
      path: entry.path,
      changeId: entry.changeId,
      toolName: entry.toolName,
    })),
    [
      {
        path: 'src/view.tsx',
        changeId: 'tx-1',
        toolName: 'ws_apply_edit',
      },
      {
        path: 'src/app.ts',
        changeId: 'tx-1',
        toolName: 'ws_apply_edit',
      },
    ]
  )
})
