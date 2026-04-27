import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import type { ChatMessage, ToolCallBlock } from '../../../shared/types'
import { extractChatActionItems } from '../../../renderer/src/utils/chatActionItems.utils'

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
      createToolBlock('write_file', {
        path: '/tmp/project/src/main.ts',
        created: true,
      }),
      createToolBlock('apply_patch', {
        path: '/tmp/project/src/main.ts',
      }),
    ])
  )

  assert.deepEqual(items, [])
})

test('extractChatActionItems extracts and deduplicates background command log files', () => {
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
        'run_system_command',
        {
          backgroundProcess: {
            logPath: '/tmp/project/.velaros/logs/dev.log',
          },
        },
        'tool-2'
      ),
    ])
  )

  assert.deepEqual(items, [
    {
      key: 'log:/tmp/project/.velaros/logs/dev.log',
      kind: 'file',
      action: 'log',
      title: 'dev.log',
      detail: '/tmp/project/.velaros/logs/dev.log',
      openPath: '/tmp/project/.velaros/logs/dev.log',
    },
  ])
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
