import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { extractChatActionItems } from '../../../renderer/src/utils/chat/chatActionItems.utils'
import type { ChatMessage, ToolCallBlock } from '../../../shared/types'

import '../../../shared/extensions'

function createMessage(blocks: ToolCallBlock[]): ChatMessage {
  return {
    id: 'message-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

function createToolBlock(toolName: string, result: unknown, toolCallId = toolName): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName,
    args: {},
    result,
  }
}

test('extractChatActionItems skips file-change tools handled by the dedicated renderer', () => {
  const items = extractChatActionItems(
    createMessage([
      createToolBlock('velaros_workspace_apply_edit', {
        status: 'applied',
        transactionId: 'tx-1',
        changedFiles: ['/tmp/project/src/main.ts'],
      }),
      createToolBlock('velaros_workspace_rollback', {
        status: 'rolled_back',
        transactionId: 'tx-1',
        changedFiles: ['/tmp/project/src/main.ts'],
      }),
    ])
  )

  assert.deepEqual(items, [])
})

test('extractChatActionItems skips background command log files', () => {
  const items = extractChatActionItems(
    createMessage([
      createToolBlock(
        'run_command',
        {
          backgroundProcess: {
            logPath: '/tmp/project/.velaros/logs/dev.log',
          },
        },
        'tool-1'
      ),
      createToolBlock(
        'run_command',
        {
          backgroundProcess: {
            logPath: '/tmp/project/.velaros/logs/dev2.log',
          },
        },
        'tool-2'
      ),
    ])
  )

  assert.deepEqual(items, [])
})

test('extractChatActionItems maps path-oriented system tools into file actions', () => {
  const items = extractChatActionItems(
    createMessage([
      createToolBlock('delete_file', { path: '/tmp/project/old.ts' }),
      createToolBlock('move_file', { toPath: '/tmp/project/new.ts' }),
      createToolBlock('open_path', { path: '/tmp/project/new.ts' }),
      createToolBlock('reveal_path', { path: '/tmp/project/new.ts' }),
      createToolBlock('open_application', { targetPath: '/Applications/Preview.app' }),
    ])
  )

  assert.deepEqual(
    items.map((item) => [item.action, item.title, item.openPath ?? null]),
    [
      ['deleted', 'old.ts', null],
      ['moved', 'new.ts', '/tmp/project/new.ts'],
      ['opened', 'new.ts', '/tmp/project/new.ts'],
      ['revealed', 'new.ts', '/tmp/project/new.ts'],
      ['opened', 'Preview.app', '/Applications/Preview.app'],
    ]
  )
})

test('extractChatActionItems collapses generated file rows followed by open_path rows', () => {
  const items = extractChatActionItems(
    createMessage([
      createToolBlock(
        'generate_document',
        {
          path: 'session/test_office_word.docx',
          created: true,
        },
        'tool-1'
      ),
      createToolBlock(
        'open_path',
        {
          path: 'session/test_office_word.docx',
        },
        'tool-2'
      ),
    ])
  )

  assert.deepEqual(
    items.map((item) => [item.action, item.title, item.openPath ?? null]),
    [['file', 'test_office_word.docx', 'session/test_office_word.docx']]
  )
})
