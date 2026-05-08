import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import type {
  ChatMessage,
  SystemFileChangePreviewResult,
  ToolCallBlock,
} from '../../../shared/types'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
} from '../../../renderer/src/utils/chat/messageFileChangeSummary.utils'

function createMessage(blocks: ToolCallBlock[]): ChatMessage {
  return {
    id: 'message-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

function createToolBlock(
  toolName: string,
  result: Record<string, unknown>,
  id = toolName
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args: {},
    result,
  }
}

function createPreview(
  input: Partial<SystemFileChangePreviewResult> &
    Pick<SystemFileChangePreviewResult, 'changeId' | 'path' | 'beforeContent' | 'afterContent'>
): SystemFileChangePreviewResult {
  return {
    created: false,
    rolledBack: false,
    ...input,
  }
}

test('message file change summary extracts primary and per-file descriptors', () => {
  const descriptors = extractMessageFileChangeDescriptors(
    createMessage([
      createToolBlock('write_file', {
        change: {
          changeId: 'change-a',
          path: '/repo/a.ts',
          created: false,
        },
      }),
      createToolBlock('apply_edits', {
        files: [
          {
            path: '/repo/b.ts',
            change: {
              changeId: 'change-b',
              path: '/repo/b.ts',
              created: false,
            },
          },
          {
            path: '/repo/c.ts',
            change: {
              changeId: 'change-c',
              path: '/repo/c.ts',
              created: true,
            },
          },
        ],
      }),
      createToolBlock('read_file', {
        path: '/repo/a.ts',
      }),
    ])
  )

  assert.deepEqual(
    descriptors.map((descriptor) => ({
      changeId: descriptor.changeId,
      path: descriptor.path,
      created: descriptor.created,
      toolCallId: descriptor.toolCallId,
    })),
    [
      { changeId: 'change-a', path: '/repo/a.ts', created: false, toolCallId: 'write_file' },
      { changeId: 'change-b', path: '/repo/b.ts', created: false, toolCallId: 'apply_edits' },
      { changeId: 'change-c', path: '/repo/c.ts', created: true, toolCallId: 'apply_edits' },
    ]
  )
})

test('message file change summary aggregates line stats by path', () => {
  const model = buildMessageFileChangeSummaryModel([
    createPreview({
      changeId: 'change-a1',
      path: '/repo/a.ts',
      beforeContent: 'one\n',
      afterContent: 'one\ntwo\n',
    }),
    createPreview({
      changeId: 'change-b',
      path: '/repo/b.ts',
      beforeContent: 'old\nkeep\n',
      afterContent: 'new\nkeep\nnext\n',
    }),
    createPreview({
      changeId: 'change-a2',
      path: '/repo/a.ts',
      beforeContent: 'one\ntwo\n',
      afterContent: 'one\ntwo\nthree\n',
      rolledBack: true,
    }),
    createPreview({
      changeId: 'change-noop',
      path: '/repo/noop.ts',
      beforeContent: 'same\n',
      afterContent: 'same\n',
    }),
  ])

  assert.equal(model.entries.length, 2)
  assert.deepEqual(model.changeIds, ['change-a1', 'change-b', 'change-a2'])
  assert.deepEqual(
    model.entries.map((entry) => ({
      path: entry.path,
      added: entry.added,
      removed: entry.removed,
      rolledBack: entry.rolledBack,
      changeIds: entry.changeIds,
    })),
    [
      {
        path: '/repo/a.ts',
        added: 2,
        removed: 0,
        rolledBack: false,
        changeIds: ['change-a1', 'change-a2'],
      },
      {
        path: '/repo/b.ts',
        added: 2,
        removed: 1,
        rolledBack: false,
        changeIds: ['change-b'],
      },
    ]
  )
  assert.equal(model.totalAdded, 4)
  assert.equal(model.totalRemoved, 1)
})
