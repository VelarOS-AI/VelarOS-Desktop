/**
 * @test-meta
 * title: Chat 工作区 Stage 活跃文件
 * summary: 渲染层 · Chat Stage：验证模型正在编辑或刚完成编辑的文件会被解析为 Stage 活跃文件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, ToolCallBlock } from '@velaros/core/types'

import { resolveChatWorkspaceStageActivePath } from '../../../../renderer/src/features/chat/surfaces/chatWorkspaceStageActivePath'

function assistantMessage(blocks: ToolCallBlock[]): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

function toolBlock(overrides: Partial<ToolCallBlock>): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'ws_commit_edit',
    args: {},
    ...overrides,
  }
}

test('uses a running workspace edit operation path as the active stage file', () => {
  const activePath = resolveChatWorkspaceStageActivePath([
    assistantMessage([
      toolBlock({
        isRunning: true,
        args: {
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: 'src/app.ts',
              },
            },
          ],
        },
      }),
    ]),
  ])

  assert.equal(activePath, 'src/app.ts')
})

test('uses a completed workspace apply result path as the active stage file', () => {
  const activePath = resolveChatWorkspaceStageActivePath([
    assistantMessage([
      toolBlock({
        toolName: 'ws_apply_edit',
        result: {
          changedFiles: ['src/renderer/App.tsx'],
          newRevisions: {
            'src/renderer/App.tsx': 2,
          },
        },
        effects: {
          fileChanged: true,
        },
      }),
    ]),
  ])

  assert.equal(activePath, 'src/renderer/App.tsx')
})

test('ignores read-only tools and unchanged write results', () => {
  const activePath = resolveChatWorkspaceStageActivePath([
    assistantMessage([
      toolBlock({
        toolName: 'ws_read',
        args: { path: 'src/ignored.ts' },
      }),
      toolBlock({
        result: {
          changed: false,
          path: 'src/not-edited.ts',
        },
      }),
    ]),
  ])

  assert.equal(activePath, null)
})
